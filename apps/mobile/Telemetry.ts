import * as Sentry from '@sentry/react-native';

function loadConfig(): {dsn?: string; debug?: boolean} {
  try {
    return require('./rustrak.local.js');
  } catch {
    return {};
  }
}

export function initTelemetry() {
  const config = loadConfig();
  const dsn = config.dsn?.trim();
  if (!dsn || Sentry.getClient()) return;

  Sentry.init({
    dsn,
    debug: config.debug === true,
    environment: __DEV__ ? 'development' : 'production',
    enableLogs: true,
    enableAutoConsoleLogs: false,
    sendDefaultPii: false,
    beforeBreadcrumb: breadcrumb => breadcrumb.category === 'console' ||
      breadcrumb.type === 'http' || breadcrumb.category === 'xhr' || breadcrumb.category === 'fetch'
      ? null : breadcrumb,
  });
  reportLog('UniSpace Android started');
}

export function reportError(
  error: unknown,
  options: {screen?: string; metadata?: Record<string, string | number | boolean | null>} = {},
) {
  if (!Sentry.getClient()) return;
  Sentry.captureException(error, {
    tags: options.screen ? {screen: options.screen} : undefined,
    extra: options.metadata,
  });
}

export function reportLog(
  message: string,
  level: 'info' | 'warning' | 'error' | 'critical' = 'info',
) {
  if (!Sentry.getClient()) return;
  const severity = level === 'warning' ? 'warn' : level === 'critical' ? 'fatal' : level;
  Sentry.logger[severity](message.slice(0, 512), {'service.name': 'unispace-android'});
}
