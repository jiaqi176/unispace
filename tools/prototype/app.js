const drawings = {
  cloud: '<path d="M7 19a4 4 0 1 1 .7-7.9A5.7 5.7 0 0 1 19 12a3.5 3.5 0 1 1 0 7H7Z"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  download: '<path d="M12 4v12m-5-5 5 5 5-5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  transfer: '<path d="M12 4v11m-4-4 4 4 4-4M5 20h14"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  film: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3z"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  play: '<path d="m9 5 11 7-11 7z"/>',
  home: '<path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="M9.5 21v-6h5v6"/>',
  house: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M8 15c2.7 1.2 5.3 1.2 8 0m-6 3h4"/>',
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1.4"/><rect x="14" y="3" width="7" height="7" rx="1.4"/><rect x="3" y="14" width="7" height="7" rx="1.4"/><rect x="14" y="14" width="7" height="7" rx="1.4"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  monitor: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/>',
  users: '<circle cx="9" cy="7" r="3"/><path d="M3 20v-3a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v3M16 4a3 3 0 0 1 0 6m2 3a4 4 0 0 1 3 4v3"/>',
  server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01m4-9h6m-6 9h6"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5S9.6 5.9 12 3.5Z"/>',
  swap: '<path d="M7 20V4M3 8l4-4 4 4m6-4v16m-4-4 4 4 4-4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1-1.9 1.9-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5v.1h-2.7v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1-1.9-1.9.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1h-.1v-2.7h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1 1.9-1.9.1.1a1.6 1.6 0 0 0 1.8.3 1.6 1.6 0 0 0 1-1.5v-.1H15v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1 1.9 1.9-.1.1a1.6 1.6 0 0 0-.3 1.8 1.6 1.6 0 0 0 1.5 1h.1V14h-.1a1.6 1.6 0 0 0-1.5 1Z" transform="translate(-1.4 -.6)"/>',
  photo: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="9" r="1.4"/><path d="m21 16-5-5-8 9"/>',
  phone: '<rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M10 18.5h4"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>', back: '<path d="m15 6-6 6 6 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>', minus: '<path d="M5 12h14"/>',
  square: '<rect x="6" y="6" width="12" height="12" rx="1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  dots: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  wifi: '<path d="M3 9a14 14 0 0 1 18 0m-15 4a9 9 0 0 1 12 0m-9 4a4 4 0 0 1 6 0m-3 3h.01"/>',
  battery: '<rect x="2" y="7" width="18" height="10" rx="2"/><path d="M22 10v4m-17-4h10v4H5z"/>',
  doc: '<path d="M6 3h8l5 5v13H6zM14 3v6h5M9 13h7m-7 4h7"/>',
  trash: '<path d="M3 6h18M8 6V3h8v3m3 0-1 15H6L5 6m5 4v7m4-7v7"/>',
  link: '<path d="m10 14 4-4m-6-1 3-3a4 4 0 0 1 6 6l-2 2m1 1-3 3a4 4 0 0 1-6-6l2-2"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19m0-14-1.4 1.4M6.4 17.6 5 19"/>',
  moon: '<path d="M19.5 15.5A8.5 8.5 0 0 1 8.5 4.5a8.5 8.5 0 1 0 11 11Z"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
  shield: '<path d="M12 3c3 2 5 3 8 3v6c0 4.5-3.2 7.5-8 9-4.8-1.5-8-4.5-8-9V6c3 0 5-1 8-3Z"/><path d="m9 12 2 2 4-4"/>',
};

