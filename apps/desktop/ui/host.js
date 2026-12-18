'use strict';
const app = document.querySelector('#app');
const navigation = document.querySelector('#navigation');
const feedback = document.querySelector('#feedback');
const pairDialog = document.querySelector('#pair-dialog');
const requestDialog = document.createElement('dialog');
requestDialog.id = 'request-dialog';
requestDialog.className = 'sheet';
requestDialog.setAttribute('aria-labelledby', 'request-title');
document.body.appendChild(requestDialog);
const dismissedRequests = new Set();
requestDialog.addEventListener('cancel', event => {
  if (requestDecisionRunning) { event.preventDefault(); return; }
  if (requestDialog.dataset.id) dismissedRequests.add(requestDialog.dataset.id);
});
let requestDecisionRunning = false;
let requestDecisionVersion = 0;
requestDialog.addEventListener('click', event => {
  const button = event.target.closest('[data-action="approve"], [data-action="deny"]');
  if (button) submitPairingDecision(button);
});

async function submitPairingDecision(button) {
  const {id, action} = button.dataset;
  if (requestDecisionRunning || !id) return;
  const inDialog = requestDialog.open && requestDialog.dataset.id === id;
  const allow = action === 'approve';
  const buttons = inDialog ? [...requestDialog.querySelectorAll('[data-action]')] : [button];
  const status = inDialog ? requestDialog.querySelector('[data-request-status]') : null;
  requestDecisionRunning = true;
  requestDecisionVersion++;
  for (const control of buttons) control.disabled = true;
  if (status) status.textContent = '正在提交…';
  try {
    await invoke('decide_pairing', {id, allow});
    dismissedRequests.add(id);
    if (pairing) pairing.pending = pairing.pending.filter(item => item.id !== id);
    if (inDialog) requestDialog.close();
    showFeedback(allow ? '已允许连接，请在手机上继续。' : '已拒绝连接请求。');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (status) status.textContent = message;
    else showFeedback(message);
    window.unispaceUiLog?.('ERROR',
      allow ? 'pairing_decision_failed action=approve' : 'pairing_decision_failed action=deny');
  } finally {
    for (const control of buttons) control.disabled = false;
    requestDecisionRunning = false;
    if (activePage === 'devices') render();
    refreshPendingRequests();
    refresh();
  }
}
const confirmDialog = document.createElement('dialog');
confirmDialog.id = 'confirm-dialog';
confirmDialog.className = 'sheet';
document.body.appendChild(confirmDialog);
let confirmResolve = null;
function askConfirm({title, body, confirmLabel = '确认', danger = false}) {
  return new Promise(resolve => {
    const previous = document.activeElement;
    confirmResolve = resolve;
    confirmDialog.innerHTML = `<div class="dialog-head"><h2>${escape(title)}</h2></div><div class="pair-info"><p class="dialog-copy">${escape(body)}</p><div class="dialog-actions"><button type="button" class="btn" data-confirm="cancel">取消</button><button type="button" class="btn ${danger ? 'danger' : 'primary'}" data-confirm="ok">${escape(confirmLabel)}</button></div></div>`;
    const finish = value => {
      if (!confirmResolve) return;
      const done = confirmResolve;
      confirmResolve = null;
      if (confirmDialog.open) confirmDialog.close();
      if (previous?.isConnected) previous.focus({preventScroll:true});
      done(value);
    };
    confirmDialog.onclick = event => {
      const button = event.target.closest('[data-confirm]');
      if (button) finish(button.dataset.confirm === 'ok');
    };
    confirmDialog.onclose = () => {
      if (!confirmResolve) return;
      const done = confirmResolve;
      confirmResolve = null;
      if (previous?.isConnected) previous.focus({preventScroll:true});
      done(false);
    };
    confirmDialog.showModal();
    confirmDialog.querySelector(`[data-confirm="${danger ? 'cancel' : 'ok'}"]`)?.focus();
  });
}
let pairTrigger;
const tauri = window.__TAURI__;
const invoke = (name, payload) => tauri.core.invoke(name, payload);
const currentWindow = tauri?.window?.getCurrentWindow?.();
const syncWindowState = async () => {
  if (!currentWindow) return;
  try { document.body.classList.toggle('window-maximized', await currentWindow.isMaximized()); } catch {}
};
document.querySelector('.window-actions')?.addEventListener('click', async event => {
  const button = event.target.closest('[data-window]');
  if (!button || !currentWindow) return;
  const action = button.dataset.window;
  if (action === 'minimize') await currentWindow.minimize();
  else if (action === 'maximize') { await currentWindow.toggleMaximize(); await syncWindowState(); }
  else if (action === 'close') await currentWindow.close();
});
window.addEventListener('resize', () => { syncWindowState(); });
syncWindowState();
const escape = value => String(value ?? '').replace(/[&<>"']/g, key => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[key]));
const steps = ['数据目录', '管理员', '共享文件夹', '连接手机'];
const states = {running:'服务运行中', local:'仅本机可访问', paused:'服务已暂停', error:'服务异常'};
const draft = {step:0, root:'', shared:'', username:'', password:'', autostart:true};
let current;
let loading = false;
let requestRunning = false;
let feedbackTimer;
let pairing;
let pendingRequests = [];
let pairingRefreshRunning = false;
let pairingRefreshFailed = false;
let lastPageHtml;
let spaces = [];
let uploads = [];
let transferError = '';
let backups = [];
let backupError = '';
let transferBusy = false;
let editingSpaces = false;
let confirmingSpace = null;
let activePage = 'overview';
let recent = [];
let members = [];
let mountPerms = [];
let permissionMounts = [];
let editingMember = false;
let memberCode = null;
let services = null;
let auditLogs = [];
let trashSettings = {retentionDays: 30};

const drawings = {
  home: '<path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="M9.5 21v-6h5v6"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  transfer: '<path d="M12 4v11m-4-4 4 4 4-4M5 20h14"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  download: '<path d="M12 4v12m-5-5 5 5 5-5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  photo: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="9" r="1.4"/><path d="m21 16-5-5-8 9"/>',
  film: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3z"/>',
  play: '<path d="m9 5 11 7-11 7z"/>',
  users: '<circle cx="9" cy="7" r="3"/><path d="M3 20v-3a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v3M16 4a3 3 0 0 1 0 6m2 3a4 4 0 0 1 3 4v3"/>',
  phone: '<rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M10 18.5h4"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5S9.6 5.9 12 3.5Z"/>',
  server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01m4-9h6m-6 9h6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1-1.9 1.9-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5v.1h-2.7v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1-1.9-1.9.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1h-.1v-2.7h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1 1.9-1.9.1.1a1.6 1.6 0 0 0 1.8.3 1.6 1.6 0 0 0 1-1.5v-.1H15v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1 1.9 1.9-.1.1a1.6 1.6 0 0 0-.3 1.8 1.6 1.6 0 0 0 1.5 1h.1V14h-.1a1.6 1.6 0 0 0-1.5 1Z" transform="translate(-1.4 -.6)"/>',
  shield: '<path d="M12 3c3 2 5 3 8 3v6c0 4.5-3.2 7.5-8 9-4.8-1.5-8-4.5-8-9V6c3 0 5-1 8-3Z"/><path d="m9 12 2 2 4-4"/>',
  trash: '<path d="M3 6h18M8 6V3h8v3m3 0-1 15H6L5 6m5 4v7m4-7v7"/>',
  refresh: '<path d="M20 4v5h-5M4 20v-5h5M4.6 9a8 8 0 0 1 13.2-2.7L20 9M4 15l2.2 2.7A8 8 0 0 0 19.4 15"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1.4"/><rect x="14" y="3" width="7" height="7" rx="1.4"/><rect x="3" y="14" width="7" height="7" rx="1.4"/><rect x="14" y="14" width="7" height="7" rx="1.4"/>',
  doc: '<path d="M6 3h8l5 5v13H6zM14 3v6h5M9 13h7m-7 4h7"/>',
  dots: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4m10 0h4M3 15h4m10 0h4"/>',
  play: '<circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4Z"/>',
};
const icon = name => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${drawings[name] || drawings.doc}</svg>`;
const tagHtml = (label, style = '', dot = false) => `<span class="tag ${style}">${dot ? '<i class="dot"></i>' : ''}${label}</span>`;
const pageHead = (heading, sub = '', actions = '') => `<header class="page-head"><div><h1 tabindex="-1">${heading}</h1>${sub ? `<p>${sub}</p>` : ''}</div>${actions ? `<div class="page-actions">${actions}</div>` : ''}</header>`;
const tile = glyph => `<span class="tile-icon">${icon(glyph)}</span>`;
const btnHtml = (label, action, style = '', glyph = '', attrs = '') => `<button type="button" class="btn ${style}" data-action="${action}"${attrs}>${glyph ? icon(glyph) : ''}${label}</button>`;
const linkHtml = (label, action, attrs = '') => `<button type="button" class="text-button" data-action="${action}"${attrs}>${label}</button>`;

function humanSize(value) {
  if (value < 1000) return `${value} B`;
  if (value >= 1e12) return `${(value / 1e12).toFixed(2)} TB`;
  if (value >= 1e9) return `${(value / 1e9).toFixed(1)} GB`;
  if (value >= 1e6) {
    const mb = value / 1e6;
    return `${mb >= 10 ? mb.toFixed(0) : mb.toFixed(1).replace(/\.0$/, '')} MB`;
  }
  return `${(value / 1e3).toFixed(0)} KB`;
}

function cleanPath(value) {
  return String(value ?? '').replace(/^\\\\\?\\/, '');
}

function showFeedback(message) {
  clearTimeout(feedbackTimer);
  feedback.textContent = message;
  feedbackTimer = setTimeout(() => { feedback.textContent = ''; }, 4200);
}

function networkCard(data) {
  const primary = data.addresses.find(address => address.listening);
  const origin = primary && data.port ? `${primary.ip}:${data.port}` : '';
  return `<section class="panel pair-card"><div class="card-head"><h2>局域网连接</h2>${tagHtml(origin ? '可用' : '不可用', origin ? '' : 'neutral', true)}</div><p class="muted">${origin ? '手机连接同一 Wi-Fi 后，可打开地址检查连通性。' : '请连接家庭网络后查看局域网地址。'}</p>${origin ? `<div class="connection">${data.qrUrl ? `<img class="qr" alt="局域网连通性检查二维码" width="72" height="72" src="${escape(data.qrUrl)}">` : ''}<div><strong class="address">${escape(origin)}</strong><p class="muted">服务连通性检查</p></div></div><div class="toolbar">${btnHtml('复制连接地址', 'copy', '', 'copy')}</div>` : ''}</section>`;
}

function openPairInfo(trigger) {
  const address = current.addresses.find(item => item.listening)?.ip;
  const origin = address && current.port ? `${address}:${current.port}` : '';
  const code = pairing?.code ? pairing.code.replace(/^(...)/, '$1 ') : '';
  pairDialog.querySelector('.pair-info').innerHTML = origin && pairing
    ? `<p class="dialog-copy">让手机与电脑连上同一个 Wi-Fi，再在 Android 输入六位配对码。</p><div class="connection">${current.qrUrl ? `<img class="qr" src="${escape(current.qrUrl)}" width="76" height="76" alt="局域网连通性检查二维码">` : ''}<div><strong class="pair-code">${escape(code)}</strong><p class="muted">${escape(origin)}</p></div></div><div class="dialog-actions"><button type="button" class="btn primary" data-copy-pair>${icon('copy')}复制连接地址</button></div>`
    : '<div class="notice warn">局域网暂不可用。请确认服务已启动，并连接家庭网络。</div>';
  pairTrigger = trigger;
  pairDialog.showModal();
}

pairDialog.addEventListener('click', async event => {
  if (!event.target.closest('[data-copy-pair]')) return;
  try {
    await invoke('copy_address');
    pairDialog.querySelector('.pair-feedback').textContent = '已复制局域网地址';
  } catch (error) {
    pairDialog.querySelector('.pair-feedback').textContent = String(error);
  }
});
pairDialog.addEventListener('close', () => {
  pairDialog.querySelector('.pair-feedback').textContent = '';
  pairTrigger?.focus({preventScroll:true});
  pairTrigger = null;
});

function syncRequestDialog() {
  for (const id of dismissedRequests) {
    if (!pendingRequests.some(item => item.id === id)) dismissedRequests.delete(id);
  }
  if (requestDecisionRunning) return;
  if (requestDialog.open) {
    const showing = pendingRequests.find(item => item.id === requestDialog.dataset.id);
    const remaining = requestDialog.querySelector('[data-remaining]');
    if (showing) {
      remaining.textContent = `剩余 ${showing.seconds} 秒`;
    } else {
      const status = requestDialog.querySelector('[data-request-status]');
      if (!status.textContent) { requestDialog.close(); showFeedback('连接请求已结束，请在手机上重新发起。'); return; }
      remaining.textContent = '请求已结束';
      requestDialog.querySelectorAll('[data-action]').forEach(button => { button.disabled = true; });
      requestDialog.querySelector('[data-close-request]').hidden = false;
    }
    return;
  }
  const pending = pendingRequests.find(item => !dismissedRequests.has(item.id));
  if (!pending || document.querySelector('dialog[open]')) return;
  requestDialog.dataset.id = pending.id;
  requestDialog.innerHTML = `<div class="dialog-head"><h2 id="request-title">设备请求连接</h2></div><div class="pair-info"><p class="dialog-copy"><strong>${escape(pending.name)}</strong> 请求连接这台电脑。</p><p class="muted">Android · ${escape(pending.ip)} · <span data-remaining>剩余 ${pending.seconds} 秒</span></p><p class="pair-feedback" role="status" data-request-status></p><div class="dialog-actions">${btnHtml('允许连接', 'approve', 'primary', '', ` data-id="${escape(pending.id)}"`)}${btnHtml('拒绝', 'deny', '', '', ` data-id="${escape(pending.id)}"`)}<form method="dialog" data-close-request hidden><button class="btn">关闭</button></form></div></div>`;
  requestDialog.showModal();
}

function servicesPanel(services, data) {
  const active = Boolean(services);
  const dav = services?.davEnabled;
  const smb = services?.smbEnabled;
  const https = services?.httpsEnabled;
  const davUrl = services?.davUrl && data.status === 'running' ? services.davUrl : '';
  const smbUrl = services?.smbUrl && data.status === 'running' ? services.smbUrl : '';
  const httpsUrl = services?.httpsUrl && data.status === 'running' ? services.httpsUrl : '';
  const httpsDavUrl = services?.httpsDavUrl && data.status === 'running' ? services.httpsDavUrl : '';
  const fingerprint = services?.httpsFingerprint || '';
  const copyButton = (value, label = '复制地址') => value ? btnHtml(label, 'copy-service', '', 'copy', ` data-value="${escape(value)}"`) : '';
  const serviceHead = (title, name, enabled, action, available = active) => `<div class="card-head service-head"><h2>${title}</h2><div class="service-controls">${tagHtml(enabled ? '已开启' : '已关闭', enabled ? '' : 'neutral', true)}${(available || enabled) ? btnHtml((enabled ? '关闭 ' : '开启 ') + name, action, enabled ? 'danger' : 'primary') : ''}</div></div>`;
  const guide = `<section class="panel list-panel"><div class="card-head"><h2>连接指引</h2></div>
    <div class="row">${tile('film')}<div class="row-main"><strong>电视 / 盒子（Kodi）</strong><small>添加文件源 → WebDAV → 输入上方 WebDAV 地址，账号密码使用家庭成员的用户名和密码。</small></div></div>
    <div class="row">${tile('play')}<div class="row-main"><strong>VLC / Infuse / nPlayer</strong><small>新建 WebDAV 或网络连接，填入地址与账号密码即可浏览共享空间和授权文件夹。</small></div></div>
    <div class="row">${tile('globe')}<div class="row-main"><strong>Windows 资源管理器</strong><small>映射网络驱动器 → 输入 \\\\电脑IP\\Unispace（需开启 SMB）。</small></div></div>
    <div class="row">${tile('folder')}<div class="row-main"><strong>macOS 访达</strong><small>前往 → 连接服务器 → 输入 smb://电脑IP/Unispace 或 WebDAV 地址。</small></div></div>
  </section>`;
  return `<div class="page">${pageHead('对外服务', '让电视、电脑和第三方播放器通过 WebDAV / SMB 读取共享空间。')}
    <div class="settings-grid">
      <section class="panel list-panel">${serviceHead('WebDAV', 'WebDAV', dav, 'toggle-dav')}
        <div class="row">${tile('globe')}<div class="row-main"><strong>服务地址</strong><small>${davUrl ? escape(davUrl) : (dav ? '等待服务就绪' : '关闭后不监听 8788 端口')}</small></div>${copyButton(davUrl)}</div>
        <p class="muted">支持 Kodi、VLC、Infuse、nPlayer、访达与资源管理器，使用家庭成员账号密码鉴权。</p>
      </section>
      <section class="panel list-panel">${serviceHead('系统 SMB', 'SMB', smb, 'toggle-smb', active && services?.smbSupported)}
        <div class="row">${tile('server')}<div class="row-main"><strong>共享路径</strong><small>${smbUrl ? escape(smbUrl) : '关闭或在系统不支持时隐藏'}</small></div>${copyButton(smbUrl)}</div>
        ${smb && services?.smbMessage ? `<p class="notice">${escape(services.smbMessage)}</p>` : ''}
        <p class="muted">${services?.smbSupported ? '复用 Windows 系统 SMB 共享，映射共享空间目录，需管理员权限。' : '当前系统不支持自动配置 SMB，可改用 WebDAV。'}</p>
      </section>
      <section class="panel list-panel">${serviceHead('HTTPS 加密', 'HTTPS', https, 'toggle-https')}
        <div class="row">${tile('lock')}<div class="row-main"><strong>HTTPS 服务地址</strong><small>${httpsUrl ? escape(httpsUrl) : (https ? '等待服务就绪' : '开启后使用自签证书提供 HTTPS API 与 WebDAV')}</small></div>${copyButton(httpsUrl)}</div>
        ${https && httpsDavUrl ? `<div class="row">${tile('globe')}<div class="row-main"><strong>HTTPS WebDAV</strong><small>${escape(httpsDavUrl)}</small></div>${copyButton(httpsDavUrl)}</div>` : ''}
        ${fingerprint ? `<div class="row">${tile('shield')}<div class="row-main"><strong>证书指纹（SHA-256）</strong><small class="fingerprint">${escape(fingerprint)}</small></div>${copyButton(fingerprint, '复制指纹')}</div>` : ''}
        <p class="muted">手机首次连接时核对并确认此指纹后固定信任；HTTP 端口保持兼容可用。</p>
      </section>
    </div>
    ${guide}
  </div>`;
}

function pairingPanel() {
  if (!pairing) return '';
  const pending = pairing.pending.map(item => `<div class="notice warn"><strong>${escape(item.name)} 请求连接</strong><p>Android · ${escape(item.ip)} · 剩余 ${item.seconds} 秒</p><div class="toolbar">${btnHtml('允许连接', 'approve', 'primary', '', ` data-id="${escape(item.id)}"`)}${btnHtml('拒绝', 'deny', '', '', ` data-id="${escape(item.id)}"`)}</div></div>`).join('');
  const devices = pairing.devices.map(item => {
    const details = [item.platform === 'android' ? 'Android' : item.platform, item.online ? '在线' : '离线'];
    if (item.ip) details.push(item.ip);
    if (item.connectedAt) details.push(`连接于 ${new Date(item.connectedAt).toLocaleTimeString('zh-CN')}`);
    else if (item.lastSeen) details.push(`最近连接 ${new Date(item.lastSeen).toLocaleString('zh-CN')}`);
    const id = escape(item.id);
    return `<div class="row">${tile('phone')}<div class="row-main"><strong>${escape(item.name)}</strong><small>${escape(details.join(' · '))}</small></div>${tagHtml(item.online ? '在线' : '离线', item.online ? '' : 'neutral', true)}${item.online ? btnHtml('断开连接', 'disconnect', '', '', ` data-id="${id}"`) : ''}${btnHtml('撤销信任', 'revoke', 'quiet', '', ` data-id="${id}"`)}</div>`;
  }).join('');
  return `<section class="panel list-panel pair-panel">
    <div class="row">${tile('lock')}<div class="row-main"><strong class="pair-code">${escape(pairing.code.slice(0,3))} ${escape(pairing.code.slice(3))}</strong><small>在 Android 输入六位配对码。配对成功后会生成新码。</small></div>${tagHtml('配对码', 'neutral')}</div>
    ${pending}
    ${devices || '<p class="empty">已信任的设备会显示在这里。</p>'}
  </section>`;
}

function spacesPanel() {
  const rows = spaces.map(item => {
    const unavailable = item.available === false;
    return `<div class="row">${tile('folder')}<div class="row-main"><strong>${escape(item.name)}</strong><small>${escape(cleanPath(item.root))} · ${item.readOnly ? '只读' : '可读写'}${unavailable ? ' · 外接设备未连接，重新插回后自动恢复' : ''}</small></div>${unavailable ? tagHtml('设备未连接', 'warn', true) : ''}${tagHtml(item.readOnly ? '只读' : '可读写', 'neutral')}${btnHtml('移除共享', 'remove-space', 'quiet', '', ` data-id="${escape(item.id)}"`)}</div>`;
  }).join('');
  const pending = spaces.find(item => item.id === confirmingSpace);
  return `<section class="panel list-panel">
    ${rows || '<p class="empty">尚未添加目录。添加后，文件会按授权显示给家人。</p>'}
    ${pending ? `<div class="notice warn"><strong>移除「${escape(pending.name)}」的共享？</strong><p>电脑上的原文件会保留。</p><div class="toolbar">${btnHtml('取消', 'cancel-remove-space')}${btnHtml('确认移除共享', 'confirm-remove-space', 'danger', '', ` data-id="${escape(pending.id)}"`)}</div></div>` : ''}
  </section>
  ${editingSpaces ? `<form id="space-form" class="panel form-panel"><h2>添加共享文件夹</h2><p class="muted">把电脑上的目录添加到家庭云盘，原文件保留在原位置。</p><label class="field">显示名称<input name="name" required maxlength="40" placeholder="例如 家庭相册"></label><div class="field">电脑目录</div><div class="pathbox"><input name="path" aria-label="电脑目录" required placeholder="D:\\家庭相册"><button type="button" class="btn" data-action="browse-space">选择目录</button></div><label class="check"><input name="readOnly" type="checkbox" checked>只允许读取</label><div class="actions"><button type="button" class="btn" data-action="cancel-space">取消</button><button class="btn primary" type="submit">添加共享目录</button></div></form>` : ''}`;
}

function membersPanel() {
  const rows = members.map(item => {
    const admin = item.role === 'admin';
    const id = escape(item.id);
    const code = memberCode && memberCode.id === item.id
      ? `<div class="notice"><strong>${escape(item.name)} 的配对码：<span class="pair-code">${escape(memberCode.code.replace(/^(...)/, '$1 '))}</span></strong><p>让家人在手机上输入此配对码，10 分钟内有效，配对成功后作废。</p></div>`
      : '';
    return `<div class="row">${tile('users')}<div class="row-main"><strong>${escape(item.name)}</strong><small>${escape(item.username)} · ${admin ? '管理员' : '家庭成员'} · ${item.devices} 台设备${item.status === 'locked' ? ' · 已停用' : ''}</small></div>${tagHtml(item.status === 'active' ? '正常' : '已停用', item.status === 'active' ? '' : 'warn', true)}${admin ? '' : btnHtml('配对码', 'member-code', '', '', ` data-id="${id}"`) + btnHtml(item.status === 'active' ? '停用' : '启用', 'member-toggle', 'quiet', '', ` data-id="${id}" data-status="${item.status === 'active' ? 'locked' : 'active'}"`) + btnHtml('移除', 'member-remove', 'quiet', '', ` data-id="${id}"`)}</div>${code}`;
  }).join('');
  const others = members.filter(item => item.role !== 'admin');
  const matrix = permissionMounts.map(mount => {
    const cells = others.map(user => {
      const current = mountPerms.find(row => row.mountId === mount.id && row.userId === user.id)?.perm ?? (mount.id === 'shared' ? 'rw' : 'none');
      return `<select aria-label="${escape(user.name)} 对 ${escape(mount.name)} 的权限" data-perm data-mount="${escape(mount.id)}" data-user="${escape(user.id)}"><option value="none"${current === 'none' ? ' selected' : ''}>不可见</option><option value="ro"${current === 'ro' ? ' selected' : ''}>只读</option><option value="rw"${current === 'rw' ? ' selected' : ''}>可读写</option></select>`;
    }).join('');
    return `<div class="row">${tile('folder')}<div class="row-main"><strong>${escape(mount.name)}</strong><small>${mount.builtin ? '内置共享空间' : (mount.readOnly ? '目录本身为只读' : '共享文件夹')}</small></div><div class="toolbar">${cells || '<span class="muted">暂无家庭成员</span>'}</div></div>`;
  }).join('');
  return `<section class="panel list-panel">
      <div class="card-head"><h2>家庭成员</h2>${editingMember ? '' : btnHtml('添加成员', 'open-member', 'primary', 'plus')}</div>
      ${rows || '<p class="empty">尚未添加家庭成员。</p>'}
    </section>
    ${editingMember ? `<form id="member-form" class="panel form-panel"><h2>添加家庭成员</h2><p class="muted">家庭成员只能看到管理员授权的共享文件夹和自己的个人空间。</p><label class="field">用户名<input name="username" required maxlength="32" autocomplete="off" placeholder="例如 xiaoming"></label><label class="field">显示名称<input name="name" required maxlength="32" placeholder="例如 小明"></label><label class="field">初始密码<input name="password" type="password" minlength="8" required autocomplete="new-password"></label><div class="actions"><button type="button" class="btn" data-action="cancel-member">取消</button><button class="btn primary" type="submit">创建成员</button></div></form>` : ''}
    <section class="panel list-panel"><div class="card-head"><h2>目录权限</h2></div>
      ${matrix || '<p class="empty">添加共享文件夹后，可在这里按成员分配只读或读写权限。</p>'}
    </section>`;
}

function transferPanel() {
  const labels = {queued:'等待手机继续', running:'接收中', paused:'已暂停', host_paused:'电脑已暂停', done:'已完成'};
  const rows = uploads.map(task => {
    const progress = task.status === 'done' ? 100 : task.size ? Math.min(100, Math.floor(task.transferred / task.size * 100)) : 0;
    const id = escape(task.id);
    const action = ['paused', 'host_paused'].includes(task.status) ? 'resume' : 'pause';
    const label = labels[task.status] ?? task.status;
    return `<li class="task">
      <div class="row">${tile('upload')}<div class="row-main"><strong>${escape(task.name)}</strong><small>${escape(label)} · ${humanSize(task.transferred)} / ${humanSize(task.size)}</small></div>${tagHtml(escape(label), task.status === 'done' ? '' : 'neutral', true)}</div>
      <div class="task-progress"><progress class="progress" value="${progress}" max="100" aria-label="${escape(task.name)}的上传进度"></progress><span>${progress}%</span></div>
      ${task.status !== 'done' ? `<div class="toolbar"><button type="button" class="btn" data-action="transfer-${action}" data-id="${id}"${transferBusy ? ' disabled' : ''}>${action === 'pause' ? '暂停' : '允许继续'}</button></div>` : ''}
    </li>`;
  }).join('');
  return `<section class="panel list-panel" aria-labelledby="upload-tasks-heading"><div class="card-head"><h2 id="upload-tasks-heading">手机上传</h2>${uploads.length ? tagHtml(`${uploads.length} 项`, 'neutral') : ''}</div>${transferError ? `<p class="notice warn" role="status">${escape(transferError)}</p>` : ''}${rows ? `<ul class="task-list">${rows}</ul>` : transferError ? '' : '<p class="empty">暂无上传任务。</p>'}</section>`;
}

function backupPanel() {
  const rows = backups.map(task => `<div class="row">${tile('photo')}<div class="row-main"><strong>${escape(task.deviceName)}</strong><small>我的空间 / ${escape(task.config.target)} · ${task.config.enabled ? '已开启' : '已关闭'}</small><small>${task.done} 已备份 · ${task.pending} 待备份 · ${task.failed} 待重试</small></div>${tagHtml(task.config.enabled ? '已开启' : '已关闭', task.config.enabled ? '' : 'neutral', true)}</div>`).join('');
  return `<section class="panel list-panel" aria-labelledby="backup-tasks-heading"><div class="card-head"><h2 id="backup-tasks-heading">相册备份</h2></div>${backupError ? `<p class="notice warn" role="status">${escape(backupError)}</p>` : ''}${rows || (backupError ? '' : '<p class="empty">手机开启相册备份后，进度会显示在这里。</p>')}</section>`;
}

function overview(data) {
  const disk = data.disk;
  const used = disk ? disk.total - disk.free : 0;
  const address = data.addresses.find(item => item.listening)?.ip;
  const online = pairing?.devices.filter(item => item.online) ?? [];
  const pending = pairing?.pending[0];
  const healthy = data.status === 'running' && !data.problem;
  const diskLow = disk && disk.total > 0 && disk.free / disk.total < 0.1;
  const device = pending ? `${pending.name} 正在等待授权` : online.length ? `${online[0].name} · ${online[0].platform === 'android' ? 'Android' : online[0].platform}` : '当前没有在线设备';
  const activity = recent.slice(0, 3).map(item => `<li class="activity-row"><span class="tile-icon">${icon('phone')}</span><div class="activity-copy"><strong>${escape(item.title)}</strong><small>${escape(item.detail)}</small></div><time datetime="${new Date(item.time).toISOString()}">${escape(new Date(item.time).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}))}</time></li>`).join('');
  return `<div class="page overview-page">
    ${pageHead('概览', '管理家庭云盘的存储、连接和共享。', `<button class="btn" type="button" data-action="toggle">${icon('server')}${data.port ? '暂停服务' : '恢复服务'}</button>`)}
    ${data.problem ? `<p class="notice warn" role="status">${escape(data.problem)}</p>` : ''}
    ${diskLow ? `<p class="notice warn" role="status">主机磁盘可用空间不足 10%，仅剩 ${escape(humanSize(disk.free))}，请及时清理或更换数据目录。</p>` : ''}
    <section class="overview-hero">
      <div class="hero-copy">
        ${tagHtml(states[data.status], healthy ? '' : 'warn', true)}
        <h2>${escape(data.name)}</h2>
        <p class="hero-sub">为家人保存文件和相册的主机</p>
        <div class="hero-metrics">
          <div class="metric"><strong>${escape(address ?? '—')}</strong><span>局域网地址</span></div>
          <div class="metric"><strong>${online.length}<small> 台</small></strong><span>在线设备</span></div>
          <div class="metric"><strong>${disk ? escape(humanSize(disk.free)) : '—'}</strong><span>可用空间</span></div>
        </div>
      </div>
      <aside class="connect-card refract sheen" aria-label="连接新设备">
        <span class="connect-icon">${icon('phone')}</span>
        <h3>连接新设备</h3>
        <p>在同一 Wi-Fi 下将手机连接到家庭云盘。</p>
        <button class="btn connect-btn" type="button" data-action="pair-info"><span>查看配对信息</span>${icon('arrow')}</button>
      </aside>
    </section>
    <div class="metric-grid">
      <section class="surface-card storage-card">
        <div class="card-head"><h2>主机存储</h2><button class="btn mini-btn" type="button" data-page-link="spaces">管理文件夹</button></div>
        ${disk ? `<div class="big-number">${escape(humanSize(used))}<span>/ ${escape(humanSize(disk.total))}</span></div><progress class="progress" max="${disk.total}" value="${used}" aria-label="磁盘用量"></progress><div class="summary-foot"><span>${escape(data.root)}</span><span>可用 ${escape(humanSize(disk.free))}</span></div>` : '<p class="muted">磁盘空间不可用</p>'}
      </section>
      <section class="surface-card device-card">
        <div class="card-head"><h2>连接的设备</h2><button class="btn mini-btn" type="button" data-page-link="devices">管理设备</button></div>
        <div class="big-number">${online.length} <small>台设备在线</small></div>
        <div class="device-foot">${icon('phone')}<span>${escape(device)}</span></div>
      </section>
    </div>
    <section class="surface-card recent-card" aria-label="最近活动">
      <div class="card-head recent-head"><h2>最近活动</h2><button class="btn mini-btn" type="button" data-page-link="activity">查看记录</button></div>
      ${activity ? `<ul class="activity">${activity}</ul>` : '<p class="empty">暂无设备连接记录。</p>'}
    </section>
  </div>`;
}

function pageContent(data) {
  if (activePage === 'overview') return overview(data);
  if (activePage === 'files') return filePanel();
  if (activePage === 'devices') return `<div class="page">${pageHead('设备', '审批连接请求并管理已信任的手机。', `<button class="btn primary" type="button" data-action="pair-info">${icon('phone')}查看配对码</button>`)}${pairingPanel()}${networkCard(data)}</div>`;
  if (activePage === 'spaces') return `<div class="page">${pageHead('共享文件夹', '家人可访问你选中的电脑目录。原文件保留在原位置。', editingSpaces ? '' : `<button class="btn primary" type="button" data-action="open-space">${icon('plus')}添加文件夹</button>`)}${spacesPanel()}</div>`;
  if (activePage === 'backups') return `<div class="page">${pageHead('相册备份', '查看各设备的备份进度。')}${backupPanel()}</div>`;
  if (activePage === 'transfers') return `<div class="page">${pageHead('传输', '管理手机发起的文件上传。')}${transferPanel()}</div>`;
  if (activePage === 'members') return `<div class="page">${pageHead('家庭成员', '管理家人的账号与共享文件夹权限。')}${membersPanel()}</div>`;
  if (activePage === 'services') return servicesPanel(services, data);
  if (activePage === 'activity') {
    const actionLabel = action => ({
      'dav.auth': 'WebDAV 认证', 'dav.propfind': 'WebDAV 浏览', 'dav.get': 'WebDAV 读取',
      'dav.put': 'WebDAV 写入', 'dav.delete': 'WebDAV 删除', 'dav.mkcol': 'WebDAV 新建目录',
      'dav.move': 'WebDAV 移动', 'dav.copy': 'WebDAV 复制'
    }[action] || action);
    const audit = auditLogs.map(item => `<div class="row">${tile('shield')}<div class="row-main"><strong>${escape(item.username || '未知用户')} · ${escape(actionLabel(item.action))}</strong><small>${escape(item.target || '')}${item.ip ? ' · ' + escape(item.ip) : ''} · ${item.result === 'ok' ? '成功' : '拒绝'}</small></div><time class="row-time" datetime="${new Date(item.ts).toISOString()}">${escape(new Date(item.ts).toLocaleString('zh-CN'))}</time></div>`).join('');
    return `<div class="page">${pageHead('活动记录', '设备连接、协议访问与审计记录')}
      <section class="panel list-panel"><div class="card-head"><h2>设备连接</h2></div>${recent.map(item => `<div class="row">${tile('phone')}<div class="row-main"><strong>${escape(item.title)}</strong><small>${escape(item.detail)}</small></div><time class="row-time" datetime="${new Date(item.time).toISOString()}">${escape(new Date(item.time).toLocaleString('zh-CN'))}</time></div>`).join('') || '<p class="empty">暂无设备连接记录。</p>'}</section>
      <section class="panel list-panel"><div class="card-head"><h2>协议访问审计</h2><div class="toolbar"><small>保留最近 50 条 · 90 天</small>${btnHtml('导出 CSV', 'export-audit', 'quiet', 'download')}</div></div>${audit || '<p class="empty">暂无协议访问记录。</p>'}</section>
    </div>`;
  }
  return `<div class="page">${pageHead('设置', '主机服务与局域网连接配置', `<button class="btn" type="button" data-page-link="activity">${icon('shield')}活动记录</button>`)}
    <div class="settings-grid">
      <section class="panel list-panel"><div class="card-head"><h2>主机设置</h2></div>
        <div class="row">${tile('folder')}<div class="row-main"><strong>数据目录</strong><small>${escape(data.root)}</small></div></div>
        <div class="row">${tile('lock')}<div class="row-main"><strong>管理员</strong><small>${escape(data.username)} · 开机自启 ${data.autostart ? '已开启' : '已关闭'}</small></div>${tagHtml(data.autostart ? '已开启' : '已关闭', 'neutral')}</div>
        <div class="row">${tile('folder')}<div class="row-main"><strong>共享文件夹</strong><small>${data.shared ? escape(data.shared) : '尚未选择共享文件夹'}</small></div></div>
      </section>
      <section class="panel list-panel"><div class="card-head"><h2>网络与端口</h2></div>
        <div class="row">${tile('server')}<div class="row-main"><strong>服务端口</strong><small>${data.port ?? '—'} · WebDAV 预留端口 ${data.reservedPort ?? '—'}</small></div></div>
        ${data.addresses.map(adapter => `<div class="row">${tile('globe')}<div class="row-main"><strong>${escape(adapter.name)}</strong><small>${escape(adapter.ip)}${adapter.listening ? '' : ' · 未监听'}</small></div>${tagHtml(adapter.listening ? '监听中' : '未监听', adapter.listening ? '' : 'neutral', true)}</div>`).join('')}
      </section>
      <section class="panel list-panel"><div class="card-head"><h2>回收站</h2></div>
        <div class="row">${tile('trash')}<div class="row-main"><strong>自动清理保留时间</strong><small>删除的文件超过保留时间后自动清理，可随时在手机端清空回收站。</small></div>
          <select aria-label="回收站保留时间" data-trash-retention>
            ${[[0,'永久保留'],[7,'7 天'],[30,'30 天'],[90,'90 天']].map(([value,label]) => `<option value="${value}"${Number(trashSettings.retentionDays) === value ? ' selected' : ''}>${label}</option>`).join('')}
          </select>
        </div>
      </section>
      <section class="panel list-panel"><div class="card-head"><h2>关于 UniSpace</h2>${tagHtml(`v${escape(data.version || '0.1.0')}`, 'neutral')}</div>
        <div class="row">${tile('shield')}<div class="row-main"><strong>本地数据与隐私</strong><small>文件、索引与备份记录仅保存在这台电脑，不经过云端，局域网内不限速访问。</small></div></div>
        <div class="row">${tile('home')}<div class="row-main"><strong>Windows 主机端</strong><small>UniSpace 独角云空间 v${escape(data.version || '0.1.0')} · 供手机与家庭设备访问</small></div></div>
      </section>
    </div>
    <div class="section-space">${networkCard(data)}</div>
  </div>`;
}

function wizard(data) {
  const directory = (name,label,value) => `<label class="field" for="${name}">${label}</label><div class="pathbox"><input id="${name}" name="${name}" value="${escape(value)}" ${name === 'root' ? 'required' : ''}><button type="button" class="btn" data-action="browse" data-field="${name}">浏览</button></div>`;
  const content = [
    () => `<p class="muted">备份和个人空间将存放在这个位置。</p>${directory('root','数据目录',draft.root)}<p class="muted" id="disk-space"></p>`,
    () => `<p class="muted">管理员可管理家庭成员和共享文件夹。</p><label class="field">用户名<input name="username" autocomplete="username" maxlength="32" required value="${escape(draft.username)}"></label><label class="field">密码<input name="password" type="password" autocomplete="new-password" minlength="8" required></label><label class="field">确认密码<input name="confirm" type="password" autocomplete="new-password" minlength="8" required></label>`,
    () => `<p class="muted">可跳过这一步。原文件仍留在电脑上的原位置。</p>${directory('shared','共享目录（选填）',draft.shared)}`,
    () => `<p class="muted">建议在备份期间保持电脑唤醒。完成设置后可在设备页配对手机。</p><div class="qr-panel">${networkCard(data)}</div><label class="check"><input name="autostart" type="checkbox" ${draft.autostart ? 'checked' : ''}>电脑开机时启动 UniSpace</label>`,
  ];
  return `<article class="wizard"><header class="page-head"><div><h1 tabindex="-1">设置这台电脑</h1><p>配置家庭云盘的存储与访问。</p></div></header><ol class="steps" aria-label="配置步骤">${steps.map((step,index)=>`<li class="tag ${index===draft.step ? '' : 'neutral'}" ${index===draft.step ? 'aria-current="step"' : ''}>${index + 1} ${escape(step)}</li>`).join('')}</ol><section class="panel form-panel"><h2 tabindex="-1">${steps[draft.step]}</h2><form id="setup">${content[draft.step]()}<p class="form-error" role="alert" hidden></p><div class="actions">${draft.step ? '<button type="button" class="btn" data-action="back">上一步</button>' : ''}<button class="btn primary" type="submit">${draft.step===3 ? '完成设置' : '下一步'}</button></div></form></section></article>`;
}

function render(focus = false) {
  if (!current || pairDialog.open || requestDialog.open) return;
  const focused = document.activeElement?.dataset;
  const statusNode = document.querySelector('#window-status');
  if (statusNode) statusNode.innerHTML = current.configured ? tagHtml(states[current.status] || current.status, current.status === 'running' && !current.problem ? '' : 'warn', true) : '';
  if (!current.configured && current.problem && current.status === 'error' && !current.defaultRoot) {
    navigation.hidden = true;
    app.innerHTML = `<div class="page"><p class="notice warn" role="alert">${escape(current.problem)}</p></div>`;
    lastPageHtml = undefined;
  } else if (activePage !== 'files' || !app.querySelector('#file-entries')) {
    const html = current.configured ? pageContent(current) : wizard(current);
    if (lastPageHtml !== html || focus) app.innerHTML = html;
    lastPageHtml = html;
    navigation.hidden = !current.configured;
    navigation.querySelectorAll('[data-page]').forEach(button => {
      if (button.dataset.page === activePage) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    if (activePage === 'files' && current.configured) refreshFilePanel();
  }
  if (focus) app.querySelector('h2[tabindex]')?.focus();
  else if (focused?.page) navigation.querySelector('[data-page="' + CSS.escape(focused.page) + '"]')?.focus({preventScroll:true});
  else if (focused) Array.from(app.querySelectorAll('[data-action]')).find(node => node.dataset.action === focused.action && node.dataset.id === focused.id)?.focus({preventScroll:true});
  if (!current.configured && draft.step === 0) inspect();
}

async function refreshPendingRequests() {
  if (!current?.configured || pairingRefreshRunning || requestDecisionRunning) return;
  pairingRefreshRunning = true;
  const decisionVersion = requestDecisionVersion;
  try {
    const next = await invoke('pending_pairing_requests');
    pairingRefreshFailed = false;
    if (decisionVersion !== requestDecisionVersion) return;
    pendingRequests = next;
    syncRequestDialog();
  } catch {
    if (!pairingRefreshFailed) window.unispaceUiLog?.('ERROR', 'pending_pairing_requests_unavailable');
    pairingRefreshFailed = true;
  } finally {
    pairingRefreshRunning = false;
  }
}

async function inspect() {
  const input = app.querySelector('#root');
  const status = app.querySelector('#disk-space');
  if (!input || !status) return;
  const path = input.value.trim();
  const live = () => input.isConnected && input.value.trim() === path;
  try {
    const disk = await invoke('inspect_directory',{path});
    if (!live()) return;
    const lowSpace = disk && disk.free < 10e9;
    status.textContent = disk ? `可用 ${humanSize(disk.free)}${lowSpace ? '。建议保留至少 10 GB。' : ''}` : '暂时无法读取磁盘可用空间。';
    status.className = lowSpace ? 'notice warn' : 'muted';
  } catch (error) {
    if (!live()) return;
    status.textContent = String(error);
    status.className = 'muted';
  }
}

async function refresh() {
  if (requestRunning || loading || editingSpaces || confirmingSpace || editingMember) return;
  requestRunning = true;
  try {
    const next = await invoke('snapshot');
    const old = current;
    current = next;
    if (next.configured) {
      const decisionVersion = requestDecisionVersion;
      try {
        const nextPairing = await invoke('pairing_state');
        if (decisionVersion === requestDecisionVersion && !requestDecisionRunning) pairing = nextPairing;
      } catch { /* Keep the last known device list. Request prompts are polled independently. */ }
      refreshPendingRequests();
    } else pairing = null;
    if (next.configured) {
      try { spaces = await invoke('list_spaces'); } catch (error) { showFeedback(String(error)); }
    } else spaces = [];
    if (next.configured) {
      try {
        members = await invoke('list_members');
        permissionMounts = await invoke('list_permission_mounts');
        mountPerms = await invoke('list_mount_perms');
        services = await invoke('protocol_state');
        auditLogs = await invoke('list_audit_logs',{limit:50});
        trashSettings = await invoke('trash_settings');
      } catch (error) { showFeedback(String(error)); }
    }
    recent = (pairing?.devices ?? []).filter(item => item.lastSeen || item.connectedAt)
      .map(item => ({title:item.name, detail:item.online ? '已连接' : '最近连接', time:item.connectedAt || item.lastSeen}))
      .sort((a,b) => b.time - a.time);
    if (next.configured) {
      try {
        ({items:uploads} = await invoke('list_transfer_tasks'));
        transferError = '';
      } catch (error) {
        transferError = String(error);
      }
    }
    if (next.configured) {
      try {
        ({items:backups} = await invoke('list_backup_tasks'));
        backupError = '';
      } catch (error) { backupError = String(error); }
    }
    if (!old) { draft.root = next.defaultRoot; draft.autostart = next.autostart; }
    if (!old || next.configured || (draft.step === 3 && document.activeElement?.tagName !== 'INPUT')) render();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    navigation.hidden = !current?.configured;
    lastPageHtml = undefined;
    app.innerHTML = `<div class="page"><header class="page-head"><div><h1 tabindex="-1">主机状态不可用</h1><p>UniSpace 会每 2 秒自动重试，也可以手动立即重试。</p></div><div class="page-actions"><button type="button" class="btn" data-action="retry">${icon('server')}立即重试</button></div></header><div class="notice warn" role="alert"><strong>无法获取主机状态</strong><p>${escape(detail)}</p></div></div>`;
  } finally { requestRunning = false; }
}

function errorAt(form,message) {
  let node = form.querySelector('.form-error');
  if (!node) {
    node = document.createElement('p');
    node.className = 'form-error';
    node.setAttribute('role', 'alert');
    form.querySelector('.actions')?.before(node);
  }
  node.hidden = false;
  node.textContent = message;
}

function setFormBusy(form, busy) {
  form.setAttribute('aria-busy', String(busy));
  form.querySelectorAll('input, button').forEach(control => { control.disabled = busy; });
  const submit = form.querySelector('[type="submit"]');
  if (busy) {
    submit.dataset.label = submit.textContent;
    submit.textContent = '正在保存…';
    const error = form.querySelector('.form-error');
    if (error) error.hidden = true;
  } else if (submit.dataset.label) submit.textContent = submit.dataset.label;
}

app.addEventListener('change',async event => {
  if (event.target.name === 'root') { draft.root = event.target.value; inspect(); }
  if (event.target.name === 'shared') draft.shared = event.target.value;
  if (event.target.name === 'autostart') draft.autostart = event.target.checked;
  if (event.target.dataset.perm !== undefined) {
    const {mount, user} = event.target.dataset;
    try {
      await invoke('save_mount_perm',{mountId:mount,userId:user,perm:event.target.value});
      mountPerms = await invoke('list_mount_perms');
      showFeedback('已保存目录权限');
    } catch (error) { showFeedback(String(error)); await refresh(); }
  }
  if (event.target.dataset.trashRetention !== undefined) {
    const days = Number(event.target.value);
    try {
      await invoke('set_trash_retention',{days});
      trashSettings = {retentionDays: days};
      showFeedback(days === 0 ? '回收站已设为永久保留' : `回收站保留时间已设为 ${days} 天`);
    } catch (error) { showFeedback(String(error)); await refresh(); }
  }
});
navigation.addEventListener('click', event => {
  const button = event.target.closest('[data-page]');
  if (!button || activePage === button.dataset.page) return;
  leaveFilePanel();
  activePage = button.dataset.page;
  render();
});
app.addEventListener('click',async event => {
  const pageLink = event.target.closest('[data-page-link]');
  if (pageLink) {
    event.preventDefault();
    leaveFilePanel();
    activePage = pageLink.dataset.pageLink;
    render();
    navigation.querySelector('[data-page="' + CSS.escape(activePage) + '"]')?.focus({preventScroll:true});
    return;
  }
  const button = event.target.closest('[data-action]');
  if (!button || loading) return;
  try {
    switch (button.dataset.action) {
      case 'pair-info': openPairInfo(button); break;
      case 'approve':
      case 'deny':
        await submitPairingDecision(button);
        break;
      case 'toggle-dav':
        services = await invoke('toggle_dav',{enabled:!services?.davEnabled});
        await refresh();
        showFeedback(services?.davEnabled ? 'WebDAV 已开启' : 'WebDAV 已关闭');
        break;
      case 'toggle-smb':
        services = await invoke('toggle_smb',{enabled:!services?.smbEnabled});
        await refresh();
        showFeedback(services?.smbEnabled ? '系统 SMB 共享已开启' : '系统 SMB 共享已关闭');
        break;
      case 'toggle-https':
        services = await invoke('toggle_https',{enabled:!services?.httpsEnabled});
        await refresh();
        showFeedback(services?.httpsEnabled ? 'HTTPS 已开启，请让手机核对证书指纹' : 'HTTPS 已关闭');
        break;
      case 'export-audit': {
        const result = await invoke('export_audit_logs');
        showFeedback(`已导出 ${result.count} 条审计日志到 ${result.path}`);
        break;
      }
      case 'copy-service':
        await invoke('copy_text',{text:button.dataset.value || ''});
        showFeedback('已复制服务地址');
        break;
      case 'disconnect':
        await invoke('disconnect_device',{id:button.dataset.id});
        await refresh();
        showFeedback('已断开连接，设备信任仍保留');
        break;
      case 'revoke':
        if (await askConfirm({title:'撤销设备信任', body:'撤销信任后，这部手机需要重新配对才能访问家庭云盘，电脑上的文件不会删除。', confirmLabel:'撤销信任', danger:true})) {
          await invoke('revoke_device',{id:button.dataset.id}); await refresh(); showFeedback('已撤销设备信任');
        }
        break;
      case 'transfer-pause':
      case 'transfer-resume': {
        if (transferBusy) break;
        transferBusy = true;
        try {
          const action = button.dataset.action === 'transfer-pause' ? 'pause' : 'resume';
          await invoke('control_transfer_task',{id:button.dataset.id,action});
          showFeedback(action === 'pause' ? '已暂停上传' : '可在手机上点按继续');
        } finally { transferBusy = false; }
        await refresh();
        break;
      }
      case 'open-member': editingMember = true; render(); app.querySelector('#member-form input')?.focus(); break;
      case 'cancel-member': editingMember = false; render(); break;
      case 'member-code': {
        const result = await invoke('member_pairing_code',{userId:button.dataset.id});
        memberCode = {id:button.dataset.id, code:result.code};
        render();
        break;
      }
      case 'member-toggle':
        try {
          await invoke('update_member',{id:button.dataset.id,status:button.dataset.status});
          await refresh();
          showFeedback(button.dataset.status === 'locked' ? '已停用该成员，所有已配对设备将失效' : '已重新启用该成员');
        } catch (error) { showFeedback(String(error)); }
        break;
      case 'member-remove':
        if (await askConfirm({title:'移除家庭成员', body:'移除后，该成员的账号与已配对设备将被删除，个人空间里的文件仍保留在电脑上。', confirmLabel:'移除成员', danger:true})) {
          try {
            await invoke('remove_member',{id:button.dataset.id});
            await refresh();
            if (memberCode?.id === button.dataset.id) memberCode = null;
            showFeedback('已移除成员');
          } catch (error) { showFeedback(String(error)); }
        }
        break;
      case 'open-space': editingSpaces = true; render(); app.querySelector('#space-form input')?.focus(); break;
      case 'cancel-space': editingSpaces = false; render(); break;
      case 'browse-space': {
        const directory = await tauri.dialog.open({directory:true,multiple:false,title:'选择共享目录'});
        if (typeof directory === 'string' && editingSpaces) app.querySelector('#space-form [name="path"]').value = directory;
        break;
      }
      case 'remove-space': confirmingSpace = button.dataset.id; render(); break;
      case 'cancel-remove-space': confirmingSpace = null; render(); break;
      case 'confirm-remove-space':
        await invoke('remove_space',{id:button.dataset.id});
        spaces = spaces.filter(item=>item.id!==button.dataset.id);
        confirmingSpace = null; render(); showFeedback('已移除共享，原文件仍在电脑上'); break;
      case 'copy': await invoke('copy_address'); showFeedback('已复制局域网地址'); break;
      case 'retry': await refresh(); break;
      case 'toggle': await invoke('toggle_service'); await refresh(); break;
      case 'back': draft.step--; render(true); break;
      case 'browse': {
        const field = button.dataset.field;
        const path = await tauri.dialog.open({directory:true,multiple:false,title:field === 'root' ? '选择数据目录' : '选择共享文件夹'});
        if (!path) return;
        draft[field] = path;
        app.querySelector(`#${field}`).value = path;
        if (field === 'root') inspect();
        break;
      }
    }
  } catch (error) { showFeedback(String(error)); }
});
app.addEventListener('submit',async event => {
  event.preventDefault();
  const form = event.target;
  if (loading) return;
  if (form.id === 'member-form') {
    const values = new FormData(form);
    loading = true;
    setFormBusy(form, true);
    try {
      await invoke('create_member',{username:String(values.get('username')).trim(),name:String(values.get('name')).trim(),password:String(values.get('password'))});
      editingMember = false;
      loading = false;
      await refresh();
      showFeedback('已添加家庭成员');
    } catch (error) {
      errorAt(form,String(error));
    } finally { loading = false; setFormBusy(form, false); }
    return;
  }
  if (form.id === 'space-form') {
    const values = new FormData(form);
    loading = true;
    setFormBusy(form, true);
    try {
      await invoke('add_space',{name:String(values.get('name')).trim(),path:String(values.get('path')).trim(),readOnly:values.has('readOnly')});
      spaces = await invoke('list_spaces');
      editingSpaces = false; render(); showFeedback('已添加共享目录');
    } catch (error) { showFeedback(String(error)); }
    finally { loading = false; setFormBusy(form, false); }
    return;
  }
  if (form.id !== 'setup') return;
  const data = new FormData(form);
  if (draft.step === 0) {
    const path = String(data.get('root')).trim();
    loading = true;
    try {
      await invoke('inspect_directory', {path});
      if (form.elements.root.value.trim() !== path) return;
      draft.root = path;
    } catch (error) {
      return errorAt(form, String(error));
    } finally { loading = false; }
  }
  if (draft.step === 1) {
    const password = String(data.get('password'));
    if (password !== data.get('confirm')) return errorAt(form,'两次输入的密码不一致。');
    draft.username = String(data.get('username')).trim();
    if (!draft.username || /\s/.test(draft.username)) return errorAt(form,'用户名不能为空，也不能包含空格。');
    draft.password = password;
  }
  if (draft.step === 2) draft.shared = String(data.get('shared')).trim();
  if (draft.step < 3) { draft.step++; render(true); return; }
  draft.autostart = data.has('autostart');
  loading = true;
  const submit = form.querySelector('[type=submit]');
  submit.disabled = true;
  submit.textContent = '正在保存…';
  try {
    const note = await invoke('finish_setup',{input:{root:draft.root,shared:draft.shared || null,username:draft.username,password:draft.password,autostart:draft.autostart}});
    draft.password = '';
    loading = false;
    await refresh();
    showFeedback(note || '主机配置已完成');
  } catch (error) {
    errorAt(form,String(error));
  } finally { loading = false; submit.disabled = false; submit.textContent = '完成设置'; }
});
if (tauri) { refresh(); setInterval(refresh,2000); setInterval(refreshPendingRequests,1000); }
else app.textContent = '请打开 Windows 版 UniSpace。';
