'use strict';

const fileState = { mountId: 'personal', path: '', sort: 'mtime', grid: false, trash: false, page: 1, query: '', scrollTop: 0 };
const fileCall = (action, input = {}) => invoke('file_action', { action, input });
let fileRead = 0;
let fileSearchTimer;

const fileGlyph = item => item.kind === 'dir' ? 'folder' : item.kind === 'image' ? 'photo' : item.kind === 'video' ? 'film' : 'doc';
const fileClass = item => item.kind === 'dir' ? 'folder' : item.kind === 'image' ? 'photo' : item.kind === 'video' ? 'video' : 'doc';
const fileSizeLabel = item => item.kind === 'dir' ? '文件夹' : humanSize(item.size);
const fileDateLabel = value => value ? new Date(value).toLocaleString('zh-CN', {month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit'}) : '—';

function filePanel() {
  return `<div class="page">${pageHead('文件', '浏览个人文件与家人共享的目录。', `<button type="button" class="btn" data-file="refresh">${icon('refresh')}刷新</button><button type="button" class="btn" data-file="trash">${icon('trash')}回收站</button>`)}
    <section class="file-workspace">
      <div class="file-toolbar">
        <div class="workspace-controls">
          <label class="space-select">${icon('folder')}<span class="sr-only">空间</span><select id="file-space" aria-label="空间"></select></label>
          <label class="file-search">${icon('search')}<span class="sr-only">搜索文件</span><input id="file-search" type="search" maxlength="128" placeholder="搜索当前空间" aria-label="搜索文件"></label>
          <div class="file-actions toolbar"><button type="button" class="btn primary" data-file="mkdir">${icon('plus')}新建文件夹</button></div>
        </div>
      </div>
      <div class="location-bar">
        <nav id="file-crumbs" class="breadcrumbs" aria-label="当前位置"></nav>
        <div class="toolbar file-tools">
          <label class="sort-select"><span class="sr-only">排序</span><select id="file-sort" aria-label="排序"><option value="mtime">修改时间</option><option value="name">名称顺序</option></select></label>
          <div class="view-toggle" aria-label="文件视图">
            <button type="button" class="icon-btn quiet" data-file="grid" aria-label="网格视图" title="网格视图" aria-pressed="false">${icon('dashboard')}</button>
          </div>
        </div>
      </div>
      <p class="permission-note" id="file-permission"></p>
      <section id="file-entries" aria-live="polite"></section>
    </section>
  </div>`;
}

function refreshFilePanel() {
  app.querySelector('#file-sort').value = fileState.sort;
  app.querySelector('#file-search').value = fileState.query;
  const scrollTop = fileState.scrollTop;
  renderFiles().then(() => { if (app.querySelector('#file-entries')) app.scrollTop = scrollTop; });
}

function leaveFilePanel() {
  if (activePage === 'files') fileState.scrollTop = app.scrollTop;
}

async function renderFiles() {
  const target = app.querySelector('#file-entries');
  if (!target) return;
  clearTimeout(fileSearchTimer);
  const seq = ++fileRead;
  const live = () => target.isConnected && seq === fileRead;
  const query = app.querySelector('#file-search').value.trim();
  const {path, sort, grid, trash, page} = fileState;
  app.querySelector('[data-file=trash]').innerHTML = `${icon('trash')}${trash ? '返回文件' : '回收站'}`;
  app.querySelector('.file-toolbar').hidden = trash;
  app.querySelector('.location-bar').hidden = trash;
  const gridButton = app.querySelector('[data-file=grid]');
  gridButton.innerHTML = icon(grid ? 'list' : 'dashboard');
  gridButton.setAttribute('aria-label', grid ? '列表视图' : '网格视图');
  gridButton.title = grid ? '列表视图' : '网格视图';
  gridButton.setAttribute('aria-pressed', String(grid));
  app.querySelector('#file-permission').textContent = '';
  target.setAttribute('aria-busy', 'true');
  target.className = 'file-table';
  target.innerHTML = `<p class="empty" role="status">${trash ? '正在读取回收站…' : '正在读取文件…'}</p>`;
  try {
    if (trash) {
      const entries = await fileCall('trash');
      if (!live()) return;
      target.className = 'file-table trash-table';
      target.innerHTML = entries.map(item => `<div class="file-item"><span class="file-symbol doc">${icon('doc')}</span><div class="file-copy"><strong>${escape(item.path)}</strong><small>回收站</small></div><button type="button" class="btn mini-btn" data-file="restore" data-id="${escape(item.id)}">恢复</button></div>`).join('') || '<p class="empty">回收站为空。</p>';
      return true;
    }
    const select = app.querySelector('#file-space');
    if (!select.options.length) {
      const mounts = await fileCall('mounts');
      if (!live()) return;
      for (const space of mounts) {
        const option = new Option(space.name, space.id);
        option.dataset.perm = space.perm;
        select.add(option);
      }
      select.value = fileState.mountId;
      if (!select.value) {
        select.selectedIndex = 0;
        fileState.path = '';
      }
      fileState.mountId = select.value;
    }
    if (!select.value) {
      target.className = 'file-table';
      target.innerHTML = '<p class="empty">暂无可用空间。</p>';
      return true;
    }
    const space = select.selectedOptions[0];
    if (!space) {
      target.className = 'file-table';
      target.innerHTML = '<p class="empty">暂无可用空间。</p>';
      return true;
    }
    const writable = space.dataset.perm === 'rw';
    app.querySelector('[data-file=mkdir]').hidden = !writable || Boolean(query);
    app.querySelector('#file-permission').textContent = writable ? '' : '只读空间 · 可浏览和下载';
    const parts = fileState.path ? fileState.path.split('/') : [];
    const crumbNames = [space.text, ...parts];
    app.querySelector('#file-crumbs').innerHTML = crumbNames.map((name, index) => `${index ? icon('chevron') : ''}<button type="button" class="${index === crumbNames.length - 1 ? 'current' : ''}" data-file="folder" data-path="${escape(parts.slice(0, index).join('/'))}">${escape(name)}</button>`).join('');
    const result = await fileCall(query ? 'search' : 'list', { mountId: space.value, path, sort, order: sort === 'mtime' ? 'desc' : 'asc', page, q:query });
    if (!live()) return;
    const lastPage = Math.max(1, Math.ceil(result.total / 200));
    if (!query && page > lastPage) {
      fileState.page = lastPage;
      return renderFiles();
    }
    target.className = grid ? 'file-grid' : 'file-table';
    target.toggleAttribute('data-searching', Boolean(query));
    const itemsHtml = result.items.map(item => {
      const location = item.relativePath ?? [path,item.name].filter(Boolean).join('/');
      const dir = item.kind === 'dir';
      const attr = ' data-path="' + escape(location) + '"';
      const subtitle = item.relativePath && item.relativePath !== item.name ? item.relativePath : fileSizeLabel(item);
      return `<div class="file-item"><button type="button" class="file-open" data-file="${dir ? 'folder' : 'preview'}"${attr}><span class="file-symbol ${fileClass(item)}">${icon(fileGlyph(item))}</span><span class="file-copy"><strong>${escape(item.name)}</strong><small>${escape(subtitle)}</small></span></button><span class="file-size">${escape(fileSizeLabel(item))}</span><time class="file-date" datetime="${item.mtime ? new Date(item.mtime).toISOString() : ''}">${escape(fileDateLabel(item.mtime))}</time>${writable ? `<button type="button" class="icon-btn quiet" data-file="menu"${attr} aria-label="${escape(item.name)}的更多操作" title="更多操作">${icon('dots')}</button>` : ''}</div>`;
    }).join('');
    const head = grid ? '' : '<div class="file-table-head" aria-hidden="true"><span>名称</span><span>大小</span><span>修改时间</span><span></span></div>';
    const emptyHint = query ? '试试其他文件名，或切换空间。' : writable ? '可以在这里新建文件夹。' : '';
    target.innerHTML = (result.items.length ? head + itemsHtml : '') || `<div class="file-empty"><span class="tile-icon">${icon(query ? 'search' : 'folder')}</span><strong>${query ? '未找到匹配的文件。' : '此文件夹为空。'}</strong>${emptyHint ? `<p class="muted">${emptyHint}</p>` : ''}</div>`;
    if (result.truncated) target.insertAdjacentHTML('beforeend', '<p class="empty">仅显示部分结果，请缩小搜索范围。</p>');
    if (!query && (page > 1 || page * 200 < result.total)) {
      target.insertAdjacentHTML('beforeend', `<div class="file-pages"><button type="button" class="btn mini-btn" data-file="prev" ${page === 1 ? 'disabled' : ''}>上一页</button><button type="button" class="btn mini-btn" data-file="next" ${page * 200 >= result.total ? 'disabled' : ''}>下一页</button></div>`);
    }
    return true;
  } catch (error) {
    if (live()) {
      target.className = 'file-table';
      target.innerHTML = `<div class="file-empty"><strong>无法读取${trash ? '回收站' : '文件'}</strong><p role="alert">${escape(String(error))}</p><button type="button" class="btn" data-file="retry">重试</button></div>`;
    }
  } finally {
    if (live()) target.setAttribute('aria-busy', 'false');
  }
}

function fileDialog(title, trigger) {
  const dialog = document.querySelector('#file-dialog');
  dialog.querySelector('h2').textContent = title;
  const body = dialog.querySelector('.preview-body');
  body.replaceChildren();
  dialog.addEventListener('close', () => {
    if (trigger.isConnected) trigger.focus();
    else app.querySelector('#file-search')?.focus();
  }, { once: true });
  return { dialog, body };
}

async function previewFile(path, trigger) {
  const mountId = fileState.mountId;
  const name = path.split('/').at(-1);
  const {dialog, body} = fileDialog(name, trigger);
  const loading = document.createElement('p');
  loading.className = 'muted';
  loading.setAttribute('role', 'status');
  loading.textContent = '正在读取预览…';
  body.append(loading);
  dialog.showModal();
  try {
    const preview = await fileCall('preview', {mountId,path});
    if (!dialog.open || !body.contains(loading)) return;
    if ((preview.kind === 'image' && preview.content) || (preview.kind === 'video' && preview.poster)) {
      const image = document.createElement('img');
      image.alt = name;
      image.addEventListener('error', () => { if (body.contains(image)) body.textContent = '无法显示预览。'; });
      image.src = preview.kind === 'image' ? preview.content : preview.poster;
      body.replaceChildren(image);
      if (preview.kind === 'video') {
        const caption = document.createElement('p');
        caption.className = 'muted preview-caption';
        caption.textContent = '视频封面';
        body.append(caption);
      }
    } else if (preview.kind === 'text') {
      const text = document.createElement('pre');
      text.textContent = preview.content;
      body.replaceChildren(text);
    } else {
      body.textContent = preview.kind === 'video' ? '无法生成视频封面。' :
        preview.kind === 'large' ? '文件超过预览大小限制。' : '此文件格式暂不支持预览。';
    }
  } catch (error) {
    if (!dialog.open || !body.contains(loading)) return;
    loading.setAttribute('role', 'alert');
    loading.textContent = error instanceof Error ? error.message : String(error);
  }
}

function editFile(path, trigger) {
  const {dialog, body} = fileDialog(path ? '文件操作' : '新建文件夹', trigger);
  const field = document.createElement('input');
  field.setAttribute('aria-label', '名称');
  field.className = 'field-input';
  field.maxLength = 255;
  field.value = path ? path.split('/').at(-1) : '';
  const form = document.createElement('form');
  const error = document.createElement('p');
  error.className = 'form-error';
  error.setAttribute('role', 'alert');
  error.id = 'file-form-error';
  field.setAttribute('aria-describedby', 'file-form-error');
  const save = document.createElement('button');
  save.className = 'btn primary';
  save.textContent = path ? '重命名' : '新建文件夹';
  form.append(field, save, error);
  body.append(form);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const name = field.value.trim();
    if (!name || save.disabled) return;
    save.disabled = true;
    try {
      await fileCall(path ? 'rename' : 'mkdir', {mountId:fileState.mountId, path:path ?? fileState.path, name, newName:name});
      dialog.close();
      await renderFiles();
      app.querySelector('#file-search')?.focus();
    } catch (message) { error.textContent = String(message); }
    finally { save.disabled = false; }
  });
  if (path) {
    const remove = document.createElement('button');
    remove.className = 'btn danger';
    remove.textContent = '移到回收站';
    remove.addEventListener('click', async () => {
      remove.disabled = true;
      try {
        const {ids} = await fileCall('delete', {mountId:fileState.mountId, paths:[path]});
        dialog.close();
        showFeedback('已移到回收站');
        const undo = document.createElement('button');
        undo.textContent = '撤销';
        undo.addEventListener('click', async () => {
          undo.disabled = true;
          try { await fileCall('restore', {id:ids[0]}); showFeedback('已恢复'); await renderFiles(); }
          catch (message) { showFeedback(String(message)); }
        });
        feedback.append(' ', undo);
        clearTimeout(feedbackTimer);
        feedbackTimer = setTimeout(() => feedback.replaceChildren(), 5000);
        await renderFiles();
        app.querySelector('#file-search')?.focus();
      } catch (message) { error.textContent = String(message); }
      finally { remove.disabled = false; }
    });
    body.append(remove);
  }
  dialog.showModal();
  field.focus();
}

