'use strict';
(() => {
  const invoke = window.__TAURI__?.core?.invoke;
  if (!invoke) return;

  function report(severity, message) {
    void invoke('report_ui_log', {
      error: severity === 'ERROR',
      message: String(message).slice(0, 512),
    }).catch(() => {});
  }

  window.unispaceUiLog = report;
  window.addEventListener('error', event => {
    report('ERROR', event.message || 'window.error');
  });
  window.addEventListener('unhandledrejection', event => {
    report('ERROR', event.reason?.message || event.reason || 'unhandledrejection');
  });
  report('INFO', 'UniSpace Windows UI started');
})();