const icon = name => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${drawings[name] || drawings.doc}</svg>`;
const escapeHtml = text => String(text).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const btn = (label, action, style = '', glyph = '') => `<button type="button" class="btn ${style}" data-act="${action}">${glyph ? icon(glyph) : ''}${label}</button>`;
const iconBtn = (label, action, glyph) => `<button type="button" class="icon-btn quiet" data-act="${action}" aria-label="${label}" title="${label}">${icon(glyph)}</button>`;
const link = (label, action) => `<button type="button" class="text-button" data-act="${action}">${label}</button>`;
const tag = (label, style = '', dot = false) => `<span class="tag ${style}">${dot ? '<i class="dot"></i>' : ''}${label}</span>`;
const tile = glyph => `<span class="tile-icon">${icon(glyph)}</span>`;
const progress = (value, label) => `<progress class="progress" max="100" value="${value}" aria-label="${label}"></progress>`;
const row = (glyph, title, detail, end = '', action = '') => `<div class="row">${tile(glyph)}${action ? `<button type="button" class="row-main" data-act="${action}">` : '<div class="row-main">'}<strong>${title}</strong><small>${detail}</small>${action ? '</button>' : '</div>'}${end}</div>`;
const field = (label, input) => `<label class="field">${label}${input}</label>`;
const checked = value => value ? 'checked' : '';
const select = (name, options, value) => `<select name="${name}">${options.map(option => `<option${option === value ? ' selected' : ''}>${escapeHtml(option)}</option>`).join('')}</select>`;
const check = (name, label, value) => `<label class="check"><input type="checkbox" name="${name}" ${checked(value)}>${label}</label>`;
const form = (action, content, submit, style = 'primary', cancel = '返回') => `<form data-form="${action}">${content}<p class="form-error" role="status" hidden></p><div class="dialog-actions">${btn(cancel, 'close', 'quiet')}<button class="btn ${style}" type="submit">${submit}</button></div></form>`;
const title = (heading, sub = '', action = '') => `<header class="page-head"><div><h1 tabindex="-1">${heading}</h1>${sub ? `<p>${sub}</p>` : ''}</div>${action ? `<div class="page-actions">${action}</div>` : ''}</header>`;
const phoneTitle = (heading, sub = '', action = '') => `<header class="phone-head"><div><h1 tabindex="-1">${heading}</h1>${sub ? `<p>${sub}</p>` : ''}</div>${action}</header>`;
const panel = contents => `<section class="panel list-panel">${contents}</section>`;
const notice = (contents, warning = false) => `<div class="notice${warning ? ' warn' : ''}">${contents}</div>`;
const host = '书房电脑';

const initialFiles = [
  ["album", "相册", "folder", "", "15", "09:41", "我的空间"],
  ["records", "家庭资料", "folder", "", "14", "16:20", "我的空间"],
  ["trips", "旅行与周末", "folder", "", "12", "19:10", "我的空间"],
  ["doc", "家庭账本.pdf", "doc", "2.4 MB", "14", "15:35", "我的空间"],
  ["photo", "IMG_2048.jpg", "photo", "4.8 MB", "15", "09:14", "我的空间"],
  ["film", "周末散步.mp4", "video", "186 MB", "15", "08:56", "我的空间"],
  ["bill", "水电与物业", "folder", "", "14", "17:40", "共享空间"],
  ["plan", "家庭旅行清单.pdf", "doc", "820 KB", "08", "10:08", "共享空间"],
  ["a1", "湖畔.jpg", "photo", "3.1 MB", "15", "09:08", "album"],
  ["a2", "山径.jpg", "photo", "5.2 MB", "14", "11:22", "album"],
  ["a3", "清晨.jpg", "photo", "4.1 MB", "08", "08:13", "album"],
  ["a4", "冬日图集", "folder", "", "14", "11:22", "album"],
  ["a5", "冬日湖畔.jpg", "photo", "6.4 MB", "14", "10:22", "a4"],
  ["r1", "保修与维护清单.pdf", "doc", "480 KB", "10", "14:30", "records"],
  ["t1", "周末行程.pdf", "doc", "680 KB", "12", "18:20", "trips"],
  ["b1", "十二月水电账单.pdf", "doc", "960 KB", "14", "17:40", "bill"],
  ["m1", "家庭合照.jpg", "photo", "5.8 MB", "13", "09:41", "mount:laptop"],
  ["m2", "家庭纪念日.mp4", "video", "340 MB", "08", "09:41", "mount:video"],
].map(([id, name, type, size, day, time, space]) => ({id, name, type, size, space, modified: Date.parse('2026-12-' + day + 'T' + time + ':00+08:00')}));

const makeState = () => ({
  desktop: 'overview', phone: 'files', pair: 'connected', until: 0,
  network: true, service: true, dismissed: true, space: '我的空间', folder: '', query: '', grid: false,
  sort: 'modified', selected: new Set(), selecting: false,
  files: structuredClone(initialFiles), deleted: [], undo: null, backup: 'idle', saved: 1284,
  backupConfigured: false, backupSource: '全部照片', backupTarget: '相册 / Pixel 8', wifiOnly: true, chargeOnly: false, charging: true, newOnly: true, videos: true,
  taskMode: 'active', tasks: [
    {id: 'trip', name: '周末散步.mp4', progress: 62, status: 'running', direction: 'upload'},
    {id: 'scan', name: '扫描件.pdf', progress: 27, status: 'failed', direction: 'download'},
    {id: 'lake', name: '湖畔.jpg', progress: 100, status: 'done', direction: 'upload'},
  ],
  mounts: [{id: 'laptop', name: '家庭相册', path: 'D:\\家庭相册', readOnly: true}, {id: 'video', name: '家庭影音', path: 'E:\\家庭影音', readOnly: false}],
  members: [{name: '林晓', account: 'linxiao', role: '管理员'}, {name: '小满', account: 'xiaoman', role: '家庭成员'}],
  permission: {}, dav: true, smb: true, retention: '30 天', theme: '跟随系统',
  wizard: 1, root: '文档\\Unispace', admin: '', startOnBoot: true, setupShared: '', share: null,
});

const stage = document.querySelector('#stage');
const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const toast = document.querySelector('#toast');
let state = makeState();
let view = window.matchMedia('(max-width: 680px)').matches ? 'phone' : 'desktop';
let toastTimer;
let openedFrom;
let modalId = '';
let uid = 0;

// 圆角窗口边缘的轻微位移场：中心稳定，边缘 12% 才产生折射。
function setLensMap() {
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 120;
  const context = canvas.getContext('2d');
  if (!context) return;
  const pixels = context.createImageData(canvas.width, canvas.height);
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const nx = x / (canvas.width - 1) * 2 - 1;
      const ny = y / (canvas.height - 1) * 2 - 1;
      const dx = Math.sign(nx) * Math.pow(Math.abs(nx), 7);
      const dy = Math.sign(ny) * Math.pow(Math.abs(ny), 7);
      const offset = (y * canvas.width + x) * 4;
      pixels.data[offset] = 128 - dx * 104;
      pixels.data[offset + 1] = 128 - dy * 92;
      pixels.data[offset + 2] = 128;
      pixels.data[offset + 3] = 255;
    }
  }
  context.putImageData(pixels, 0, 0);
  document.querySelector('#lens-map')?.setAttribute('href', canvas.toDataURL());
}

// 指针经过时只移动一层很淡的环境反光，不改变控件本身的对比度。
function bindAmbientSheen() {
  const fine = window.matchMedia('(pointer: fine)').matches;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (!fine || reduce.matches) return;
  let frame = 0;
  let lastX = 0;
  let lastY = 0;
  document.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse') return;
    lastX = event.clientX;
    lastY = event.clientY;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      document.querySelectorAll('.sheen').forEach(element => {
        const rect = element.getBoundingClientRect();
        if (lastX < rect.left || lastX > rect.right || lastY < rect.top || lastY > rect.bottom) return;
        const x = ((lastX - rect.left) / rect.width) * 100;
        const y = ((lastY - rect.top) / rect.height) * 100;
        element.style.setProperty('--gx', x.toFixed(1) + '%');
        element.style.setProperty('--gy', y.toFixed(1) + '%');
      });
    });
  }, {passive: true});
}

function pairingCard() {
  return `<aside class="pair-card" aria-label="手机配对"><h3>连接新设备</h3><p>让手机与电脑连上同一个 Wi-Fi。</p><div class="pair-row"><img class="qr" src="pair-qr.svg" width="67" height="67" alt="示例配对二维码"><div><div class="pair-code">482 619</div><div class="address">192.168.1.24:8787</div></div></div>${btn('复制连接地址', 'copy:host', '', 'copy')}</aside>`;
}

function desktopOverview() {
  const online = state.pair === 'connected' && state.service && state.network;
  const healthy = state.service && state.network;
  const health = !state.service ? '服务已暂停' : !state.network ? '手机与主机不在同一 Wi-Fi' : '服务运行中';
  const deviceLine = state.pair === 'pending' ? 'Pixel 8 正在等待授权' : online ? 'Pixel 8 · Android' : state.pair === 'revoked' ? '信任已撤销，需要重新配对' : '当前没有在线设备';
  const activity = [
    ['phone', 'Pixel 8', online ? '最近连接' : '当前离线', '12/15 17:30'],
  ];
  return `<div class="page overview-page">
    ${title('概览', '', btn(state.service ? '暂停服务' : '恢复服务', 'service', '', 'server'))}
    <section class="overview-hero">
      <div class="hero-copy">
        ${tag(health, healthy ? '' : 'warn', true)}
        <h2>${host}</h2>
        <p class="hero-sub">为家人保存文件和相册的主机</p>
        <div class="hero-metrics">
          <div class="metric"><strong>192.168.1.24</strong><span>局域网地址</span></div>
          <div class="metric"><strong>${online ? '12.4' : '0'} <small>MB/s</small></strong><span>上传速率</span></div>
          <div class="metric"><strong>${online ? '3.1' : '0'} <small>MB/s</small></strong><span>下载速率</span></div>
        </div>
      </div>
      <aside class="connect-card refract sheen" aria-label="连接新设备">
        <span class="connect-icon">${icon('phone')}</span>
        <h3>连接新设备</h3>
        <p>在同一 Wi-Fi 下将手机连接到家庭云盘。</p>
        <button type="button" class="btn connect-btn" data-act="pairInfo"><span>查看配对信息</span>${icon('arrow')}</button>
      </aside>
    </section>
    <div class="metric-grid">
      <section class="surface-card storage-card">
        <div class="card-head"><h2>主机存储</h2>${btn('管理文件夹', 'desk:mounts', 'mini-btn')}</div>
        <div class="big-number">620 <small>GB</small><span>/ 1 TB</span></div>
        ${progress(62, '主机存储已使用 62%')}
        <div class="summary-foot"><span>${escapeHtml(state.root)}</span><span>可用 380 GB</span></div>
      </section>
      <section class="surface-card device-card">
        <div class="card-head"><h2>连接的设备</h2>${btn('管理设备', 'desk:devices', 'mini-btn')}</div>
        <div class="big-number">${online ? '1' : '0'} <small>台设备在线</small></div>
        <div class="device-foot">${icon('phone')}<span>${deviceLine}</span></div>
      </section>
    </div>
    <section class="surface-card recent-card" aria-label="最近活动">
      <ul class="activity">${activity.map(([glyph, name, detail, time]) => `<li>${tile(glyph)}<div class="activity-copy"><strong>${name}</strong><small>${detail}</small></div><time>${time}</time></li>`).join('')}</ul>
    </section>
  </div>`;
}

function desktopDevices() {
  const pending = state.pair === 'pending';
  const trusted = state.pair === 'connected' || state.pair === 'disconnected';
  const connected = state.pair === 'connected' && state.service && state.network;
  return `<div class="page">${title('设备', '审批连接请求并管理已信任设备。', btn('查看配对码', 'pairInfo', 'primary', 'phone'))}
    ${pending ? notice(`<strong>Pixel 8 请求连接</strong><p>Android　192.168.1.36　剩余 <span data-countdown>${secondsLeft()}</span> 秒</p><div class="toolbar">${btn('允许连接', 'approve', 'primary')}${btn('拒绝', 'deny')}</div>`) : ''}
    <div class="section-space"><div class="mini-title"><h2>已信任设备</h2></div>${panel(trusted ? row('phone', 'Pixel 8', 'Android　192.168.1.36　累计传输 8.4 GB', `${tag(connected ? '在线' : '离线', connected ? '' : 'neutral', true)}${connected ? btn('断开', 'disconnect') : ''}${btn('撤销信任', 'revoke', 'quiet')}`) : '<p class="empty">手机配对后会出现在这里。</p>')}</div></div>`;
}

function desktopMounts() {
  return `<div class="page">${title('共享文件夹', '家人可访问你选中的电脑目录。原文件保留在原位置。', btn('添加文件夹', 'addMount', 'primary', 'plus'))}${panel(state.mounts.map(mount => row('folder', escapeHtml(mount.name), escapeHtml(mount.path), `${tag(mount.readOnly ? '只读' : '读写', 'neutral')}${btn('停止共享', `removeMount:${mount.id}`, 'quiet')}`)).join('') || '<p class="empty">添加目录后，文件会按授权显示给家人。</p>')}<div class="section-space">${link('打开文件与回收站', 'desk:files')}</div></div>`;
}

function desktopMembers() {
  return `<div class="page">${title('家庭成员', '为家人分配空间，并选择每个共享文件夹的访问权限。', btn('添加成员', 'addMember', 'primary', 'plus'))}${panel(state.members.map((member, index) => row('users', escapeHtml(member.name), escapeHtml(member.account), `${tag(member.role, 'neutral')}${index ? btn('设置权限', `permission:${index}`) : ''}`)).join(''))}</div>`;
}

function desktopServices() {
  return `<div class="page">${title('对外服务', '让同一 Wi-Fi 上的电视或电脑读取家庭文件。')}${panel([
    ['dav', 'WebDAV', 'http://192.168.1.24:8788/dav/'],
    ['smb', 'SMB', '\\\\192.168.1.24\\Unispace'],
  ].map(([id, name, address]) => row('globe', name, escapeHtml(address), `${tag(state[id] ? '已开启' : '已关闭', state[id] ? '' : 'neutral')}${btn(state[id] ? '关闭' : '开启', `protocol:${id}`)}${btn('复制地址', `copy:${id}`, 'quiet', 'copy')}`)).join(''))}<div class="section-space">${notice('<strong>连接电视</strong><p>在 Kodi 或 VLC 中添加网络位置，选择对应协议，填入上方地址和你的家庭成员账号。</p>')}</div></div>`;
}

function desktopSettings() {
  return `<div class="page">${title('设置', '查看主机数据目录，调整回收站保留时间。')}${panel(row('folder', '数据目录', escapeHtml(state.root)) + row('trash', '回收站', `保留 ${state.retention}`, btn('修改', 'retention')) + row('settings', '首次启动演示', '体验从选择目录到连接手机的四步向导。', btn('打开向导', 'wizard')) + row('shield', '活动与审计', '查看连接、目录和权限的操作记录。', btn('查看记录', 'desk:audit')))}</div>`;
}

function desktopAudit() {
  const entries = [
    ['设备连接', '林晓　192.168.1.36　允许连接'],
    ['共享目录索引更新', '家庭相册　已完成'],
    ['主机启动', '书房电脑　正常'],
  ];
  return `<div class="page">${title('活动记录', '帐户、连接和文件管理的演示记录。')}<div class="section-space">${panel(entries.map(entry => row('shield', ...entry)).join(''))}</div>${link('返回设置', 'desk:settings')}</div>`;
}

const deskNav = [
  ['overview', 'home', '概览'], ['files', 'folder', '文件'], ['transfers', 'transfer', '传输'],
  ['mounts', 'folder', '共享文件夹'], ['members', 'users', '家庭成员'], ['devices', 'phone', '设备'],
  ['services', 'globe', '对外服务'], ['settings', 'settings', '设置'],
];

function desktop() {
  const pages = {overview: desktopOverview, devices: desktopDevices, mounts: desktopMounts, members: desktopMembers, services: desktopServices, settings: desktopSettings, audit: desktopAudit, files: desktopFiles, transfers: desktopTransfers};
  const work = ['overview', 'files', 'transfers'];
  const manage = ['mounts', 'members', 'devices', 'services', 'settings'];
  const navItem = ([id, glyph, name]) => `<button type="button" data-act="desk:${id}"${id === state.desktop ? ' aria-current="page"' : ''} aria-label="${name}" title="${name}">${icon(glyph)}<span>${name}</span>${id === 'devices' && state.pair === 'pending' ? '<i class="dot" aria-label="待审批"></i>' : ''}</button>`;
  const group = (label, ids) => `<div class="side-group"><span class="side-label">${label}</span><div class="nav-stack">${ids.map(id => navItem(deskNav.find(item => item[0] === id))).join('')}</div></div>`;
  return `<div class="desktop-window sheen">
    <header class="window-titlebar">
      <div class="traffic-lights" aria-hidden="true"><span></span><span></span><span></span></div>
      <div class="window-brand"><strong>UniSpace</strong><span>独角云空间</span></div>
      <div class="window-controls" aria-hidden="true">${icon('minus')}${icon('square')}${icon('close')}</div>
    </header>
    <div class="window-layout">
      <nav class="sidebar" aria-label="电脑管理">
        ${group('工作空间', work)}
        ${group('主机管理', manage)}
      </nav>
      <main class="content">${pages[state.desktop]()}</main>
    </div>
  </div>`;
}

function phoneDiscovery() {
  const available = state.network && state.service;
  const reconnect = state.pair === 'disconnected' || state.pair === 'connected';
  return `<div class="discovery">${phoneTitle('附近的电脑', '在家中打开文件和备份相册。')}
    <div class="phone-hero landscape"><div class="discovery-mark">${icon('monitor')}</div><h2>你的家庭云盘</h2><p>手机和电脑连接同一个 Wi-Fi 即可使用。</p></div>
    <div class="mini-title"><h2>${available ? '发现 1 台电脑' : '未发现电脑'}</h2></div>
    ${available ? panel(row('monitor', host, reconnect ? '已信任　192.168.1.24' : '可配对　192.168.1.24', iconBtn('打开书房电脑', 'findHost', 'chevron'), 'findHost')) : notice(state.network ? '<strong>电脑服务未启动</strong><p>在书房电脑打开 UniSpace，恢复服务后重试。</p>' : '<strong>手机和电脑不在同一个 Wi-Fi</strong><p>手机当前连接访客网络。请切换到「书房 Wi-Fi」，再查找电脑。</p>', true)}
    ${state.pair === 'revoked' ? `<div class="section-space">${notice('电脑已撤销这部手机的信任。请重新连接并配对。', true)}</div>` : ''}
    <div class="section-space toolbar">${btn('手动连接', 'manual')}${btn('扫码配对', 'scanPair')}</div>
    ${link(state.network ? '模拟不在同一 Wi-Fi' : '模拟切回书房 Wi-Fi', 'network')}</div>`;
}

function phonePair() {
  const pending = state.pair === 'pending';
  const rejected = state.pair === 'denied' || state.pair === 'timeout';
  return `${phoneTitle('连接书房电脑', '192.168.1.24:8787', iconBtn('返回附近的电脑', 'phone:discovery', 'back'))}
    <div class="phone-hero landscape"><div class="discovery-mark">${icon('shield')}</div><div><h2>${pending ? '等待电脑确认' : '在电脑上确认'}</h2><p>${pending ? '在 Windows 的「设备」页面允许连接。' : '确认后，这部手机就能访问获准的空间。'}</p></div></div>
    <div class="section-space">${pending ? notice(`已发送授权请求。剩余 <strong data-countdown>${secondsLeft()}</strong> 秒。`) : rejected ? notice(state.pair === 'timeout' ? '电脑没有在 15 秒内确认。可以重新请求，或输入电脑上的配对码。' : '电脑拒绝了连接请求。请确认是自己的电脑，再发起请求。', true) : ''}</div>
    <div class="toolbar">${pending ? btn('取消请求', 'cancelRequest') : btn(rejected ? '重新请求' : '请求电脑授权', 'request', 'primary')}${btn('输入配对码', 'code')}</div>`;
}

const fileName = file => escapeHtml(file.name);
const fileById = id => state.files.find(file => file.id === id);
const mounts = () => state.mounts.map(mount => ({...mount, key: 'mount:' + mount.id}));
const spaceName = key => mounts().find(mount => mount.key === key)?.name || key;
const isReadOnly = key => mounts().some(mount => mount.key === key && mount.readOnly);
const currentFolder = () => state.folder || state.space;
const formatDate = new Intl.DateTimeFormat('zh-CN', {month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai'});

function fileLocation(file) {
  const folders = [];
  let root = file.space;
  for (let parent = fileById(root); parent; parent = fileById(root)) {
    folders.unshift(parent);
    root = parent.space;
  }
  return {root, folders};
}
function isVisible(file, location = fileLocation(file)) {
  return !state.deleted.includes(file.id) && !location.folders.some(folder => state.deleted.includes(folder.id));
}
function pathLabel(file) {
  const {root, folders} = fileLocation(file);
  return [spaceName(root), ...folders.map(folder => folder.name)].map(escapeHtml).join(' / ');
}
function fileSize(file) {
  return file.type === 'folder' ? state.files.filter(item => item.space === file.id && !state.deleted.includes(item.id)).length + ' 项' : file.size;
}
function visibleFiles() {
  const term = state.query.toLocaleLowerCase();
  return state.files.filter(file => {
    const location = fileLocation(file);
    return location.root === state.space && isVisible(file, location) && (term ? file.name.toLocaleLowerCase().includes(term) : file.space === currentFolder());
  }).sort((a, b) => Number(b.type === 'folder') - Number(a.type === 'folder') || (state.sort === 'name' ? a.name.localeCompare(b.name, 'zh-CN', {numeric: true}) : b.modified - a.modified));
}
function resetSelection() {
  state.selected.clear();
  state.selecting = false;
}
function fileArt(file) {
  return `<span class="file-symbol ${file.type}">${icon(file.type === 'video' ? 'film' : file.type)}</span>`;
}
function filesHtml(files) {
  if (!files.length) return `<div class="file-empty">${tile(state.query ? 'search' : 'folder')}<strong>${state.query ? '没有匹配的文件' : '此文件夹为空'}</strong><p>${state.query ? '试试其他文件名，或切换空间。' : isReadOnly(state.space) ? '此目录仅供浏览。' : '可以新建文件夹或上传文件。'}</p>${state.query ? btn('清除搜索', 'clearSearch') : ''}</div>`;
  const renderItem = file => {
    const selected = state.selected.has(file.id);
    const details = state.query ? pathLabel(file) : `${fileSize(file)} <span aria-hidden="true">·</span> ${formatDate.format(file.modified)}`;
    return `<div class="file-item ${selected ? 'is-selected' : ''}">
      ${state.selecting ? `<button type="button" class="selection-check" aria-pressed="${selected}" aria-label="选择 ${fileName(file)}" data-act="selectFile:${file.id}"><span>${selected ? icon('check') : ''}</span></button>` : ''}
      <button type="button" class="file-open" data-act="${state.selecting ? 'selectFile' : 'openFile'}:${file.id}" title="${fileName(file)}">${fileArt(file)}<span class="file-copy"><strong>${fileName(file)}</strong><small>${details}</small></span></button>
      <span class="file-size">${fileSize(file)}</span><time class="file-date" datetime="${new Date(file.modified).toISOString()}">${formatDate.format(file.modified)}</time>
      ${state.selecting ? '' : iconBtn(fileName(file) + ' 的操作', 'fileMenu:' + file.id, 'dots')}
    </div>`;
  };
  const rows = files.map(renderItem).join('');
  return state.grid ? `<div class="file-grid">${rows}</div>` : `<div class="file-table"><div class="file-table-head" aria-hidden="true">${state.selecting ? '<span></span>' : ''}<span>名称</span><span>大小</span><span>修改时间</span>${state.selecting ? '' : '<span></span>'}</div>${rows}</div>`;
}
function fileResults(files = visibleFiles()) {
  const count = state.selected.size;
  const downloadable = files.some(file => state.selected.has(file.id) && file.type !== 'folder');
  return `<div class="results-head"><div><h2 tabindex="-1">${state.query ? '搜索结果' : state.folder ? fileName(fileById(state.folder)) : '全部文件'}</h2><span class="result-count">${files.length} 项</span></div>
    ${state.selecting ? '' : btn('多选', 'selectMode', 'quiet', 'check')}</div>
    ${state.selecting ? `<div class="selection-bar"><strong>已选 ${count} 项</strong><div class="toolbar">${btn(files.length && count === files.length ? '取消全选' : '全选', 'selectAll', 'quiet')}
      ${downloadable ? btn('下载文件', 'batchDownload', '', 'download') : ''}${count && !isReadOnly(state.space) ? btn('移到回收站', 'batchDelete', '', 'trash') : ''}${btn('退出多选', 'selectMode', 'quiet')}</div></div>` : ''}
    ${filesHtml(files)}`;
}
function fileList() {
  const folder = fileById(state.folder);
  const trail = folder ? [...fileLocation(folder).folders, folder] : [];
  const roots = [['我的空间', '我的空间'], ['共享空间', '共享空间'], ...mounts().map(mount => [mount.key, mount.name])];
  const readOnly = isReadOnly(state.space);
  return `<section class="file-workspace">
    <div class="file-toolbar">
      <div class="workspace-controls">
        <label class="space-select">${icon('folder')}<span class="sr-only">空间</span><select name="space">${roots.map(([key, label]) => `<option value="${escapeHtml(key)}"${key === state.space ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select></label>
        <label class="file-search">${icon('search')}<span class="sr-only">搜索文件</span><input type="search" data-search value="${escapeHtml(state.query)}" placeholder="搜索当前空间"></label>
        <div class="file-actions toolbar">${readOnly ? tag('只读目录', 'neutral') : btn('新建文件夹', 'newFolder', '', 'plus') + btn('上传文件', 'upload', 'primary', 'upload')}</div>
      </div>
    </div>
    <div class="location-bar">
      <nav class="breadcrumbs" aria-label="当前位置">${[{id: 'root', name: spaceName(state.space)}, ...trail].map((folder, index, steps) => `${index ? icon('chevron') : ''}${index === steps.length - 1 ? `<span aria-current="location">${fileName(folder)}</span>` : link(fileName(folder), 'crumb:' + folder.id)}`).join('')}</nav>
      <div class="toolbar file-tools"><label class="sort-select"><span class="sr-only">排序</span><select name="sort"><option value="modified"${state.sort === 'modified' ? ' selected' : ''}>修改时间</option><option value="name"${state.sort === 'name' ? ' selected' : ''}>名称顺序</option></select></label>
        <div class="view-toggle" aria-label="文件视图">${[['list', '列表视图', 'list'], ['grid', '网格视图', 'dashboard']].map(([mode, label, glyph]) => `<button type="button" class="icon-btn quiet" data-act="fileView:${mode}" aria-label="${label}" title="${label}" aria-pressed="${state.grid === (mode === 'grid')}">${icon(glyph)}</button>`).join('')}</div></div>
    </div>
    ${readOnly ? `<div class="permission-note">${icon('lock')} 此空间可浏览和下载。上传、新建、重命名和删除由共享者管理。</div>` : ''}
    <div id="file-results" class="file-results"${state.query ? ' data-searching' : ''}>${fileResults()}</div>
  </section>`;
}
function desktopFiles() {
  return `<div class="page">${title('文件', '浏览个人文件与家人共享的目录。', btn('回收站', 'trash', '', 'trash'))}${fileList()}</div>`;
}
function phoneFiles() {
  const intro = state.dismissed || state.backupConfigured ? '' : `<div class="backup-intro">${notice(`<strong>备份这部手机的照片</strong><p>原照片会保留在手机上。</p><div class="toolbar">${btn('设置备份', 'backupIntro', 'primary')}${btn('稍后', 'dismissBackup', 'quiet')}</div>`)}</div>`;
  return `${phoneTitle('文件', host + ' · 已连接', iconBtn('回收站', 'trash', 'trash'))}${intro}${fileList()}`;
}

function phoneBackup() {
  const count = 1320 - state.saved;
  const statuses = {idle: '可开始备份', running: '正在备份', paused: '备份已暂停', done: '本次备份完成', waiting: !state.network ? '等待 Wi-Fi' : !state.service ? '等待电脑服务' : '等待充电'};
  return `${phoneTitle('相册备份', '原始照片和视频存到书房电脑。', iconBtn('备份设置', 'backupSettings', 'settings'))}
    <section class="backup-summary panel"><div class="panel-head"><h2>备份进度</h2>${tag(statuses[state.backup], state.backup === 'waiting' ? 'warn' : '', true)}</div><div class="big-counts"><div><strong>${state.saved.toLocaleString('en-US')}</strong>已备份</div><div><strong>${count}</strong>待备份</div></div>${progress(Math.round(state.saved / 13.2), '相册备份进度')}</section>
    <div class="mini-title"><h2>备份位置</h2></div>${panel(row('photo', escapeHtml(state.backupTarget), '原照片保留在手机上。'))}
    ${state.backup === 'waiting' ? `<div class="section-space">${notice(`<strong>${statuses.waiting}</strong><p>${!state.network ? '连接书房 Wi-Fi 后会继续备份。' : !state.service ? '在书房电脑恢复服务后会继续备份。' : '接入电源后会继续备份。'}</p>${!state.network || state.service ? `<div class="toolbar">${btn(!state.network ? '恢复家庭 Wi-Fi' : '模拟接入电源', !state.network ? 'network' : 'charge')}</div>` : ''}`, true)}</div>` : ''}
    <div class="section-space toolbar">${state.backup === 'running' ? btn('暂停备份', 'pauseBackup') : ['paused', 'idle'].includes(state.backup) ? btn(state.backup === 'paused' ? '继续备份' : '立即备份', 'startBackup', 'primary', 'play') : ''}${link('备份设置', 'backupSettings')}</div>`;
}

function secondsLeft() { return Math.max(0, Math.ceil((state.until - Date.now()) / 1000)); }
function transferList() {
  const active = state.tasks.filter(task => !['done', 'cancelled'].includes(task.status));
  const done = state.tasks.filter(task => task.status === 'done');
  const list = state.taskMode === 'done' ? done : active;
  const statuses = {running: '传输中', failed: '连接中断', paused: '已暂停', done: '已完成'};
  return `<div class="transfer-head"><div class="segments" aria-label="传输状态">${[['active', '进行中', active.length], ['done', '已完成', done.length]].map(([mode, name, count]) => `<button type="button" data-act="taskMode:${mode}" aria-pressed="${state.taskMode === mode}">${name} <span>${count}</span></button>`).join('')}</div>
    ${state.taskMode === 'active' && active.length ? `<div class="toolbar">${active.some(task => task.status === 'running') ? btn('全部暂停', 'pauseAll', 'quiet') : ''}${active.some(task => task.status === 'paused') ? btn('全部继续', 'resumeAll', 'quiet') : ''}</div>` : ''}</div>
    <div class="section-space">${panel(list.map(task => {
      const direction = task.direction === 'download' ? '下载' : '上传';
      return `<section class="task">${row(task.direction, escapeHtml(task.name), direction + ' · ' + (task.status === 'failed' ? '请确认 Wi-Fi 后重试' : task.status === 'running' ? '12.4 MB/s' : statuses[task.status]), tag(statuses[task.status], task.status === 'failed' ? 'warn' : task.status === 'done' ? '' : 'neutral'))}
      <div class="task-progress">${progress(task.progress, escapeHtml(task.name) + ' 的传输进度')}<span>${task.progress}%</span></div>
      ${task.status === 'done' ? '' : `<div class="toolbar">${btn(task.status === 'running' ? '暂停' : task.status === 'failed' ? '重试' : '继续', 'task:' + task.id)}${btn('取消', 'cancelTask:' + task.id, 'quiet')}</div>`}</section>`;
    }).join('') || '<p class="empty">当前没有传输任务。</p>')}</div>`;
}
function desktopTransfers() { return `<div class="page">${title('传输', '查看家庭设备正在传输的文件。', btn('并发与限速', 'transferSettings'))}${transferList()}</div>`; }
function phoneTransfers() { return `${phoneTitle('传输', '查看上传、下载和失败重试。')}${transferList()}`; }

function phoneProfile() {
  return `${phoneTitle('我的', '林晓　家庭管理员')}${panel(row('monitor', host, '当前连接', iconBtn('附近的电脑', 'phone:discovery', 'chevron'), 'phone:discovery') + row('photo', '备份设置', '相册、备份位置与条件', iconBtn('备份设置', 'backupSettings', 'chevron'), 'backupSettings') + row('wifi', '连接诊断', '查看 Wi-Fi 与电脑的连接状态', iconBtn('连接诊断', 'diagnostics', 'chevron'), 'diagnostics') + row('settings', '通用', '主题与缓存', iconBtn('通用', 'general', 'chevron'), 'general') + row('trash', '回收站', `保留 ${state.retention}`, iconBtn('回收站', 'trash', 'chevron'), 'trash'))}`;
}

const phoneNav = [['files', 'folder', '文件'], ['backup', 'photo', '备份'], ['transfers', 'transfer', '传输'], ['profile', 'users', '我的']];

function phone() {
  const pages = {discovery: phoneDiscovery, pair: phonePair, files: phoneFiles, backup: phoneBackup, transfers: phoneTransfers, profile: phoneProfile};
  const requested = state.phone;
  let page = requested;
  const offline = !state.service || !state.network || !['connected', 'disconnected'].includes(state.pair);
  if (requested === 'pair' && state.pair === 'connected') page = 'files';
  if (page === 'files' && offline) page = 'discovery';
  if (page === 'pair' && (!state.service || !state.network)) page = 'discovery';
  if (page === 'files' && state.pair === 'disconnected') page = 'discovery';
  const nav = phoneNav.some(([id]) => id === page);
  return `<div class="phone${nav ? ' with-nav' : ''}">
    <div class="phone-scroll" id="phone-scroll">${pages[page]()}</div>
    ${nav ? `<nav class="phone-nav refract sheen" aria-label="手机导航">${phoneNav.map(([id, glyph, name]) => `<button type="button" data-act="phone:${id}"${page === id ? ' aria-current="page"' : ''}>${icon(glyph)}${name}</button>`).join('')}</nav>` : ''}
  </div>`;
}

function render({focus = false, preserve = false} = {}) {
  const oldScroll = preserve ? document.querySelector('#phone-scroll')?.scrollTop : 0;
  const current = document.activeElement;
  const currentAction = preserve ? current?.dataset.act : '';
  const control = preserve ? current?.getAttribute('aria-label') : '';
  document.documentElement.dataset.view = view;
  stage.dataset.platform = view;
  document.querySelectorAll('.platform-switch [data-view]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.view === view));
  });
  app.innerHTML = view === 'desktop' ? desktop() : phone();
  if (oldScroll) document.querySelector('#phone-scroll')?.scrollTo(0, oldScroll);
  if (focus) app.querySelector('h1')?.focus();
  if (currentAction && !dialog.open && !current.isConnected) {
    const matches = [...app.querySelectorAll('[data-act]')].filter(button => button.dataset.act === currentAction);
    const fallback = app.querySelector('.selection-bar button') || app.querySelector('.results-head button') || app.querySelector('h1');
    (matches.find(button => button.getAttribute('aria-label') === control) || matches[0] || fallback)?.focus({preventScroll: true});
  }
}

