import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { Button, Dialog, ErrorMessage, Hint } from './ui'

type Info = { currentVersion: string; version: string; notes: string }
type Progress = { version: string; stage: 'downloading' | 'verifying' | 'preparing' | 'installing'; downloadedBytes: number; totalBytes: number | null }
const stages = { downloading: '正在下载更新…', verifying: '正在验证更新签名…', preparing: '正在暂停主机服务…', installing: '正在启动安装程序…' }
export function useUpdater() {
  const running = useRef(false)
  const [open, setOpen] = useState(false)
  const [info, setInfo] = useState<Info | null>(null)
  const [phase, setPhase] = useState<'idle' | 'checking' | 'installing' | 'installed'>('idle')
  const [error, setError] = useState<unknown>(null)
  const [progress, setProgress] = useState<Progress | null>(null)
  useEffect(() => {
    const remove = listen<Progress>('update-install-progress', ({ payload }) => setProgress(payload))
    void remove.catch(() => {})
    return () => { void remove.then(clean => clean()).catch(() => {}) }
  }, [])
  const check = useCallback(async (startup: boolean) => {
    if (running.current) { if (!startup) setOpen(true); return }
    running.current = true
    setPhase('checking'); setError(null); setInfo(null); setProgress(null)
    if (!startup) setOpen(true)
    try {
      const result = await invoke<Info | null>('check_for_update', { startup })
      setInfo(result)
      if (result) setOpen(true)
    } catch (e) { if (!startup) setError(e) }
    finally { setPhase('idle'); running.current = false }
  }, [])
  async function install() {
    if (!info || running.current) return
    running.current = true
    setPhase('installing'); setError(null); setProgress(null)
    try { await invoke('install_update', { version: info.version }); setPhase('installed') }
    catch (e) { setError(e); setPhase('idle') }
    finally { running.current = false }
  }
  const busy = phase === 'checking' || phase === 'installing'
  const visibleProgress = progress?.version === info?.version ? progress : null
  const percent = visibleProgress?.totalBytes ? Math.min(100, Math.floor(100 * visibleProgress.downloadedBytes / visibleProgress.totalBytes)) : null
  return { check, dialog: open ? <Dialog title="UniSpace 更新" onClose={() => setOpen(false)} busy={busy}>
    {phase === 'checking' ? <Hint>正在检查更新…</Hint> : <>
      {info && <><p className="font-semibold">新版本 {info.version} <span className="font-normal text-muted-foreground">（当前 {info.currentVersion}）</span></p><Hint>请先完成正在进行的文件传输和备份。安装前会暂停主机服务并退出应用。</Hint>{info.notes && <p className="mb-3 max-h-48 overflow-auto text-sm whitespace-pre-wrap break-words">{info.notes}</p>}</>}
      {error != null && <ErrorMessage error={error} />}
      {phase === 'installing' && <div role="status"><Hint>{visibleProgress ? stages[visibleProgress.stage] : stages.downloading} {percent != null ? `${percent}%` : ''}</Hint>{percent != null && <progress aria-label="更新下载进度" className="w-full accent-primary" value={percent} max={100} />}</div>}
      {phase === 'installed' && <Hint>已启动安装程序，请按安装程序提示完成更新。</Hint>}
      {!info && error == null && <Hint>当前已是最新版本。</Hint>}
      {!busy && <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={() => setOpen(false)}>{info && phase !== 'installed' ? '稍后' : '关闭'}</Button>{info && phase !== 'installed' && <Button onClick={() => void install()}>{error ? '重试安装' : '下载并安装'}</Button>}{error != null && <Button variant="outline" onClick={() => void check(false)}>重新检查</Button>}</div>}
    </>}
  </Dialog> : null }
}
