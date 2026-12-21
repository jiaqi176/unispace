import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Button, ErrorMessage } from './ui';

type Device = { id: string; name: string; location: string; controlUrl: string };
type CastDevice = { id: string; name: string; kind: string; ip: string; port: number };

export function DlnaPanel({ mountId, path, title }: { mountId: string; path: string; title?: string }) {
 const [devices, setDevices] = useState<Device[]>([]);
 const [castDevices, setCastDevices] = useState<CastDevice[]>([]);
 const [selected, setSelected] = useState<Device | null>(null);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const [playing, setPlaying] = useState(false);

 const discover = async () => {
  setBusy(true);
  setError('');
  try {
   const [found, cast] = await Promise.all([
    invoke<Device[]>('discover_dlna'),
    invoke<CastDevice[]>('discover_cast_devices').catch(() => [] as CastDevice[]),
   ]);
   setDevices(found);
   setCastDevices(cast);
   if (!found.length && !cast.length) setError('未发现可投放的设备，请确认电视与电脑在同一局域网，且电视已开启投屏/DLNA 功能。');
  } catch (e) {
   setError(String(e));
  } finally {
   setBusy(false);
  }
 };

 useEffect(() => { void discover(); }, []);

 const cast = async () => {
  if (!selected) return;
  setBusy(true);
  setError('');
  try {
   const url = await invoke<string>('cast_mint', { mountId, path });
   await invoke('dlna_control', { device: selected, action: 'set_uri', uri: url, title: title ?? path.split('/').pop() });
   setPlaying(true);
  } catch (e) {
   setError(String(e));
  } finally {
   setBusy(false);
  }
 };

 const control = async (action: string) => {
  if (!selected) return;
  setBusy(true);
  setError('');
  try {
   await invoke('dlna_control', { device: selected, action });
   setPlaying(action === 'play');
  } catch (e) {
   setError(String(e));
  } finally {
   setBusy(false);
  }
 };

 return (
  <div className="mt-4 space-y-3 rounded-xl border border-border bg-muted/30 p-3">
   <div className="flex items-center justify-between">
    <p className="text-sm font-semibold">投屏到电视</p>
    <Button size="sm" variant="outline" disabled={busy} onClick={() => void discover()}>{busy ? '正在搜索…' : '搜索设备'}</Button>
   </div>
   {error && <ErrorMessage error={error} />}
   {devices.length > 0 && (
    <div className="flex flex-wrap gap-2">
     {devices.map((device) => (
      <Button key={device.id} size="sm" variant={selected?.id === device.id ? 'default' : 'outline'} onClick={() => setSelected(device)}>{device.name}</Button>
     ))}
    </div>
   )}
   {castDevices.length > 0 && (
    <p className="text-xs text-muted-foreground">
     检测到投屏设备：{castDevices.map((device) => device.name).join('、')}（该设备使用系统投屏协议，暂不支持直接投放文件，可在电视上打开"多屏互动/媒体中心"后重新搜索）
    </p>
   )}
   {selected && (
    <div className="flex flex-wrap gap-2">
     <Button size="sm" disabled={busy} onClick={() => void cast()}>投放当前媒体</Button>
     <Button size="sm" variant="outline" disabled={busy || !playing} onClick={() => void control('pause')}>暂停</Button>
     <Button size="sm" variant="outline" disabled={busy || playing} onClick={() => void control('play')}>播放</Button>
     <Button size="sm" variant="outline" disabled={busy} onClick={() => void control('stop')}>停止</Button>
    </div>
   )}
  </div>
 );
}
