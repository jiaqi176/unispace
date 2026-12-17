/**
 * @format
 */

import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';

AppRegistry.registerComponent(appName, () => App);

try {
  // React Native 0.81 appends a slash to URL paths, which LogBrew rejects.
  require('react-native-url-polyfill/auto');
  require('./Telemetry').initTelemetry();
} catch {
  // Monitoring is optional and must not stop the application from starting.
}
