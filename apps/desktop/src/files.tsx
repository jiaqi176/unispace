import { useEffect, useRef, useState, type ComponentProps, type FormEvent, type MouseEvent } from 'react';
import { MediaPreview } from './media-preview';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invoke } from '@tauri-apps/api/core';
import { AnimatePresence, motion } from 'motion/react';
import { Button, Dialog, ErrorMessage, Input, Page, Select } from './ui';
import { easeOut, Fade, Reveal } from './motion';
import { DlnaPanel } from './dlna';
import { AnimatedHoverIcon, type AnimatedIconName } from './animated-icon';

type Sort = 'mtime' | 'name';
type View = { mountId: string; path: string; sort: Sort; grid: boolean; trash: boolean; page: number; query: string };
type Mount = { id: string; name: string; perm: 'rw' | 'ro'; available: boolean };
type Entry = { name: string; kind: string; size: number; mtime: number; relativePath?: string };
type Listing = { items: Entry[]; total?: number; truncated?: boolean };
type TrashEntry = { id: string; mountId: string; path: string };
type FilePreview =
  | { kind: 'image' | 'text'; content: string }
  | { kind: 'video'; poster?: string | null }
  | { kind: 'large' | 'unsupported' };
type Modal = { kind: 'preview' | 'mkdir' | 'edit'; mountId: string; path: string; entryKind?: string };
type FileChange =
  | { action: 'mkdir' | 'rename'; mountId: string; path: string; name: string }
  | { action: 'delete'; mountId: string; path: string }
  | { action: 'restore'; id: string; undo?: boolean };
type Notice = { text: string; expires: number; undoId?: string; error?: unknown };

const PAGE_SIZE = 200;
const filesKey = ['files'] as const;
const mountsKey = [...filesKey, 'mounts'] as const;
const entriesKey = [...filesKey, 'entries'] as const;
const trashKey = [...filesKey, 'trash'] as const;
const previewKey = [...filesKey, 'preview'] as const;
const fileCall = <T,>(action: string, input: Record<string, unknown> = {}) =>
  invoke<T>('file_action', { action, input });

// The shell unmounts inactive pages. Keep navigation and view preferences for this session.
let retainedView: View = { mountId: 'personal', path: '', sort: 'mtime', grid: false, trash: false, page: 1, query: '' };
let retainedNotice: Notice | null = null;

const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const nameOrder = new Intl.Collator('zh-CN', { sensitivity: 'base' });
const basename = (path: string) => path.split('/').at(-1) ?? path;
const sizeLabel = (item: Entry) => {
  if (item.kind === 'dir') return '文件夹';
  const unit = ['', 'K', 'M', 'G', 'T'];
  let amount = item.size;
  let index = 0;
  while (amount >= 1024 && index < unit.length - 1) {
    amount /= 1024;
    index += 1;
  }
  return `${index ? amount.toFixed(amount < 10 ? 1 : 0) : amount} ${unit[index]}B`;
};

const iconPaths = {
  folder: 'M3 18a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7L9 3H5a2 2 0 0 0-2 2Z',
  image: 'M4 4h16v16H4z M8 9h.01 M4 17l5-5 3 3 3-4 5 6',
  video: 'M3 5h13v14H3z M16 10l5-3v10l-5-3',
  file: 'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6',
  search: 'M15.5 15.5 21 21 M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
  refresh: 'M20 7v5h-5 M4 17v-5h5 M5.5 7a7 7 0 0 1 11.6-1L20 12 M4 12l2.9 6a7 7 0 0 0 11.6-1',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 10v6 M14 10v6',
  grid: 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z',
  list: 'M9 6h11 M9 12h11 M9 18h11 M4 6h.01 M4 12h.01 M4 18h.01',
  more: 'M5 12h.01 M12 12h.01 M19 12h.01',
  plus: 'M5 12h14 M12 5v14',
  chevron: 'm9 6 6 6-6 6',
} as const;