app.addEventListener('input', event => {
  if (event.target.id !== 'file-search') return;
  fileState.query = event.target.value;
  fileState.page = 1;
  ++fileRead;
  app.querySelectorAll('#file-entries button').forEach(button => { button.disabled = true; });
  clearTimeout(fileSearchTimer);
  fileSearchTimer = setTimeout(renderFiles, 250);
});
app.addEventListener('change', event => {
  if (event.target.id === 'file-space') {
    fileState.mountId = event.target.value;
    fileState.path = '';
    app.querySelector('#file-search').value = '';
    fileState.query = '';
  } else if (event.target.id === 'file-sort') fileState.sort = event.target.value;
  else return;
  fileState.page = 1;
  renderFiles();
});
app.addEventListener('click', async event => {
  const button = event.target.closest('[data-file]');
  if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true') return;
  const {file, path, id} = button.dataset;
  try {
    if (file === 'refresh') {
      button.setAttribute('aria-disabled', 'true');
      button.lastChild.textContent = '正在刷新…';
      try {
        if (await renderFiles()) showFeedback('已刷新');
      } finally {
        button.removeAttribute('aria-disabled');
        button.lastChild.textContent = '刷新';
      }
      return;
    } else if (file === 'retry') { await renderFiles(); return; }
    else if (file === 'folder') {
      fileState.path = path;
      fileState.page = 1;
      app.querySelector('#file-search').value = '';
      fileState.query = '';
    } else if (file === 'grid') fileState.grid = !fileState.grid;
    else if (file === 'trash') fileState.trash = !fileState.trash;
    else if (file === 'next' || file === 'prev') fileState.page += file === 'next' ? 1 : -1;
    else if (file === 'restore') {
      button.disabled = true;
      await fileCall('restore',{id});
    } else if (file === 'mkdir' || file === 'menu') { editFile(path, button); return; }
    else if (file === 'preview') {
      await previewFile(path, button);
      return;
    }
    await renderFiles();
  } catch (error) { showFeedback(String(error)); }
  finally { button.disabled = false; }
});
