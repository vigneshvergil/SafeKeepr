import AuthenticationServices
import CryptoKit
import Foundation
import LocalAuthentication
import Security
import UIKit

private let autofillAppGroup = "group.com.safekeepr.passwordmanager"
private let autofillKeyService = "com.safekeep.autofill"
private let autofillKeyAccount = "vault-key-v1"
private let autofillFileName = "safekeep-autofill-vault.enc"

private struct StoredCredential: Decodable {
    let id: String
    let label: String
    let kind: String
    let value: String
}

private final class CredentialTableViewCell: UITableViewCell {
    init() {
        super.init(style: .subtitle, reuseIdentifier: "credential")
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
    }
}

private struct StoredDetail: Decodable {
    let label: String
    let value: String
}

private struct StoredEntry: Decodable {
    let id: String
    let title: String
    let username: String
    let website: String
    let kind: String
    let credentials: [StoredCredential]
    let details: [StoredDetail]
}

private struct AutofillSelection {
    let entry: StoredEntry
    let credential: StoredCredential
}

private enum SharedAutofillVault {
    static func entries() throws -> [StoredEntry] {
        guard let container = FileManager.default.containerURL(
            forSecurityApplicationGroupIdentifier: autofillAppGroup
        ) else {
            throw NSError(
                domain: "SafekeepAutofill",
                code: 1,
                userInfo: [NSLocalizedDescriptionKey: "The shared autofill container is unavailable."]
            )
        }
        let url = container.appendingPathComponent(autofillFileName)
        let combined = try Data(contentsOf: url)
        guard combined.count <= 10 * 1024 * 1024,
              let sealed = try? AES.GCM.SealedBox(combined: combined) else {
            throw NSError(
                domain: "SafekeepAutofill",
                code: 2,
                userInfo: [NSLocalizedDescriptionKey: "The encrypted autofill vault is malformed."]
            )
        }
        let key = try readKey()
        let plaintext = try AES.GCM.open(sealed, using: key)
        return try JSONDecoder().decode([StoredEntry].self, from: plaintext)
    }

    static func selection(
        in entries: [StoredEntry],
        recordIdentifier: String?
    ) -> AutofillSelection? {
        guard let recordIdentifier else { return nil }
        for entry in entries {
            for credential in entry.credentials where credential.kind == "password" {
                if "\(entry.id):\(credential.id)" == recordIdentifier {
                    return AutofillSelection(entry: entry, credential: credential)
                }
            }
        }
        return nil
    }

    static func matching(
        _ entries: [StoredEntry],
        serviceIdentifiers: [ASCredentialServiceIdentifier]
    ) -> [AutofillSelection] {
        let domains = serviceIdentifiers.compactMap {
            normalizedDomain($0.identifier)
        }
        return entries.flatMap { entry -> [AutofillSelection] in
            guard let domain = normalizedDomain(entry.website) else { return [] }
            guard domains.isEmpty || domains.contains(where: {
                $0 == domain || $0.hasSuffix(".\(domain)")
            }) else {
                return []
            }
            return entry.credentials.compactMap { credential in
                guard credential.kind == "password" else { return nil }
                return AutofillSelection(entry: entry, credential: credential)
            }
        }
    }

    private static func readKey() throws -> SymmetricKey {
        guard let accessGroup = Bundle.main.object(
            forInfoDictionaryKey: "SafekeepAutofillKeychainAccessGroup"
        ) as? String,
              !accessGroup.isEmpty,
              !accessGroup.contains("$(") else {
            throw NSError(
                domain: "SafekeepAutofill",
                code: 3,
                userInfo: [NSLocalizedDescriptionKey: "Set an Apple development team for shared autofill storage."]
            )
        }

        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: autofillKeyService,
            kSecAttrAccount as String: autofillKeyAccount,
            kSecAttrAccessGroup as String: accessGroup,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess, let keyData = result as? Data else {
            throw NSError(
                domain: "SafekeepAutofillKeychain",
                code: Int(status),
                userInfo: [NSLocalizedDescriptionKey: "The shared autofill encryption key is unavailable."]
            )
        }
        return SymmetricKey(data: keyData)
    }

    private static func normalizedDomain(_ value: String) -> String? {
        let candidate = value.contains("://") ? value : "https://\(value)"
        return URLComponents(string: candidate)?.host?.lowercased()
    }
}