function Icon({ name, className = 'size-4' }: { name: keyof typeof iconPaths; className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={iconPaths[name]} /></svg>;
}

// 操作按钮的动态图标：悬停/聚焦播放一次 useAnimations 动画，
// 素材未加载或系统减少动态效果时回退到静态 SVG。
const actionIconMap: Partial<Record<keyof typeof iconPaths, AnimatedIconName>> = {
  refresh: 'refresh',
  trash: 'trash',
  plus: 'folderPlus',
  grid: 'box',
  list: 'inbox',
};
function ActionIcon({ name, className }: { name: keyof typeof iconPaths; className?: string }) {
  const animated = actionIconMap[name];
  if (!animated) return <Icon name={name} className={className} />;
  return <AnimatedHoverIcon name={animated} size={16} fallback={<Icon name={name} className={className} />} />;
}

function FileSymbol({ kind, render }: { kind: string; render?: ComponentProps<typeof AnimatedHoverIcon>['render'] }) {
  const name = kind === 'dir' ? 'folder' : kind === 'image' || kind === 'video' ? kind : 'file';
  const tint = kind === 'dir' ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground';
  return <AnimatedHoverIcon name={name === 'file' ? 'fileText' : name === 'image' ? 'image' : name === 'video' ? 'video' : 'folder'} size={36} className={`rounded-md ${tint}`}
    fallback={<Icon name={name} className="size-[18px] [grid-area:1/1]" />} render={render} />;
}

function Preview({ mountId, path }: { mountId: string; path: string }) {
  const [imageFailed, setImageFailed] = useState(false);
  const [castOpen, setCastOpen] = useState(false);
  const result = useQuery({
    queryKey: [...previewKey, mountId, path],
    queryFn: () => fileCall<FilePreview>('preview', { mountId, path }),
    retry: false,
    gcTime: 0,
  });
  if (result.isPending) return <p role="status" className="py-6 text-sm text-muted-foreground">正在读取预览…</p>;
  if (result.isError) return <ErrorMessage error={result.error} retry={() => void result.refetch()} />;
  const preview = result.data;
  const source = preview.kind === 'image' ? preview.content : preview.kind === 'video' ? preview.poster : null;
  if (imageFailed && preview.kind !== 'video') return <p role="alert" className="py-6 text-sm">无法显示预览。</p>;
  if (source || preview.kind === 'video') return (
    <figure className="space-y-2">
      {(preview.kind === 'image' || preview.kind === 'video') && (
        <div className="flex items-center justify-end">
          <Button size="sm" variant="outline" onClick={() => setCastOpen((open) => !open)}>
            {castOpen ? '收起投屏' : '投屏到电视'}
          </Button>
        </div>
      )}
      {source && !imageFailed && <img src={source} alt={basename(path)} className="mx-auto max-h-[60vh] max-w-full rounded-md object-contain" onError={() => setImageFailed(true)} />}
      {imageFailed && <p role="status" className="py-6 text-sm text-muted-foreground">无法生成视频封面。</p>}
      {preview.kind === 'video' && <figcaption className="text-center text-sm text-muted-foreground">视频封面</figcaption>}
      {(preview.kind === 'image' || preview.kind === 'video') && <DlnaPanel mountId={mountId} path={path} title={basename(path)} open={castOpen} />}
    </figure>
  );
  if (preview.kind === 'text') return <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap wrap-anywhere rounded-md bg-muted p-3 text-sm" tabIndex={0}>{preview.content}</pre>;
  if (preview.kind === 'large') {
    const extension = (basename(path).split('.').at(-1) ?? '').toLowerCase();
    const isImage = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'].includes(extension);
    return <p className="py-6 text-sm text-muted-foreground">{isImage ? '图片较大，已省略预览，可在列表中下载后查看。' : '文件较大，已省略预览，可在列表中下载后查看。'}</p>;
  }
  return <p className="py-6 text-sm text-muted-foreground">此文件格式暂不支持预览。</p>;
}

const sortOptions = [['mtime', '修改时间'], ['name', '名称顺序']] as const;
const listColumns = 'grid-cols-[minmax(0,1fr)_2.25rem] sm:grid-cols-[minmax(0,1fr)_5.5rem_8rem_2.25rem]';

export default function Files() {
  const [view, setView] = useState(() => retainedView);
  const [settledQuery, setSettledQuery] = useState(() => retainedView.query.trim());
  const [modal, setModal] = useState<Modal | null>(null);
  const [name, setName] = useState('');
  const [notice, setNotice] = useState(() => retainedNotice && retainedNotice.expires > Date.now() ? retainedNotice : null);
  const [refreshing, setRefreshing] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const searchField = useRef<HTMLInputElement | null>(null);
  const panelHeading = useRef<HTMLHeadingElement | null>(null);
  const client = useQueryClient();

  function updateView(patch: Partial<View>) {
    retainedView = { ...retainedView, ...patch };
    setView(retainedView);
  }

  function announce(next: Notice | null) {
    retainedNotice = next;
    setNotice(next);
  }

  useEffect(() => {
    const timer = window.setTimeout(() => setSettledQuery(view.query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [view.query]);

  const mounts = useQuery({ queryKey: mountsKey, queryFn: () => fileCall<Mount[]>('mounts'), enabled: !view.trash, retry: false });
  const selected = mounts.data?.find((mount) => mount.id === view.mountId) ?? mounts.data?.[0];
  const mountId = selected?.id;
  const path = mountId === view.mountId ? view.path : '';
  const requestedQuery = view.query.trim();
  const waitingForSearch = requestedQuery !== settledQuery;
  const searching = Boolean(requestedQuery);
  const writable = selected?.perm === 'rw' && selected.available;

  useEffect(() => {
    if (mountId && mountId !== view.mountId) updateView({ mountId, path: '', page: 1, query: '' });
  }, [mountId, view.mountId]);

  const listing = useQuery({
    queryKey: [...entriesKey, mountId, ...(searching ? ['search', requestedQuery] : ['list', path, view.sort, view.page])],
    queryFn: () => searching
      ? fileCall<Listing>('search', { mountId, q: requestedQuery })
      : fileCall<Listing>('list', { mountId, path, sort: view.sort, order: view.sort === 'mtime' ? 'desc' : 'asc', page: view.page }),
    enabled: Boolean(mountId) && mountId === view.mountId && !view.trash && !waitingForSearch,
    retry: false,
  });
  const trash = useQuery({ queryKey: trashKey, queryFn: () => fileCall<TrashEntry[]>('trash'), enabled: view.trash, retry: false });
  const lastPage = Math.max(1, Math.ceil((listing.data?.total ?? 0) / PAGE_SIZE));
  const correctingPage = !searching && Boolean(listing.data) && view.page > lastPage;

  useEffect(() => {
    if (!view.trash && correctingPage) updateView({ page: lastPage });
  }, [correctingPage, lastPage, view.trash]);

  function closeModal(preferSearch = false) {
    const opener = trigger.current;
    trigger.current = null;
    setModal(null);
    window.requestAnimationFrame(() => {
      if (!preferSearch && opener?.isConnected) opener.focus();
      else if (searchField.current) searchField.current.focus();
      else panelHeading.current?.focus();
    });
  }

  const change = useMutation({
    retry: false,
    mutationFn: async (change: FileChange) => {
      if (change.action === 'restore') return fileCall<unknown>('restore', { id: change.id });
      const { action, mountId, path } = change;
      if (action === 'delete') return fileCall<{ ids: string[] }>('delete', { mountId, paths: [path] });
      const { name } = change;
      return fileCall<unknown>(action, { mountId, path, ...(action === 'rename' ? { newName: name } : { name }) });
    },
    onSuccess: (result, change) => {
      void client.invalidateQueries({ queryKey: entriesKey });
      void client.invalidateQueries({ queryKey: previewKey });
      if (change.action === 'delete' || change.action === 'restore') void client.invalidateQueries({ queryKey: trashKey });
      if (change.action !== 'restore') closeModal(true);
      if (change.action === 'delete') {
        const undoId = (result as { ids: string[] }).ids[0];
        announce({ text: '已移到回收站', undoId, expires: Date.now() + 8000 });
      } else {
        const text = change.action === 'restore' ? '已恢复' : change.action === 'mkdir' ? '已新建文件夹' : '已重命名';
        announce({ text, expires: Date.now() + 4500 });
        if (change.action === 'restore') panelHeading.current?.focus();
      }
    },
    onError: (error, change) => {
      if (change.action === 'restore') announce({ text: '恢复失败', error, undoId: change.undo ? change.id : undefined, expires: Date.now() + 8000 });
    },
  });

  useEffect(() => {
    if (!notice || (change.isPending && change.variables?.action === 'restore')) return;
    const timer = window.setTimeout(() => {
      if (retainedNotice === notice) retainedNotice = null;
      setNotice((current) => current === notice ? null : current);
    }, Math.max(0, notice.expires - Date.now()));
    return () => window.clearTimeout(timer);
  }, [notice, change.isPending, change.variables]);

  function openModal(kind: Modal['kind'], path: string, event: MouseEvent<HTMLButtonElement>, entryKind?: string) {
    if (!mountId || change.isPending) return;
    change.reset();
    trigger.current = event.currentTarget;
    setName(kind === 'edit' ? basename(path) : '');
    setModal({ kind, mountId, path, entryKind });
  }

  function openFolder(path: string) {
    setSettledQuery('');
    updateView({ path, page: 1, query: '' });
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!modal || modal.kind === 'preview' || change.isPending || !name.trim()) return;
    change.mutate({ action: modal.kind === 'mkdir' ? 'mkdir' : 'rename', mountId: modal.mountId, path: modal.path, name: name.trim() });
  }

  async function refresh() {
    if (refreshing || waitingForSearch) return;
    setRefreshing(true);
    try {
      const results = view.trash ? [await trash.refetch()] : await Promise.all([
        mounts.refetch(),
        ...(mountId === view.mountId ? [listing.refetch()] : []),
      ]);
      if (results.every((result) => result.isSuccess) && !retainedNotice?.undoId) announce({ text: '已刷新', expires: Date.now() + 4500 });
    } finally {
      setRefreshing(false);
    }
  }

  const items = listing.data?.items ?? [];

  // The search command returns name-ordered results; only directory listings accept sort arguments.
  const displayedItems = searching ? [...items].sort((a, b) =>
    (view.sort === 'mtime' ? b.mtime - a.mtime : 0) || nameOrder.compare(a.name, b.name) || nameOrder.compare(a.relativePath ?? '', b.relativePath ?? ''),
  ) : items;
  const mediaKind = modal?.entryKind === 'image' || modal?.entryKind === 'video' ? modal.entryKind : undefined;
  const photos = mediaKind === 'image' ? displayedItems.filter(item => item.kind === 'image').map(item => item.relativePath ?? [path, item.name].filter(Boolean).join('/')) : [];
  const photoIndex = modal ? photos.indexOf(modal.path) : -1;
  const previousPhoto = photoIndex > 0 ? photos[photoIndex - 1] : undefined;
  const nextPhoto = photoIndex >= 0 ? photos[photoIndex + 1] : undefined;
  const switchPhoto = (target: string | undefined) => { if (modal && target) setModal({ ...modal, path: target }); };
  const crumbs = [selected?.name ?? '空间', ...(path ? path.split('/') : [])];
  const readError = view.trash ? trash.error : mounts.error ?? (waitingForSearch ? null : listing.error);
  const pending = view.trash ? trash.isPending : mounts.isPending || (Boolean(mountId) && (listing.isPending || correctingPage || waitingForSearch));
  const editing = modal?.kind === 'edit';
  const restoringId = change.isPending && change.variables?.action === 'restore' ? change.variables.id : undefined;

  return (
    <Page title="文件" description="浏览个人文件与家人共享的目录。" actions={<>
      <Button type="button" variant="outline" onClick={() => void refresh()} disabled={refreshing || (!view.trash && waitingForSearch)} aria-busy={refreshing}><ActionIcon name="refresh" />{refreshing ? '正在刷新…' : '刷新'}</Button>
      <Button type="button" variant="outline" onClick={() => updateView({ trash: !view.trash })}><ActionIcon name="trash" />{view.trash ? '返回文件' : '回收站'}</Button>
    </>}>
      <section className="min-w-0 overflow-hidden rounded-xl border border-border bg-card text-card-foreground" aria-labelledby="files-content-heading">
        {view.trash ? (
          <div className="border-b border-border px-4 py-3"><h2 ref={panelHeading} tabIndex={-1} className="text-sm font-semibold" id="files-content-heading">回收站</h2></div>
        ) : (
          <>
            <h2 ref={panelHeading} tabIndex={-1} className="sr-only" id="files-content-heading">文件列表</h2>
            <div className="flex flex-wrap items-center gap-2 border-b border-border p-3 sm:px-4">
              <Select label="空间" value={mountId ?? ''} options={mounts.data?.map(({ id, name }) => [id, name] as const) ?? []} disabled={!mounts.data?.length} onChange={(nextMountId) => {
                setSettledQuery('');
                updateView({ mountId: nextMountId, path: '', query: '', page: 1 });
              }} />
              <div className="relative min-w-36 flex-1 sm:max-w-sm">
                <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input ref={searchField} type="search" maxLength={128} value={view.query} aria-label="搜索文件" placeholder="搜索当前空间" className="pl-9" disabled={!selected} onChange={(event) => updateView({ query: event.currentTarget.value, page: 1 })} />
              </div>
              {writable && !searching && <Button type="button" className="sm:ml-auto" onClick={(event) => openModal('mkdir', path, event)} disabled={change.isPending}><ActionIcon name="plus" />新建文件夹</Button>}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 sm:px-4">
              {selected && <nav aria-label="当前位置" className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5">
                {crumbs.map((crumb, index) => {
                  const current = index === crumbs.length - 1;
                  return <span className="flex min-w-0 items-center" key={index}>
                    {index > 0 && <Icon name="chevron" className="size-3 text-muted-foreground" />}
                    <Button type="button" size="sm" variant="ghost" className="min-w-0 max-w-56" title={crumb} aria-current={current ? 'location' : undefined} onClick={() => openFolder(crumbs.slice(1, index + 1).join('/'))}><span className={`truncate ${current ? 'font-semibold' : 'text-muted-foreground'}`}>{crumb}</span></Button>
                  </span>;
                })}
              </nav>}
              <div className="ml-auto flex shrink-0 items-center gap-2">
                <Select label="排序" value={view.sort} options={sortOptions} onChange={(sort) => updateView({ sort: sort === 'name' ? 'name' : 'mtime', page: 1 })} />
                <Button type="button" variant="outline" size="icon" aria-label="网格视图" aria-pressed={view.grid} title={view.grid ? '切换到列表视图' : '切换到网格视图'} onClick={() => updateView({ grid: !view.grid })}><ActionIcon name={view.grid ? 'list' : 'grid'} /></Button>
              </div>
            </div>
            {selected && (!selected.available || selected.perm === 'ro' || searching) && <p className="border-b border-border px-4 py-2 text-sm text-muted-foreground">{!selected.available ? '此空间当前不可用。' : [selected.perm === 'ro' && '只读空间', searching && '正在搜索整个空间'].filter(Boolean).join(' · ')}</p>}
          </>
        )}

        <div aria-busy={pending || refreshing}>
          {readError != null ? <div className="p-4"><ErrorMessage error={readError} retry={() => void (view.trash ? trash.refetch() : mounts.isError ? mounts.refetch() : listing.refetch())} /></div>
            : pending ? <Fade duration={0.2}><p role="status" className="px-4 py-10 text-center text-sm text-muted-foreground">{view.trash ? '正在读取回收站…' : searching ? '正在搜索文件…' : '正在读取文件…'}</p></Fade>
              : view.trash ? (
                trash.data?.length ? <ul className="divide-y divide-border">
                  {trash.data.map((item) => <li key={item.id} className="flex items-center gap-3 px-4 py-2.5">
                    <FileSymbol kind="file" />
                    <div className="min-w-0 flex-1 text-sm"><p className="truncate font-medium" title={item.path}>{item.path}</p><p className="truncate text-muted-foreground">{mounts.data?.find((mount) => mount.id === item.mountId)?.name ?? '回收站'}</p></div>
                    <Button type="button" variant="outline" size="sm" disabled={change.isPending} onClick={() => change.mutate({ action: 'restore', id: item.id })}>{restoringId === item.id ? '正在恢复…' : '恢复'}</Button>
                  </li>)}
                </ul> : <Fade><p className="px-4 py-10 text-center text-sm text-muted-foreground">回收站为空。</p></Fade>
              ) : !selected ? <Fade><p className="px-4 py-10 text-center text-sm text-muted-foreground">暂无可用空间。</p></Fade>
                : displayedItems.length === 0 ? (
                  <Fade>
                    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-sm">
                      <Icon name={searching ? 'search' : 'folder'} className="size-7 text-muted-foreground" />
                      <p className="font-medium">{searching ? '未找到匹配的文件。' : '此文件夹为空。'}</p>
                      {searching ? <p className="text-muted-foreground">试试其他文件名，或切换空间。</p> : writable && <p className="text-muted-foreground">可以在这里新建文件夹。</p>}
                    </div>
                  </Fade>
                ) : (
                  <>
                    {!view.grid && <div aria-hidden="true" className={`hidden ${listColumns} items-center gap-3 border-b border-border bg-muted/50 px-4 py-2 text-xs font-medium text-muted-foreground sm:grid`}><span>名称</span><span>大小</span><span>修改时间</span></div>}
                    <ul className={view.grid ? 'grid grid-cols-[repeat(auto-fill,minmax(min(15rem,100%),1fr))] gap-2 p-3 sm:p-4' : 'divide-y divide-border'}>
                      {displayedItems.map((item) => {
                        const location = item.relativePath ?? [path, item.name].filter(Boolean).join('/');
                        const size = sizeLabel(item);
                        const subtitle = item.relativePath && item.relativePath !== item.name ? item.relativePath : size;
                        return <FileSymbol key={location} kind={item.kind} render={(iconEvents, icon) => (
                          <li {...iconEvents} className={view.grid ? 'flex min-w-0 items-start gap-1 rounded-lg border border-border p-2 hover:bg-muted/50' : `grid ${listColumns} min-w-0 items-center gap-3 px-4 py-1.5 hover:bg-muted/50`}>
                            <button type="button" className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-md text-left outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60" disabled={change.isPending} onClick={(event) => item.kind === 'dir' ? openFolder(location) : openModal('preview', location, event, item.kind)}>
                              {icon}
                              <span className="min-w-0"><span className="block truncate text-sm font-medium" title={item.name}>{item.name}</span><span className={`block truncate text-xs text-muted-foreground ${view.grid || searching ? '' : 'sm:hidden'}`} title={subtitle}>{subtitle}</span></span>
                            </button>
                            {!view.grid && <><span className="hidden text-xs text-muted-foreground sm:block">{size}</span><time className="hidden text-xs text-muted-foreground sm:block" dateTime={item.mtime ? new Date(item.mtime).toISOString() : undefined}>{item.mtime ? dateFormat.format(item.mtime) : '—'}</time></>}
                            {writable && <Button type="button" variant="ghost" size="icon" aria-label={`${item.name}的更多操作`} title="更多操作" disabled={change.isPending} onClick={(event) => openModal('edit', location, event)}><Icon name="more" /></Button>}
                          </li>
                        )} />;
                      })}
                    </ul>
                  </>
                )}
          {!view.trash && !readError && !pending && listing.data?.truncated && <Fade><p role="status" className="border-t border-border px-4 py-3 text-sm text-muted-foreground">仅显示部分结果，请缩小搜索范围。</p></Fade>}
          {!view.trash && !searching && !readError && !pending && lastPage > 1 && <Fade><nav aria-label="文件分页" className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3">
            <span className="mr-auto text-sm text-muted-foreground">第 {view.page} / {lastPage} 页</span>
            <Button type="button" variant="outline" size="sm" disabled={view.page <= 1} onClick={() => updateView({ page: view.page - 1 })}>上一页</Button>
            <Button type="button" variant="outline" size="sm" disabled={view.page >= lastPage} onClick={() => updateView({ page: view.page + 1 })}>下一页</Button>
          </nav></Fade>}
        </div>
      </section>

      <AnimatePresence>
        {notice && <motion.div key="notice" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.18, ease: easeOut }} className="fixed right-4 bottom-4 z-40 max-w-[calc(100%-2rem)] space-y-2 rounded-lg border border-border bg-card p-3 text-sm text-card-foreground shadow-lg">
          <div className="flex items-center gap-3"><p role="status">{notice.text}</p>{notice.undoId && <Button type="button" variant="outline" size="sm" disabled={change.isPending} onClick={() => notice.undoId && change.mutate({ action: 'restore', id: notice.undoId, undo: true })}>{restoringId === notice.undoId ? '正在恢复…' : notice.error ? '重试撤销' : '撤销'}</Button>}</div>
          {notice.error != null && <ErrorMessage error={notice.error} />}
        </motion.div>}
      </AnimatePresence>

      {modal && <Dialog wide={!!mediaKind} onKeyDown={event => {
        if (mediaKind !== 'image' || event.defaultPrevented || (event.target instanceof HTMLElement && event.target.closest('[data-photo-scroll]'))) return;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault(); switchPhoto(event.key === 'ArrowLeft' ? previousPhoto : nextPhoto);
        }
      }} title={modal.kind === 'preview' ? basename(modal.path) : editing ? '文件操作' : '新建文件夹'} description={editing ? modal.path : undefined} onClose={() => { if (!change.isPending) closeModal(); }} busy={modal.kind !== 'preview' && change.isPending}>
        {modal.kind === 'preview' ? mediaKind ? <div>
          {mediaKind === 'image' && <div className="mb-2 flex items-center justify-between gap-2" tabIndex={0} aria-label="用左右方向键切换照片">
            <Button size="sm" variant="outline" disabled={!previousPhoto} onClick={() => switchPhoto(previousPhoto)}>上一张</Button>
            <span className="text-sm text-muted-foreground" aria-live="polite">{photoIndex >= 0 && `${photoIndex + 1} / ${photos.length}`}</span>
            <Button size="sm" variant="outline" disabled={!nextPhoto} onClick={() => switchPhoto(nextPhoto)}>下一张</Button>
          </div>}
          <MediaPreview key={`${modal.mountId}:${modal.path}`} mountId={modal.mountId} path={modal.path} kind={mediaKind} />
        </div> : <Preview key={`${modal.mountId}:${modal.path}`} mountId={modal.mountId} path={modal.path} /> : (
          <form className="space-y-3" onSubmit={save}>
            <div className="space-y-1.5">
              <label htmlFor="file-edit-name" className="block text-sm font-medium">名称</label>
              <Input id="file-edit-name" value={name} autoFocus maxLength={255} required disabled={change.isPending} onChange={(event) => { if (change.isError) change.reset(); setName(event.currentTarget.value); }} />
            </div>
            {change.isError && <ErrorMessage error={change.error} />}
            <div className="flex flex-wrap items-center justify-end gap-2">
              {editing && <Button type="button" variant="destructive" className="mr-auto" disabled={change.isPending} onClick={() => change.mutate({ action: 'delete', mountId: modal.mountId, path: modal.path })}>{change.isPending && change.variables?.action === 'delete' ? '正在移到回收站…' : '移到回收站'}</Button>}
              <Button type="button" variant="outline" disabled={change.isPending} onClick={() => closeModal()}>取消</Button>
              <Button type="submit" disabled={!name.trim() || change.isPending}>{change.isPending && change.variables?.action !== 'delete' ? '正在保存…' : editing ? '重命名' : '新建文件夹'}</Button>
            </div>
          </form>
        )}
      </Dialog>}
    </Page>
  );
}
