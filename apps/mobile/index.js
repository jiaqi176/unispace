import {initTelemetry} from './Telemetry';

try {
  initTelemetry();
} catch {
  // Monitoring is optional and must not stop the application from starting.
}

require('expo-router/entry');