function openModal(id, heading, content) {
  if (!dialog.open) openedFrom = document.activeElement;
  modalId = id;
  dialog.dataset.kind = id;
  dialog.innerHTML = `<div class="dialog-head"><h2 id="dialog-title" tabindex="-1">${heading}</h2>${iconBtn('关闭', 'close', 'close')}</div>${content}`;
  if (!dialog.open) dialog.showModal();
  (dialog.querySelector('input:not([type=checkbox]),select') || dialog.querySelector('#dialog-title')).focus();
}

function closeModal() {
  if (!dialog.open) return;
  dialog.close();
  dialog.replaceChildren();
  modalId = '';
  if (openedFrom?.isConnected) openedFrom.focus({preventScroll: true});
}

dialog.addEventListener('cancel', event => {
  event.preventDefault();
  closeModal();
});
dialog.addEventListener('click', event => {
  if (event.target !== dialog) return;
  const bounds = dialog.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) closeModal();
});

function finish(message = '') {
  closeModal();
  render({preserve: true});
  if (message) flash(message);
}

function flash(message, undo = false) {
  clearTimeout(toastTimer);
  toast.innerHTML = `<span>${escapeHtml(message)}</span>${undo ? '<button type="button" data-act="undo">撤销</button>' : ''}`;
  document.querySelector('#announcement').textContent = message + (undo ? '，5 秒内可以撤销。' : '');
  toast.hidden = false;
  toastTimer = setTimeout(() => {
    if (toast.contains(document.activeElement) && !dialog.open) (app.querySelector('.results-head button') || app.querySelector('h1'))?.focus({preventScroll: true});
    toast.hidden = true;
  }, undo ? 5000 : 3000);
}

