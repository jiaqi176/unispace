import {AppState, Platform} from 'react-native';
import {
  captureReactNativeError,
  createAppStateListener,
  createLogBrewReactNativeClient,
  createReactNativeFetchTransport,
  installLogBrewAndroidNativeDiagnostics,
} from '@logbrew/react-native';
import {installLogBrewReactNativeGlobalErrorHandler} from '@logbrew/react-native/global-errors';
import type {LogBrewClient} from '@logbrew/sdk';

type LocalConfig = {clientKey?: string};

const RELEASE = 'unispace-mobile@0.1.6';

let client: LogBrewClient | null = null;
let stopAppState: (() => void) | undefined;
let stopGlobalErrors: (() => void) | undefined;

function loadClientKey(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const local = require('./logbrew.local.js') as LocalConfig;
    return (local.clientKey || '').trim();
  } catch {
    return '';
  }
}

export function initTelemetry(): LogBrewClient | null {
  if (client) return client;
  const clientKey = loadClientKey();
  if (!clientKey) return null;

  client = createLogBrewReactNativeClient({
    clientKey,
    persistentQueue: 'auto',
    context: {
      schemaVersion: 1,
      resource: {
        service: {name: 'unispace-mobile'},
        deployment: {
          environment: __DEV__ ? 'development' : 'production',
          release: RELEASE,
        },
      },
    },
    transport: createReactNativeFetchTransport(),
  });

  stopAppState = createAppStateListener(client, AppState, {flushOnBackground: true});
  stopGlobalErrors = installLogBrewReactNativeGlobalErrorHandler({client}).uninstall;

  if (Platform.OS === 'android') {
    try {
      installLogBrewAndroidNativeDiagnostics({client});
    } catch {
      // Native module may be missing until a full rebuild.
    }
  }

  client.log(`evt_mobile_boot_${Date.now()}`, new Date().toISOString(), {
    level: 'info',
    message: 'UniSpace mobile started',
    logger: 'unispace-mobile',
  });

  return client;
}

export function reportError(
  error: unknown,
  options: {screen?: string; metadata?: Record<string, string | number | boolean | null>} = {},
) {
  if (!client) return;
  try {
    captureReactNativeError(client, error, {
      platform: Platform,
      appState: AppState,
      screen: options.screen,
      metadata: options.metadata,
    });
  } catch {
    // Telemetry must never break product flows.
  }
}

export function reportLog(
  message: string,
  level: 'info' | 'warning' | 'error' | 'critical' = 'info',
) {
  if (!client) return;
  try {
    client.log(`evt_mobile_${Date.now()}`, new Date().toISOString(), {
      level,
      message,
      logger: 'unispace-mobile',
    });
  } catch {
    // ignore
  }
}

export function stopTelemetry() {
  stopAppState?.();
  stopGlobalErrors?.();
  stopAppState = undefined;
  stopGlobalErrors = undefined;
}
