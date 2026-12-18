/**
 * @format
 */

import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';

AppRegistry.registerComponent(appName, () => App);

try {
  require('./Telemetry').initTelemetry();
} catch {
  // Monitoring is optional and must not stop the application from starting.
}