function connect() {
  state.pair = 'connected';
  state.until = 0;
  state.phone = 'files';
  if (!state.backupConfigured) state.dismissed = false;
}

function goPhone(page) {
  view = 'phone';
  state.phone = page;
  closeModal();
  render({focus: true});
}

function goDesk(page) {
  view = 'desktop';
  state.desktop = page;
  closeModal();
  render({focus: true});
}

function showBackupSettings() {
  openModal('backupSettings', '备份设置', form('backupSettings',
    `<p class="dialog-copy">备份保留手机上的原照片。你可以随时暂停。</p>${field('照片来源', select('source', ['全部照片', '相机相册', '旅行相册'], state.backupSource))}${field('保存在电脑', select('target', ['相册 / Pixel 8', '相册 / 家庭照片'], state.backupTarget))}${check('wifi', '仅在 Wi-Fi 下备份', state.wifiOnly)}${check('charging', '仅在充电时备份', state.chargeOnly)}${check('newOnly', '仅备份新照片', state.newOnly)}${check('videos', '包含视频', state.videos)}`, '保存设置'));
}

function showWizard() {
  const names = ['数据目录', '管理员', '共享目录', '连接手机'];
  let content;
  if (state.wizard === 1) content = field('数据目录', `<input name="root" value="${escapeHtml(state.root)}" required>`);
  if (state.wizard === 2) content = field('管理员用户名', `<input name="admin" value="${escapeHtml(state.admin)}" autocomplete="off" required>`) + field('密码', '<input name="password" type="password" autocomplete="new-password" minlength="6" required>') + field('确认密码', '<input name="confirm" type="password" autocomplete="new-password" minlength="6" required>');
  if (state.wizard === 3) content = `<p class="dialog-copy">可直接进入下一步。开启共享后，文件仍留在电脑上的原位置。</p>${field('共享目录（选填）', `<input name="shared" value="${escapeHtml(state.setupShared)}" placeholder="例如 D:\\家庭相册">`)}`;
  if (state.wizard === 4) content = `${pairingCard()}${check('startup', '电脑开机时启动 UniSpace', state.startOnBoot)}${notice('建议避免电脑在备份期间自动休眠。')}`;
  openModal('wizard', names[state.wizard - 1], `<div class="steps" aria-label="步骤 ${state.wizard}，共 4 步">${names.map((name, index) => tag(`${index + 1} ${name}`, state.wizard === index + 1 ? '' : 'neutral')).join('')}</div>${form('wizard', content, state.wizard < 4 ? '下一步' : '完成设置', 'primary', '关闭向导')}${state.wizard > 1 ? link('上一步', 'wizardBack') : ''}`);
}

