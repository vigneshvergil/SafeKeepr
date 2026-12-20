const appJson = require('./app.json');

module.exports = ({ config }) => {
  const iosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
  const iosUrlScheme = iosClientId
    ? `com.googleusercontent.apps.${iosClientId.replace('.apps.googleusercontent.com', '')}`
    : undefined;
  const plugins = [...(config.plugins || [])];
  if (!plugins.includes('./plugins/withSafekeepAutofill')) {
    plugins.push('./plugins/withSafekeepAutofill');
  }
  if (
    process.platform === 'win32' &&
    !plugins.includes('./plugins/withWindowsCmakePathLimit')
  ) {
    plugins.push('./plugins/withWindowsCmakePathLimit');
  }

  if (iosUrlScheme) {
    plugins.push([
      '@react-native-google-signin/google-signin',
      { iosUrlScheme },
    ]);
  }

  return {
    ...appJson.expo,
    ...config,
    scheme: 'safekeep',
    android: {
      ...appJson.expo.android,
      ...config.android,
      package: 'com.safekeepr.passwordmanager',
    },
    plugins,
  };
};