class CredentialProviderViewController: ASCredentialProviderViewController,
    UITableViewDataSource,
    UITableViewDelegate {
    private var selections: [AutofillSelection] = []
    private let titleLabel = UILabel()
    private let tableView = UITableView(frame: .zero, style: .insetGrouped)

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        configureInterface()
    }

    override func prepareCredentialList(
        for serviceIdentifiers: [ASCredentialServiceIdentifier]
    ) {
        authenticateAndLoad { [weak self] entries in
            guard let self else { return }
            self.selections = SharedAutofillVault.matching(
                entries,
                serviceIdentifiers: serviceIdentifiers
            )
            self.titleLabel.text = self.selections.isEmpty
                ? "No matching SafeKeepr logins"
                : "Choose a login"
            self.tableView.reloadData()
        }
    }

    override func provideCredentialWithoutUserInteraction(
        for credentialIdentity: ASPasswordCredentialIdentity
    ) {
        extensionContext.cancelRequest(
            withError: NSError(
                domain: ASExtensionErrorDomain,
                code: ASExtensionError.userInteractionRequired.rawValue
            )
        )
    }

    override func prepareInterfaceToProvideCredential(
        for credentialIdentity: ASPasswordCredentialIdentity
    ) {
        authenticateAndLoad { [weak self] entries in
            guard let self else { return }
            guard let selection = SharedAutofillVault.selection(
                in: entries,
                recordIdentifier: credentialIdentity.recordIdentifier
            ) else {
                self.cancel(with: .credentialIdentityNotFound)
                return
            }
            self.complete(selection)
        }
    }

    @objc private func cancelRequest() {
        extensionContext.cancelRequest(
            withError: NSError(
                domain: ASExtensionErrorDomain,
                code: ASExtensionError.userCanceled.rawValue
            )
        )
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        selections.count
    }

    func tableView(
        _ tableView: UITableView,
        cellForRowAt indexPath: IndexPath
    ) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(
            withIdentifier: "credential",
            for: indexPath
        )
        let selection = selections[indexPath.row]
        cell.textLabel?.text = selection.entry.title
        let credentialLabel = selection.credential.label
        cell.detailTextLabel?.text = [selection.entry.username, credentialLabel]
            .filter { !$0.isEmpty }
            .joined(separator: " · ")
        cell.accessoryType = .disclosureIndicator
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        complete(selections[indexPath.row])
    }

    private func configureInterface() {
        titleLabel.font = .preferredFont(forTextStyle: .headline)
        titleLabel.textAlignment = .center
        titleLabel.text = "Authenticate to use SafeKeepr"

        let cancelButton = UIButton(type: .system)
        cancelButton.setTitle("Cancel", for: .normal)
        cancelButton.addTarget(self, action: #selector(cancelRequest), for: .touchUpInside)

        tableView.dataSource = self
        tableView.delegate = self
        tableView.register(
            CredentialTableViewCell.self,
            forCellReuseIdentifier: "credential"
        )

        let subviews: [UIView] = [titleLabel, tableView, cancelButton]
        subviews.forEach {
            $0.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview($0)
        }
        NSLayoutConstraint.activate([
            titleLabel.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 12),
            titleLabel.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 20),
            titleLabel.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -20),
            tableView.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 8),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: cancelButton.topAnchor, constant: -8),
            cancelButton.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 20),
            cancelButton.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -20),
            cancelButton.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -8),
            cancelButton.heightAnchor.constraint(equalToConstant: 44),
        ])
    }

    private func authenticateAndLoad(_ completion: @escaping ([StoredEntry]) -> Void) {
        let context = LAContext()
        context.evaluatePolicy(
            .deviceOwnerAuthentication,
            localizedReason: "Authenticate to autofill a SafeKeepr password"
        ) { [weak self] success, error in
            DispatchQueue.main.async {
                guard let self else { return }
                guard success else {
                    self.showFailure(error?.localizedDescription ?? "Phone authentication was cancelled.")
                    return
                }
                do {
                    completion(try SharedAutofillVault.entries())
                } catch {
                    self.showFailure(error.localizedDescription)
                }
            }
        }
    }

    private func complete(_ selection: AutofillSelection) {
        let credential = ASPasswordCredential(
            user: selection.entry.username,
            password: selection.credential.value
        )
        extensionContext.completeRequest(
            withSelectedCredential: credential,
            completionHandler: nil
        )
    }

    private func showFailure(_ message: String) {
        titleLabel.text = message
        tableView.isHidden = true
    }

    private func cancel(with code: ASExtensionError.Code) {
        extensionContext.cancelRequest(
            withError: NSError(domain: ASExtensionErrorDomain, code: code.rawValue)
        )
    }
}