function renderExperiences() {
  openModal('scenarios', '演示场景', `<div class="segments platform-picker" aria-label="预览平台">${[['desktop', '电脑端'], ['phone', '手机端']].map(([id, label]) => `<button type="button" data-view="${id}" aria-pressed="${view === id}">${label}</button>`).join('')}</div>
    <p class="dialog-copy">切换顶部或上方的平台按钮，两台视图共享同一份演示状态。</p>
    <div class="scenario-network">${icon('wifi')}<span>${state.network ? '书房 Wi-Fi' : '访客 Wi-Fi'}</span>${btn(state.network ? '模拟断网' : '恢复家庭 Wi-Fi', 'network')}</div>
    <div class="menu-list">${[
      ['phone', '首次配对', '从手机发起请求，在电脑端审批。', 'demoPair'],
      ['photo', '相册备份', '体验待备份、进度和等待条件。', 'demoBackup'],
      ['folder', '文件与撤销', '体验浏览、搜索和回收站。', 'demoFiles'],
      ['settings', '初次启动', '体验从选择目录到连接手机的四步向导。', 'demoSetup'],
    ].map(args => menuAction(...args)).join('')}</div><div class="dialog-actions">${btn('重置演示', 'reset', 'quiet')}</div>`);
}

function menuAction(glyph, heading, sub, action) {
  return `<button type="button" class="menu-action" data-act="${action}">${tile(glyph)}<span><strong>${heading}</strong><small>${sub}</small></span>${icon('chevron')}</button>`;
}

