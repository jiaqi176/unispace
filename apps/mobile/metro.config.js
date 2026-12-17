const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');
const { withLogBrewMetroConfig } = require('@logbrew/react-native/metro');

/**
 * Metro configuration
 * https://reactnative.dev/docs/metro
 *
 * @type {import('@react-native/metro-config').MetroConfig}
 */
const config = {};

module.exports = withLogBrewMetroConfig(
  mergeConfig(getDefaultConfig(__dirname), config),
);
