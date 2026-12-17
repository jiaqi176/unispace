/**
 * @format
 */

import { AppRegistry } from 'react-native';
import { initTelemetry } from './Telemetry';
import App from './App';
import { name as appName } from './app.json';

initTelemetry();
AppRegistry.registerComponent(appName, () => App);
