import CommonCrypto
import ExpoModulesCore
import Foundation

private let pbkdf2Iterations: UInt32 = 600_000
private let keyLength = 32
private let saltLength = 16

public class SafekeepCryptoModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SafekeepCrypto")

    AsyncFunction("deriveBackupKey") { (password: String, saltHex: String) throws -> String in
      try Self.deriveBackupKey(password: password, saltHex: saltHex)
    }
  }

  private static func deriveBackupKey(password: String, saltHex: String) throws -> String {
    guard let salt = decodeHex(saltHex), salt.count == saltLength else {
      throw NSError(
        domain: "SafekeepCrypto",
        code: 1,
        userInfo: [NSLocalizedDescriptionKey: "Backup salt must be 16 bytes of hexadecimal data."]
      )
    }

    let passwordData = Data(password.utf8)
    guard !passwordData.isEmpty else {
      throw NSError(
        domain: "SafekeepCrypto",
        code: 2,
        userInfo: [NSLocalizedDescriptionKey: "Backup password must not be empty."]
      )
    }

    var derivedKey = [UInt8](repeating: 0, count: keyLength)
    defer {
      for index in derivedKey.indices {
        derivedKey[index] = 0
      }
    }

    let status = passwordData.withUnsafeBytes { passwordBuffer in
      salt.withUnsafeBytes { saltBuffer in
        derivedKey.withUnsafeMutableBufferPointer { outputBuffer -> Int32 in
          guard
            let passwordBase = passwordBuffer.bindMemory(to: CChar.self).baseAddress,
            let saltBase = saltBuffer.bindMemory(to: UInt8.self).baseAddress,
            let outputBase = outputBuffer.baseAddress
          else {
            return kCCParamError
          }

          return CCKeyDerivationPBKDF(
            CCPBKDFAlgorithm(kCCPBKDF2),
            passwordBase,
            passwordData.count,
            saltBase,
            salt.count,
            CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
            pbkdf2Iterations,
            outputBase,
            keyLength
          )
        }
      }
    }

    guard status == kCCSuccess else {
      throw NSError(
        domain: "SafekeepCrypto",
        code: Int(status),
        userInfo: [NSLocalizedDescriptionKey: "Could not derive the backup encryption key."]
      )
    }

    return derivedKey.map { String(format: "%02x", $0) }.joined()
  }

  private static func decodeHex(_ value: String) -> [UInt8]? {
    let bytes = Array(value.utf8)
    guard bytes.count == saltLength * 2 else { return nil }
    var decoded = [UInt8]()
    decoded.reserveCapacity(saltLength)

    for index in stride(from: 0, to: bytes.count, by: 2) {
      guard let high = hexValue(bytes[index]), let low = hexValue(bytes[index + 1]) else {
        return nil
      }
      decoded.append((high << 4) | low)
    }

    return decoded
  }

  private static func hexValue(_ byte: UInt8) -> UInt8? {
    switch byte {
    case 48...57:
      return byte - 48
    case 65...70:
      return byte - 55
    case 97...102:
      return byte - 87
    default:
      return nil
    }
  }
}