function showTrash() {
  const content = state.deleted.map(id => { const file = fileById(id); return row(file.type, fileName(file), pathLabel(file), btn('还原', `restore:${id}`)); }).join('');
  openModal('trash', '回收站', `<p class="dialog-copy">移入回收站的文件保留 ${state.retention}。</p>${panel(content || '<p class="empty">回收站是空的。</p>')}`);
}

function showFileMenu(file) {
  const options = [
    [file.type === 'folder' ? 'folder' : 'doc', file.type === 'folder' ? '打开文件夹' : '预览', '查看示例内容', 'openFile'],
    ...(file.type === 'folder' ? [] : [['download', '下载', '加入传输队列', 'download']]),
    ['link', '分享', '创建仅同一 Wi-Fi 可访问的示例链接', 'share'],
    ...(isReadOnly(fileLocation(file).root) ? [] : [['doc', '重命名', '修改名称', 'rename'], ['trash', '移到回收站', '5 秒内可撤销', 'delete']]),
  ];
  openModal('fileMenu', fileName(file), `<div class="menu-list">${options.map(([glyph, heading, sub, action]) => menuAction(glyph, heading, sub, action + ':' + file.id)).join('')}</div>`);
}

function demoPairScan() {
  openModal('scanPair', '扫码配对', `<p class="dialog-copy">正式应用可扫描电脑概览页的配对二维码。此处演示扫码后的连接结果。</p><div class="dialog-actions">${btn('模拟扫描书房电脑', 'scanComplete', 'primary')}</div>`);
}

function copyValue(text) {
  const source = document.createElement('textarea');
  source.value = text;
  source.readOnly = true;
  const parent = dialog.open ? dialog : document.body;
  source.className = 'copy-source';
  const previous = document.activeElement;
  parent.append(source);
  source.select();
  let copied = false;
  try { copied = document.execCommand('copy'); } catch { /* Show selectable address below. */ }
  source.remove();
  previous?.focus({preventScroll: true});
  return copied;
}

function evaluateBackup() {
  if (state.saved === 1320) return 'done';
  if (!state.network || !state.service || (state.chargeOnly && !state.charging)) return 'waiting';
  return 'running';
}

function resetScenario(which) {
  clearTimeout(toastTimer);
  toast.hidden = true;
  state = makeState();
  if (which === 'pair') {
    state.pair = 'unpaired';
    goPhone('discovery');
  } else if (which === 'backup') goPhone('backup');
  else if (which === 'files') goPhone('files');
  else if (which === 'setup') { goDesk('settings'); showWizard(); }
  else goDesk('overview');
}

function queueTask(name, direction, destination) {
  state.tasks.unshift({id: 'new' + ++uid, name, direction, destination, progress: 0, status: 'running'});
  state.taskMode = 'active';
}
function openFolder(id) {
  closeModal();
  state.folder = id;
  state.query = '';
  resetSelection();
  render({preserve: true});
  app.querySelector('.results-head h2')?.focus({preventScroll: true});
}
function deleteFiles(files) {
  const ids = files.filter(file => !isReadOnly(fileLocation(file).root)).map(file => file.id);
  if (!ids.length) return;
  const roots = files.filter(file => ids.includes(file.id) && !fileLocation(file).folders.some(folder => ids.includes(folder.id))).map(file => file.id);
  state.deleted.push(...roots);
  if (state.folder && !isVisible(fileById(state.folder))) state.folder = '';
  state.undo = {ids: roots, until: Date.now() + 5000};
  resetSelection();
  finish();
  flash(files.length === 1 ? files[0].name + ' 已移到回收站' : files.length + ' 项已移到回收站', true);
  toast.querySelector('button').focus({preventScroll: true});
}
function showPreview(file) {
  const sample = file.type === 'photo' ? '<div class="file-preview landscape" role="img" aria-label="抽象光影示例图片"></div>' : file.type === 'video' ? `<div class="file-preview landscape video-preview" role="img" aria-label="视频封面示例">${icon('film')}</div>` : `<div class="document-preview"><strong>${fileName(file)}</strong><p>家庭事务记录</p><ul><li>确认本月的家庭安排</li><li>归档需要保留的资料</li><li>更新共享空间里的清单</li></ul></div>`;
  openModal('preview', fileName(file), `<p class="dialog-copy">${pathLabel(file)} · ${fileSize(file)} · 模拟预览</p>${sample}<div class="dialog-actions">${btn('分享', 'share:' + file.id)}${btn('下载', 'download:' + file.id, 'primary', 'download')}</div>`);
}

