const { withInfoPlist } = require('expo/config-plugins');

const KEYCHAIN_GROUP =
  '$(AppIdentifierPrefix)group.com.safekeepr.passwordmanager';

module.exports = function withSafekeepAutofill(config) {
  return withInfoPlist(config, (config) => {
    config.modResults.SafekeepAutofillKeychainAccessGroup = KEYCHAIN_GROUP;
    return config;
  });
};
