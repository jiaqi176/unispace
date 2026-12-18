const { existsSync } = require('node:fs');
const { join } = require('node:path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

const localTelemetryConfig = join(__dirname, 'rustrak.local.js');

/**
 * Metro configuration
 * https://reactnative.dev/docs/metro
 *
 * @type {import('@react-native/metro-config').MetroConfig}
 */
const config = {
  resolver: {
    resolveRequest(context, moduleName, platform) {
      if (
        moduleName === './rustrak.local.js' &&
        context.originModulePath === join(__dirname, 'Telemetry.ts') &&
        !existsSync(localTelemetryConfig)
      ) {
        return { type: 'empty' };
      }
      return context.resolveRequest(context, moduleName, platform);
    },
  },
};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