function operate(action) {
  const [id, value] = action.split(':');
  const file = fileById(value);
  if (['upload', 'uploadDemo', 'newFolder'].includes(id) && isReadOnly(state.space)) return flash('此空间为只读。');
  if (['rename', 'delete'].includes(id) && (!file || isReadOnly(fileLocation(file).root))) return flash('此空间为只读。');
  if (id === 'desk') return goDesk(value);
  if (id === 'phone') return goPhone(value);
  switch (id) {
    case 'scenarios': return renderExperiences();
    case 'close': return closeModal();
    case 'demoPair': return resetScenario('pair');
    case 'demoFiles': return resetScenario('files');
    case 'demoSetup': return resetScenario('setup');
    case 'demoBackup':
      if (modalId === 'scenarios') return resetScenario('backup');
      return goPhone('backup');
    case 'reset': return resetScenario('overview');
    case 'service':
      state.service = !state.service;
      if (!state.service && state.backup === 'running') state.backup = 'waiting';
      if (state.service && state.backup === 'waiting') state.backup = evaluateBackup();
      return finish(state.service ? '服务已恢复' : '服务已暂停');
    case 'pairInfo': return openModal('pairInfo', '配对信息', pairingCard());
    case 'network':
      state.network = !state.network;
      if (['running', 'waiting'].includes(state.backup)) state.backup = evaluateBackup();
      return finish(state.network ? '已切回书房 Wi-Fi' : '已切到访客 Wi-Fi');
    case 'charge':
      state.charging = !state.charging;
      if (['running', 'waiting'].includes(state.backup)) state.backup = evaluateBackup();
      return finish(state.charging ? '已连接电源' : '已断开电源');
    case 'findHost':
      if (state.pair === 'connected' || state.pair === 'disconnected') { connect(); return goPhone('files'); }
      return goPhone('pair');
    case 'manual': return openModal('manual', '手动连接', form('manual', field('电脑地址', '<input name="host" placeholder="192.168.1.24:8787" required>'), '查找电脑'));
    case 'scanPair': return demoPairScan();
    case 'scanComplete':
      if (!state.network || !state.service) { closeModal(); return goPhone('discovery'); }
      connect(); goPhone('files'); return flash(`已连接${host}`);
    case 'code': return openModal('code', '输入配对码', form('code', `<p class="dialog-copy">在电脑的「概览」查看六位配对码。</p>${field('配对码', '<input name="code" type="text" inputmode="numeric" maxlength="7" autocomplete="one-time-code" required>')}`, '连接'));
    case 'request':
      state.pair = 'pending'; state.until = Date.now() + 15000; return render({preserve: true});
    case 'cancelRequest': state.pair = 'unpaired'; state.until = 0; return render({preserve: true});
    case 'approve':
      if (!state.network || !state.service) return flash('恢复连接后再审批。');
      if (state.pair !== 'pending' || !secondsLeft()) return finish('请求已超时');
      connect(); return finish('已允许 Pixel 8 连接');
    case 'deny': state.pair = 'denied'; state.until = 0; return finish('已拒绝连接请求');
    case 'disconnect': state.pair = 'disconnected'; return finish('已断开，设备信任仍保留');
    case 'revoke': return openModal('revoke', '撤销 Pixel 8 的信任？', form('revoke', '<p class="dialog-copy">当前连接会断开。这部手机需要重新配对才能访问文件。</p>', '撤销信任', 'danger'));
    case 'copy': {
      const addresses = {host: '192.168.1.24:8787', dav: 'http://192.168.1.24:8788/dav/', smb: '\\\\192.168.1.24\\Unispace', share: state.share?.url};
      const address = addresses[value];
      if (!address) return;
      const message = value === 'share' ? '链接已复制，仅同一 Wi-Fi 可访问。' : '连接地址已复制';
      if (copyValue(address)) { if (dialog.open) closeModal(); return flash(message); }
      return openModal('copy', '手动复制地址', field('地址', `<input readonly value="${escapeHtml(address)}">`));
    }
    case 'addMount': return openModal('addMount', '添加共享文件夹', form('addMount', `<p class="dialog-copy">文件保留在电脑上的原位置。</p>${field('显示名称', '<input name="name" required maxlength="28">')}${field('电脑目录', '<input name="path" required placeholder="D:\\家庭相册">')}${check('readOnly', '只允许读取', true)}`, '添加共享'));
    case 'removeMount': {
      const mount = state.mounts.find(item => item.id === value);
      return openModal('removeMount', `停止共享${escapeHtml(mount.name)}？`, form(`removeMount:${value}`, '<p class="dialog-copy">家人将不能通过 UniSpace 访问这个目录。电脑上的原文件会保留。</p>', '停止共享', 'danger'));
    }
    case 'addMember': return openModal('addMember', '添加家庭成员', form('addMember', field('显示名称', '<input name="name" required maxlength="24">') + field('用户名', '<input name="account" required maxlength="24">'), '添加成员'));
    case 'permission': return openModal('permission', `${escapeHtml(state.members[Number(value)].name)}的文件夹权限`, form(`permission:${value}`, state.mounts.map(mount => field(escapeHtml(mount.name), select(mount.id, ['无权限', '只读', '读写'], state.permission[`${value}:${mount.id}`] || '无权限'))).join('') || '<p class="empty">请先添加共享文件夹。</p>', '保存权限'));
    case 'protocol': state[value] = !state[value]; return finish(`${value === 'dav' ? 'WebDAV' : 'SMB'} 已${state[value] ? '开启' : '关闭'}`);
    case 'retention': return openModal('retention', '回收站保留时间', form('retention', field('保留时间', select('retention', ['7 天', '30 天', '90 天', '永久'], state.retention)), '保存'));
    case 'wizard': state.wizard = 1; return showWizard();
    case 'wizardBack': state.wizard--; return showWizard();
    case 'trash': return showTrash();
    case 'fileView': state.grid = value === 'grid'; return render({preserve: true});
    case 'crumb': return openFolder(value === 'root' ? '' : value);
    case 'clearSearch':
      state.query = ''; resetSelection(); render({preserve: true});
      return app.querySelector('[data-search]')?.focus();
    case 'selectMode':
      state.selecting = !state.selecting; state.selected.clear();
      return render({preserve: true});
    case 'selectFile':
      if (state.selected.has(value)) state.selected.delete(value);
      else state.selected.add(value);
      return render({preserve: true});
    case 'selectAll': {
      const files = visibleFiles();
      state.selected = new Set(state.selected.size === files.length ? [] : files.map(file => file.id));
      return render({preserve: true});
    }
    case 'batchDownload': {
      const files = visibleFiles().filter(file => state.selected.has(file.id) && file.type !== 'folder');
      files.forEach(file => queueTask(file.name, 'download'));
      resetSelection();
      return finish('已将 ' + files.length + ' 个文件加入下载队列');
    }
    case 'batchDelete': return deleteFiles(visibleFiles().filter(file => state.selected.has(file.id)));
    case 'upload': return openModal('upload', '上传文件', `<p class="dialog-copy">上传到 ${state.folder ? pathLabel(fileById(state.folder)) + ' / ' + fileName(fileById(state.folder)) : escapeHtml(spaceName(state.space))}</p><div class="menu-list">${[['photo', '相册选图', '使用示例照片', 'photo'], ['doc', '浏览文件', '使用示例文档', 'doc'], ['photo', '拍照上传', '使用示例相机照片', 'camera']].map(([glyph, heading, sub, kind]) => menuAction(glyph, heading, sub, 'uploadDemo:' + kind)).join('')}</div>`);
    case 'uploadDemo': {
      const names = {photo: 'IMG_2050.jpg', doc: '家庭计划.pdf', camera: 'IMG_2051.jpg'};
      queueTask(names[value], 'upload', {parent: currentFolder(), root: state.space, type: value === 'doc' ? 'doc' : 'photo'});
      return finish('示例文件已加入上传队列');
    }
    case 'newFolder': return openModal('newFolder', '新建文件夹', form('newFolder', field('文件夹名称', '<input name="name" required maxlength="48">'), '新建'));
    case 'fileMenu': return file && showFileMenu(file);
    case 'openFile': return file && (file.type === 'folder' ? openFolder(file.id) : showPreview(file));
    case 'delete': return deleteFiles([file]);
    case 'undo': {
      if (!state.undo || Date.now() > state.undo.until) return flash('撤销时间已过，可在回收站还原。');
      for (const id of state.undo.ids) restoreFile(id);
      state.undo = null;
      finish('已撤销，文件已恢复');
      return app.querySelector('.results-head button')?.focus({preventScroll: true});
    }
    case 'restore':
      restoreFile(value); render({preserve: true}); showTrash(); flash('文件已还原'); return;
    case 'rename':
      return openModal('rename', '重命名', form('rename:' + value, field('新名称', `<input name="name" value="${fileName(file)}" required maxlength="48">`), '保存名称'));
    case 'download':
      queueTask(file.name, 'download');
      return finish('已加入下载队列');
    case 'share': {
      const shared = state.files.find(item => item.id === value);
      return openModal('share', `分享${fileName(shared)}`, form(`share:${value}`, notice('仅同一 Wi-Fi 下可以访问。') + field('有效期', select('expires', ['1 小时', '1 天', '7 天', '永久'], '1 天')) + check('pass', '需要提取码', false) + check('download', '允许下载', true), '创建分享'));
    }
    case 'startBackup':
      state.backup = evaluateBackup(); state.backupConfigured = true;
      return render({preserve: true});
    case 'pauseBackup': state.backup = 'paused'; return render({preserve: true});
    case 'backupSettings': return showBackupSettings();
    case 'backupIntro': return openModal('backupIntro', '备份手机相册', `<p class="dialog-copy">选择要备份的照片和电脑上的保存位置。</p><div class="dialog-actions">${btn('稍后再说', 'dismissBackup', 'quiet')}${btn('模拟授权并设置', 'backupSettings', 'primary')}</div>`);
    case 'dismissBackup': state.dismissed = true; return finish();
    case 'taskMode': state.taskMode = value; return render({preserve: true});
    case 'task': {
      const task = state.tasks.find(item => item.id === value);
      task.status = task.status === 'running' ? 'paused' : state.network && state.service ? 'running' : 'failed';
      return render({preserve: true});
    }
    case 'cancelTask': return openModal('cancelTask', '取消这项传输？', form(`cancelTask:${value}`, '<p class="dialog-copy">这项任务会从当前队列移除。</p>', '取消传输', 'danger', '保留任务'));
    case 'pauseAll': state.tasks.filter(task => task.status === 'running').forEach(task => { task.status = 'paused'; }); return render({preserve: true});
    case 'resumeAll': state.tasks.filter(task => task.status === 'paused').forEach(task => { task.status = state.network && state.service ? 'running' : 'failed'; }); return render({preserve: true});
    case 'transferSettings': return openModal('transferSettings', '并发与限速', form('transferSettings', field('每部设备同时上传', select('parallel', ['1', '2', '3', '4', '5', '6', '7', '8'], state.parallel || '3')) + field('全局限速', select('limit', ['不限', '5 MB/s', '10 MB/s', '20 MB/s'], state.limit || '不限')), '保存设置'));
    case 'general': return openModal('general', '通用设置', form('general', field('主题', select('theme', ['跟随系统', '浅色', '深色'], state.theme)), '保存主题偏好'));
    case 'diagnostics': return openModal('diagnostics', '连接诊断', `<p class="dialog-copy">当前 Wi-Fi：${state.network ? '书房 Wi-Fi' : '访客网络'}<br>电脑服务：${state.service ? '已启动' : '已暂停'}<br>手机充电：${state.charging ? '充电中' : '电池供电'}</p><div class="toolbar">${btn('模拟切换 Wi-Fi', 'network')}${btn('模拟接入或断开电源', 'charge')}</div>`);
  }
}

function availableName(name, space) {
  const occupied = value => state.files.some(item => item.space === space && isVisible(item) && item.name.toLocaleLowerCase() === value.toLocaleLowerCase());
  if (!occupied(name)) return name;
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let index = 2;
  while (occupied(base + ' (' + index + ')' + ext)) index++;
  return base + ' (' + index + ')' + ext;
}
function restoreFile(id) {
  const file = fileById(id);
  if (!file || !state.deleted.includes(id)) return;
  file.name = availableName(file.name, file.space);
  state.deleted = state.deleted.filter(item => item !== id);
}
function fieldError(element, message) {
  const error = element.querySelector('.form-error');
  error.textContent = message;
  error.hidden = false;
}

