'use strict';
(() => {
  const config = window.__UNISPACE_LOGBREW__;
  if (!config || !config.clientKey) return;

  const endpoint = 'https://api.logbrew.co/v1/logs';
  const queue = [];
  let timer = 0;

  const stamp = () => new Date().toISOString();
  const resource = {
    'service.name': config.service || 'unispace-windows',
    'service.version': (config.release || 'unispace-windows').split('@')[1] || '0.0.0',
    'deployment.environment.name': 'production'
  };

  function enqueue(severity, body) {
    queue.push({
      timeUnixNano: String(Date.now() * 1e6),
      severityText: severity,
      body: { stringValue: String(body).slice(0, 512) },
      attributes: [
        { key: 'service.name', value: { stringValue: resource['service.name'] } }
      ]
    });
    if (!timer) timer = setTimeout(flush, 800);
  }

  async function flush() {
    timer = 0;
    if (!queue.length) return;
    const batch = queue.splice(0, queue.length);
    try {
      await fetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-logbrew-key': config.clientKey
        },
        body: JSON.stringify({
          resourceLogs: [{
            resource: {
              attributes: Object.entries(resource).map(([key, value]) => ({
                key,
                value: { stringValue: String(value) }
              }))
            },
            scopeLogs: [{
              scope: { name: 'unispace-windows-ui' },
              logRecords: batch
            }]
          }]
        }),
        keepalive: true
      });
    } catch {
      // Offline or blocked — local host logs remain the source of truth.
    }
  }

  window.addEventListener('error', event => {
    enqueue('ERROR', event.message || 'window.error');
  });
  window.addEventListener('unhandledrejection', event => {
    const reason = event.reason;
    enqueue('ERROR', reason && reason.message ? reason.message : String(reason || 'unhandledrejection'));
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
  window.addEventListener('pagehide', flush);

  enqueue('INFO', `ui boot ${stamp()}`);
})();
