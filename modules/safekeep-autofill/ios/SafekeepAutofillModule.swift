import AuthenticationServices
import CryptoKit
import ExpoModulesCore
import Foundation
import Security
import UIKit

private let autofillAppGroup = "group.com.safekeepr.passwordmanager"
private let autofillKeyService = "com.safekeep.autofill"
private let autofillKeyAccount = "vault-key-v1"
private let autofillFileName = "safekeep-autofill-vault.enc"

private struct AutofillCredential: Decodable {
  let id: String
  let label: String
  let kind: String
  let value: String
}

private struct AutofillEntry: Decodable {
  let id: String
  let title: String
  let username: String
  let website: String
  let kind: String
  let credentials: [AutofillCredential]
  let details: [AutofillDetail]
}

private struct AutofillDetail: Decodable {
  let label: String
  let value: String
}

private enum AutofillVault {
  static func write(_ data: Data) throws {
    let key = try getOrCreateKey()
    let sealed = try AES.GCM.seal(data, using: key)
    guard let combined = sealed.combined, combined.count <= 10 * 1024 * 1024 else {
      throw NSError(
        domain: "SafekeepAutofill",
        code: 1,
        userInfo: [NSLocalizedDescriptionKey: "The autofill vault exceeds the 10 MB limit."]
      )
    }
    let destination = try containerURL().appendingPathComponent(autofillFileName)
    try combined.write(to: destination, options: .atomic)
  }

  static func read() throws -> [AutofillEntry] {
    let url = try containerURL().appendingPathComponent(autofillFileName)
    let combined = try Data(contentsOf: url)
    guard combined.count <= 10 * 1024 * 1024,
          let sealed = try? AES.GCM.SealedBox(combined: combined) else {
      throw NSError(
        domain: "SafekeepAutofill",
        code: 2,
        userInfo: [NSLocalizedDescriptionKey: "The encrypted autofill vault is malformed."]
      )
    }
    let data = try AES.GCM.open(sealed, using: getOrCreateKey())
    return try JSONDecoder().decode([AutofillEntry].self, from: data)
  }

  static func clear() throws {
    let url = try containerURL().appendingPathComponent(autofillFileName)
    if FileManager.default.fileExists(atPath: url.path) {
      try FileManager.default.removeItem(at: url)
    }
    let status = SecItemDelete(keyQuery as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else {
      throw keychainError(status)
    }
  }

  static func containerURL() throws -> URL {
    guard let url = FileManager.default.containerURL(
      forSecurityApplicationGroupIdentifier: autofillAppGroup
    ) else {
      throw NSError(
        domain: "SafekeepAutofill",
        code: 3,
        userInfo: [NSLocalizedDescriptionKey: "The shared autofill container is unavailable."]
      )
    }
    return url
  }

  private static var keyQuery: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: autofillKeyService,
      kSecAttrAccount as String: autofillKeyAccount,
      kSecAttrAccessGroup as String: keychainAccessGroup,
    ]
  }

  private static var keychainAccessGroup: String {
    Bundle.main.object(forInfoDictionaryKey: "SafekeepAutofillKeychainAccessGroup") as? String
      ?? ""
  }

  private static func getOrCreateKey() throws -> SymmetricKey {
    guard !keychainAccessGroup.isEmpty, !keychainAccessGroup.contains("$(") else {
      throw NSError(
        domain: "SafekeepAutofill",
        code: 4,
        userInfo: [NSLocalizedDescriptionKey: "Set an Apple development team for shared autofill storage."]
      )
    }

    var query = keyQuery
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecSuccess, let keyData = result as? Data {
      return SymmetricKey(data: keyData)
    }
    guard status == errSecItemNotFound else {
      throw keychainError(status)
    }

    let key = SymmetricKey(size: .bits256)
    let keyData = key.withUnsafeBytes { Data($0) }
    var insertQuery = keyQuery
    insertQuery[kSecValueData as String] = keyData
    insertQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    let insertStatus = SecItemAdd(insertQuery as CFDictionary, nil)
    guard insertStatus == errSecSuccess else {
      throw keychainError(insertStatus)
    }
    return key
  }

  private static func keychainError(_ status: OSStatus) -> NSError {
    NSError(
      domain: "SafekeepAutofillKeychain",
      code: Int(status),
      userInfo: [NSLocalizedDescriptionKey: "Could not access the shared autofill encryption key (OSStatus \(status))."]
    )
  }
}

public class SafekeepAutofillModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SafekeepAutofill")

    AsyncFunction("syncVault") { (entriesJSON: String) async throws -> Void in
      let data = Data(entriesJSON.utf8)
      let entries = try JSONDecoder().decode([AutofillEntry].self, from: data)
      try AutofillVault.write(data)
      try await Self.replaceCredentialIdentities(entries)
    }

    AsyncFunction("clearVault") { () async throws -> Void in
      try AutofillVault.clear()
      try await Self.removeCredentialIdentities()
    }

    AsyncFunction("isEnabled") { () async -> Bool in
      await withCheckedContinuation { continuation in
        ASCredentialIdentityStore.shared.getState { state in
          continuation.resume(returning: state.isEnabled)
        }
      }
    }

    AsyncFunction("openSettings") { () async throws -> Void in
      if #available(iOS 17.0, *) {
        try await ASSettingsHelper.openCredentialProviderAppSettings()
      } else {
        await MainActor.run {
          guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
          UIApplication.shared.open(url)
        }
      }
    }
  }

  private static func replaceCredentialIdentities(_ entries: [AutofillEntry]) async throws {
    let identities = entries.flatMap { entry -> [ASPasswordCredentialIdentity] in
      guard let domain = normalizedDomain(entry.website) else { return [] }
      return entry.credentials.compactMap { credential in
        guard credential.kind == "password" else { return nil }
        return ASPasswordCredentialIdentity(
          serviceIdentifier: ASCredentialServiceIdentifier(
            identifier: domain,
            type: .domain
          ),
          user: entry.username,
          recordIdentifier: "\(entry.id):\(credential.id)"
        )
      }
    }
    try await updateCredentialStore { completion in
      ASCredentialIdentityStore.shared.replaceCredentialIdentities(
        with: identities,
        completion: completion
      )
    }
  }

  private static func removeCredentialIdentities() async throws {
    try await updateCredentialStore { completion in
      ASCredentialIdentityStore.shared.removeAllCredentialIdentities(
        completion: completion
      )
    }
  }

  private static func updateCredentialStore(
    _ operation: (@escaping (Bool, Error?) -> Void) -> Void
  ) async throws {
    try await withCheckedThrowingContinuation { continuation in
      operation { success, error in
        if let error {
          continuation.resume(throwing: error)
        } else if success {
          continuation.resume()
        } else {
          continuation.resume(
            throwing: NSError(
              domain: "SafekeepAutofill",
              code: 5,
              userInfo: [NSLocalizedDescriptionKey: "iOS could not update autofill suggestions."]
            )
          )
        }
      }
    }
  }

  private static func normalizedDomain(_ value: String) -> String? {
    let candidate = value.contains("://") ? value : "https://\(value)"
    return URLComponents(string: candidate)?.host?.lowercased()
  }
}