function submitForm(element) {
  const data = new FormData(element);
  const get = name => String(data.get(name) || '').trim();
  const [id, value] = element.dataset.form.split(':');
  switch (id) {
    case 'manual':
      if (!state.network || !state.service || !['192.168.1.24', '192.168.1.24:8787', 'unispace'].includes(get('host').toLowerCase())) return fieldError(element, '未找到电脑。检查 Wi-Fi 与地址，也可输入示例 192.168.1.24。');
      closeModal(); return operate('findHost');
    case 'code':
      if (!state.network || !state.service) return fieldError(element, '电脑当前无法连接，请检查家庭 Wi-Fi 和服务状态。');
      if (get('code').replace(/\s/g, '') !== '482619') return fieldError(element, '配对码不正确，请核对电脑上显示的六位数字。');
      connect(); goPhone('files'); return flash(`已连接${host}`);
    case 'revoke': state.pair = 'revoked'; return finish('已撤销 Pixel 8 的信任');
    case 'addMount': {
      const name = get('name');
      if (!name || !get('path')) return fieldError(element, '请输入名称和电脑目录。');
      if (['我的空间', '共享空间', ...state.mounts.map(mount => mount.name)].includes(name)) return fieldError(element, '这个显示名称已被使用。');
      state.mounts.push({id: `new${++uid}`, name, path: get('path'), readOnly: data.has('readOnly')});
      goDesk('mounts'); return flash('已添加共享文件夹');
    }
    case 'removeMount': {
      const mount = state.mounts.find(item => item.id === value);
      if (state.space === 'mount:' + mount.id) { state.space = '我的空间'; state.folder = ''; state.query = ''; resetSelection(); }
      state.mounts = state.mounts.filter(item => item.id !== value);
      return finish('已停止共享，原文件保留');
    }
    case 'addMember':
      if (!get('name') || !get('account')) return fieldError(element, '请输入显示名称和用户名。');
      if (state.members.some(member => member.account === get('account'))) return fieldError(element, '这个用户名已被使用。');
      state.members.push({name: get('name'), account: get('account'), role: '家庭成员'});
      goDesk('members'); return flash('已添加家庭成员');
    case 'permission': state.mounts.forEach(mount => { state.permission[`${value}:${mount.id}`] = get(mount.id); }); return finish('已更新访问权限');
    case 'retention': state.retention = get('retention'); return finish('已保存保留时间');
    case 'wizard':
      if (state.wizard === 1) { if (!get('root')) return fieldError(element, '请选择数据目录。'); state.root = get('root'); }
      if (state.wizard === 2) { if (get('password') !== get('confirm')) return fieldError(element, '两次输入的密码不一致。'); if (!get('admin')) return fieldError(element, '请输入管理员用户名。'); state.admin = get('admin'); }
      if (state.wizard === 3) state.setupShared = get('shared');
      if (state.wizard < 4) { state.wizard++; return showWizard(); }
      state.startOnBoot = data.has('startup');
      if (state.setupShared && !state.mounts.some(mount => mount.path === state.setupShared)) state.mounts.push({id: `new${++uid}`, name: state.setupShared.split(/[\\/]/).filter(Boolean).at(-1) || '向导共享目录', path: state.setupShared, readOnly: true});
      goDesk('overview'); return flash('主机设置已完成');
    case 'newFolder': {
      const name = get('name');
      const space = state.folder || state.space;
      if (isReadOnly(state.space)) return fieldError(element, '此空间为只读。');
      if (!name) return fieldError(element, '请输入文件夹名称。');
      if (state.files.some(file => file.name.toLocaleLowerCase() === name.toLocaleLowerCase() && file.space === space && !state.deleted.includes(file.id))) return fieldError(element, '同一位置已有这个名称。');
      state.files.unshift({id: `new${++uid}`, name, space, type: 'folder', size: '', modified: Date.now()});
      return finish('已新建文件夹');
    }
    case 'rename': {
      const file = state.files.find(item => item.id === value);
      const name = get('name');
      if (isReadOnly(fileLocation(file).root)) return fieldError(element, '此空间为只读。');
      if (!name) return fieldError(element, '请输入文件名称。');
      if (state.files.some(item => item.id !== value && item.space === file.space && item.name.toLocaleLowerCase() === name.toLocaleLowerCase() && !state.deleted.includes(item.id))) return fieldError(element, '同一位置已有这个名称。');
      file.name = name; file.modified = Date.now(); return finish('名称已保存');
    }
    case 'share':
      state.share = {url: 'http://192.168.1.24:8787/s/Q7P2AK3H', expires: get('expires'), pass: data.has('pass'), download: data.has('download')};
      return openModal('shareLink', '分享已创建', `<p class="dialog-copy">示例链接仅供评审。正式分享仅在同一 Wi-Fi 可用。<br>有效期：${state.share.expires}　${state.share.download ? '可下载' : '仅查看'}${state.share.pass ? '　提取码：2048' : ''}</p>${field('局域网链接', `<input readonly value="${state.share.url}">`)}<div class="dialog-actions">${btn('复制链接', 'copy:share', 'primary', 'copy')}</div>`);
    case 'backupSettings':
      state.backupSource = get('source'); state.backupTarget = get('target'); state.wifiOnly = data.has('wifi');
      state.chargeOnly = data.has('charging'); state.newOnly = data.has('newOnly'); state.videos = data.has('videos');
      state.backupConfigured = true;
      if (['running', 'waiting'].includes(state.backup)) state.backup = evaluateBackup();
      return finish('已保存备份设置');
    case 'cancelTask': state.tasks.find(task => task.id === value).status = 'cancelled'; return finish('已取消传输');
    case 'transferSettings': state.parallel = get('parallel'); state.limit = get('limit'); return finish('已保存传输设置');
    case 'general': state.theme = get('theme'); return finish('已记录主题偏好');
  }
}

document.addEventListener('click', event => {
  const target = event.target.closest('button');
  if (!target) return;
  if (target.dataset.view) {
    view = target.dataset.view;
    closeModal();
    render();
    return;
  }
  if (target.dataset.act) operate(target.dataset.act);
});
document.addEventListener('submit', event => {
  if (!event.target.matches('form[data-form]')) return;
  event.preventDefault();
  submitForm(event.target);
});
document.addEventListener('change', event => {
  const {name, value} = event.target;
  if (!['space', 'sort'].includes(name)) return;
  state[name] = value;
  if (name === 'space') { state.folder = ''; state.query = ''; resetSelection(); }
  render({preserve: true});
  app.querySelector('select[name="' + name + '"]')?.focus({preventScroll: true});
});
document.addEventListener('input', event => {
  if (!event.target.matches('[data-search]') || event.isComposing) return;
  updateSearch(event.target);
});
document.addEventListener('compositionend', event => {
  if (event.target.matches('[data-search]')) updateSearch(event.target);
});
function updateSearch(input) {
  state.query = input.value.trim();
  resetSelection();
  const files = visibleFiles();
  const results = app.querySelector('#file-results');
  results.toggleAttribute('data-searching', Boolean(state.query));
  results.innerHTML = fileResults(files);
  document.querySelector('#announcement').textContent = '找到 ' + files.length + ' 项';
}

setInterval(() => {
  if (state.pair === 'pending') {
    if (!secondsLeft()) { state.pair = 'timeout'; render({preserve: true}); }
    else document.querySelectorAll('[data-countdown]').forEach(node => { node.textContent = secondsLeft(); });
  }
}, 250);
setInterval(() => {
  if (state.backup !== 'running') return;
  state.saved = Math.min(1320, state.saved + 3);
  if (state.saved === 1320) state.backup = 'done';
  if (!dialog.open && view === 'phone' && state.phone === 'backup') render({preserve: true});
}, 2200);
setInterval(() => {
  const running = state.tasks.filter(task => task.status === 'running');
  if (!running.length) return;
  let filesChanged = false;
  running.forEach(task => {
    if (!state.network || !state.service) { task.status = 'failed'; return; }
    task.progress = Math.min(100, task.progress + 5);
    if (task.progress === 100) {
      task.status = 'done';
      const destination = task.destination;
      if (destination && (!destination.root.startsWith('mount:') || mounts().some(mount => mount.key === destination.root))) {
        const parent = fileById(destination.parent);
        const space = parent && !isVisible(parent) ? destination.root : destination.parent;
        const name = availableName(task.name, space);
        state.files.push({id: 'new' + ++uid, name, space, type: destination.type, size: '1.2 MB', modified: Date.now()});
        filesChanged = true;
      }
    }
  });
  if (!dialog.open && (view === 'desktop' ? state.desktop : state.phone) === 'transfers') render({preserve: true});
  const results = app.querySelector('#file-results');
  if (filesChanged && results && !results.contains(document.activeElement) && !state.selecting) results.innerHTML = fileResults();
}, 3000);

document.querySelector('#scenario-button').insertAdjacentHTML('afterbegin', icon('play'));
setLensMap();
bindAmbientSheen();
render();
