import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { DlnaPanel } from './dlna';
import { Button, ErrorMessage } from './ui';

type Source = { id: string; url: string };

export function MediaPreview({ mountId, path, kind }: { mountId: string; path: string; kind: 'image' | 'video' }) {
  const [source, setSource] = useState<Source>();
  const [error, setError] = useState('');
  const [fallbackError, setFallbackError] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [photoSize, setPhotoSize] = useState<{ width: number; height: number }>();
  const [castOpen, setCastOpen] = useState(false);
  const name = path.split('/').at(-1) ?? path;
  const image = kind === 'image';

  useEffect(() => {
    let disposed = false;
    let opened: Source | undefined;
    const release = (id: string) => void invoke('desktop_media_close', { id }).catch(() => undefined);
    void invoke<Source>('desktop_media_open', { mountId, path }).then(value => {
      if (disposed) release(value.id);
      else { opened = value; setSource(value); }
    }).catch(reason => { if (!disposed) { setError(String(reason)); setLoading(false); } });
    return () => { disposed = true; if (opened) release(opened.id); };
  }, [attempt, mountId, path]);

  function retry() {
    setError(''); setFallbackError(''); setSource(undefined); setLoading(true);
    setAttempt(value => value + 1);
  }

  function reveal() {
    if (!source) return;
    setFallbackError('');
    void invoke('desktop_media_reveal', { id: source.id }).catch(reason => setFallbackError(String(reason)));
  }

  return <div className="space-y-3">
    <div className="relative grid h-[62vh] min-h-40 place-items-center overflow-hidden rounded-md bg-black text-white">
      {source && !error && (image ?
        <div className="size-full min-h-0 min-w-0 overflow-auto" tabIndex={zoom > 1 ? 0 : undefined} data-photo-scroll={zoom > 1 ? '' : undefined} aria-label="照片查看区域">
          <div className="grid grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center" style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%` }}>
            <img src={source.url} alt={name} draggable={false} className="max-h-full max-w-full object-contain" style={photoSize ? { width: photoSize.width * zoom, height: photoSize.height * zoom } : undefined}
              onLoad={({ currentTarget }) => { setPhotoSize({ width: currentTarget.naturalWidth, height: currentTarget.naturalHeight }); setLoading(false); }}
              onDoubleClick={() => setZoom(value => value > 1 ? 1 : 2)} onError={() => { setLoading(false); setError('无法显示这张照片。'); }} />
          </div>
        </div> :
        <video src={source.url} aria-label={name} controls playsInline preload="metadata" className="size-full object-contain"
          onLoadedMetadata={() => setLoading(false)} onWaiting={() => setLoading(true)} onCanPlay={() => setLoading(false)}
          onError={() => { setLoading(false); setError('无法播放此视频。请重试，或在资源管理器中找到文件，用其他播放器打开。'); }} />)}
      {loading && <p className="pointer-events-none absolute top-3 rounded bg-black/80 px-3 py-1 text-sm" role="status">{image ? '正在读取照片…' : '正在加载视频…'}</p>}
      {error && <div className="m-4"><ErrorMessage error={error} retry={retry} /></div>}
    </div>
    <div className="flex flex-wrap items-center justify-end gap-2">
      {image && <>
        <Button variant="outline" size="sm" disabled={loading || !!error || zoom <= 1} onClick={() => setZoom(value => Math.max(1, value - 0.5))}>缩小</Button>
        <Button variant="outline" size="sm" disabled={loading || !!error || zoom >= 3} onClick={() => setZoom(value => Math.min(3, value + 0.5))}>放大</Button>
        <Button variant="outline" size="sm" disabled={zoom === 1} onClick={() => setZoom(1)}>适应窗口</Button>
      </>}
      <Button variant="outline" size="sm" disabled={!source} onClick={reveal}>在资源管理器中查看</Button>
      <Button variant="outline" size="sm" onClick={() => setCastOpen(value => !value)}>{castOpen ? '收起投屏' : '投屏到电视'}</Button>
    </div>
    {fallbackError && <ErrorMessage error={fallbackError} />}
    <DlnaPanel mountId={mountId} path={path} title={name} open={castOpen} />
  </div>;
}
