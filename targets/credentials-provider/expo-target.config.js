/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = config => ({
  type: "credentials-provider",
  name: "SafekeepCredentialProvider",
  bundleIdentifier: ".credential-provider",
  deploymentTarget: "15.1",
  entitlements: {
    "com.apple.security.application-groups": [
      "group.com.safekeepr.passwordmanager"
    ],
    "keychain-access-groups": [
      "$(AppIdentifierPrefix)group.com.safekeepr.passwordmanager"
    ],
    "com.apple.developer.authentication-services.autofill-credential-provider": true
  }
});