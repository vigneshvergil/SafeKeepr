const { withAppBuildGradle } = require('expo/config-plugins');

module.exports = function withWindowsCmakePathLimit(config) {
  if (process.platform !== 'win32') {
    return config;
  }

  return withAppBuildGradle(config, (config) => {
    const contents = config.modResults.contents;
    if (contents.includes('-DCMAKE_OBJECT_PATH_MAX=')) {
      return config;
    }

    const defaultConfig = /(\s*defaultConfig\s*\{\r?\n)/;
    if (!defaultConfig.test(contents)) {
      throw new Error(
        'Could not configure the Windows CMake object path limit in app/build.gradle.',
      );
    }

    config.modResults.contents = contents.replace(
      defaultConfig,
      '$1        externalNativeBuild {\n' +
        '            cmake {\n' +
        '                arguments "-DCMAKE_OBJECT_PATH_MAX=240"\n' +
        '            }\n' +
        '        }\n',
    );
    return config;
  });
};
