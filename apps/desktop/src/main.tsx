import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isTauri, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import { easeOut, PageEntrance } from './motion'
import { Minus, Square, X } from 'lucide-react'
import { SidebarLink } from './nav-icons'
import { Badge, Button, Dialog, ErrorMessage, Hint, Page } from './ui'
import { Activity, Backups, Devices, Members, Network, Overview, Services, Settings, Spaces, Transfers, useAction } from './pages'
import { states, useHost, type Pairing, type Request, type Snapshot } from './host'
import Files from './files'
import Setup from './setup'
import { useUpdater } from './update'
import './styles.css'

const sections = [
  ['工作空间', [['/', '概览', 'house'], ['/files', '文件', 'folder'], ['/transfers', '传输', 'download'], ['/backups', '相册备份', 'images']]],
  ['主机管理', [['/spaces', '共享文件夹', 'folderOpen'], ['/members', '家庭成员', 'users'], ['/devices', '设备', 'smartphone'], ['/services', '对外服务', 'globe'], ['/activity', '活动记录', 'history'], ['/settings', '设置', 'settings']]],
] as const
// 侧栏顺序即导航顺序：用于判断页面切换方向，决定入场滑入的方向。
const routeOrder: readonly string[] = sections.flatMap(([, links]) => links.map(([url]) => url))

function WindowBar({ host }: { host?: Snapshot }) {
  const [error, setError] = useState<unknown>(null)
  const run = (fn: (window: ReturnType<typeof getCurrentWindow>) => Promise<void>) => {
    setError(null); void fn(getCurrentWindow()).catch(setError)
  }
  return <><header data-tauri-drag-region className="window-bar"><div data-tauri-drag-region className="flex flex-wrap items-center gap-2"><strong data-tauri-drag-region>UniSpace</strong><span data-tauri-drag-region className="text-xs text-muted-foreground">家庭云空间</span>{host?.configured && <Badge tone={host.status === 'running' ? 'success' : 'neutral'} dot>{states[host.status] || host.status}</Badge>}</div><div className="flex gap-1" role="group" aria-label="窗口控制"><Button size="icon" variant="ghost" aria-label="最小化" onClick={() => run(w => w.minimize())}><Minus /></Button><Button size="icon" variant="ghost" aria-label="切换最大化" onClick={() => run(w => w.toggleMaximize())}><Square /></Button><Button size="icon" variant="ghost" aria-label="关闭窗口" onClick={() => run(w => w.close())}><X /></Button></div></header>{error != null && <ErrorMessage error={error} />}</>
}
function HostShell({ host }: { host: Snapshot }) {
  const { pathname } = useLocation()
  const main = useRef<HTMLElement>(null)
  const positions = useRef(new Map<string, number>())
  const scrollContext = useRef<HTMLDivElement>(null)
  const showScrollContext = (top: number) => {
    if (scrollContext.current) scrollContext.current.dataset.scrolled = String(top > 8)
  }
  // 记录上一次的路径，用于计算页面切换方向；渲染时仍是旧值，提交后更新。
  const previousPath = useRef(pathname)
  useEffect(() => { previousPath.current = pathname }, [pathname])
  const direction = useMemo(() => {
    const delta = routeOrder.indexOf(pathname) - routeOrder.indexOf(previousPath.current)
    return delta > 0 ? 1 : -1
  }, [pathname])
  useLayoutEffect(() => {
    const element = main.current
    if (!element) return
    element.scrollTop = positions.current.get(pathname) ?? 0
    showScrollContext(element.scrollTop)
  }, [pathname])
  const [showPair, setShowPair] = useState(false)
  const pairTrigger = useRef<HTMLElement | null>(null)
  const openPair = () => { pairTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; setShowPair(true) }
  const [requestId, setRequestId] = useState<string | null>(null)
  const [dismissed, setDismissed] = useState<string[]>([])
  const [decisionNotice, setDecisionNotice] = useState('')
  const pending = useHost<Request[]>('pending_pairing_requests', { poll: 1000 })
  const pair = useHost<Pairing>('pairing_state', { poll: 2000 })
  const decision = useAction()
  const current = pending.data?.find(r => r.id === requestId) ?? pending.data?.find(r => !dismissed.includes(r.id))
  const closeRequest = (id: string) => { setDismissed(ids => [...ids, id]); setRequestId(null); decision.reset() }
  const submitDecision = (request: Request, allow: boolean) => {
    setDecisionNotice('')
    decision.mutate({ command: 'decide_pairing', args: { id: request.id, allow } }, {
      onSuccess: () => {
        setDecisionNotice(allow ? `已允许「${request.name}」连接。` : `已拒绝「${request.name}」连接。`)
        closeRequest(request.id)
      },
    })
  }
  return <div className="flex min-h-0 flex-1">
    <nav className="workspace-sidebar" aria-label="主机管理">{sections.map(([section, links]) => <div className="space-y-1" key={section}><p className="hidden px-2.5 py-1 text-xs font-medium text-muted-foreground md:block">{section}</p>{links.map(([url, label, icon]) => <SidebarLink key={url} to={url} label={label} icon={icon} />)}</div>)}</nav>
    <div className="workspace-scroll-frame">
    <div ref={scrollContext} className="workspace-scroll-edge" aria-hidden="true" />
    <main ref={main} className="workspace-main" onScroll={event => {
      const top = event.currentTarget.scrollTop
      positions.current.set(pathname, top)
      showScrollContext(top)
    }}>
    <AnimatePresence>
      {decisionNotice && <motion.div key="decision" className="mb-4" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18, ease: easeOut }}>
        <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-4 py-2" role="status">{decisionNotice}<Button variant="ghost" size="sm" onClick={() => setDecisionNotice('')}>关闭</Button></div>
      </motion.div>}
    </AnimatePresence>
    {decision.isError && decision.variables?.args?.id !== current?.id && <ErrorMessage error={decision.error} />}
    <PageEntrance key={pathname} direction={direction}><Routes>
      <Route path="/" element={<Overview host={host} onPair={openPair} />} /><Route path="/files" element={<Files />} /><Route path="/transfers" element={<Transfers />} /><Route path="/backups" element={<Backups />} /><Route path="/spaces" element={<Spaces />} /><Route path="/members" element={<Members />} />
      <Route path="/devices" element={<Devices host={host} onPair={openPair} decide={id => { decision.reset(); setRequestId(id) }} />} /><Route path="/services" element={<Services host={host} />} /><Route path="/activity" element={<Activity />} /><Route path="/settings" element={<SettingsRoute host={host} />} /><Route path="*" element={<Navigate replace to="/" />} />
    </Routes></PageEntrance></main></div>
    {showPair && <Dialog title="配对信息" returnFocus={() => pairTrigger.current} onClose={() => setShowPair(false)}>{pair.isError && <ErrorMessage error={pair.error} retry={() => void pair.refetch()} />}{pair.isPending && <Hint>正在读取配对码…</Hint>}<Network host={host} pairing={pair.data} /></Dialog>}
    {!showPair && current && <Dialog title="设备请求连接" description={`${current.name} 请求连接这台电脑。${current.ip} · 剩余 ${current.seconds} 秒`} busy={decision.isPending} onClose={() => closeRequest(current.id)}>
      {decision.isError && decision.variables?.args?.id === current.id && <ErrorMessage error={decision.error} />}
      {decision.isPending && <p className="mb-3 text-sm text-muted-foreground" role="status">正在提交授权结果…</p>}
      <div className="flex justify-end gap-2">{[false, true].map(allow => <Button key={String(allow)} disabled={decision.isPending} variant={allow ? 'default' : 'outline'} onClick={() => submitDecision(current, allow)}>{allow ? '允许连接' : '拒绝'}</Button>)}</div>
    </Dialog>}
  </div>
}

function SettingsRoute({ host }: { host: Snapshot }) {
  return <Settings host={host} onUpdate={() => window.dispatchEvent(new Event('unispace:check-update'))} />
}
function App() {
  const snapshot = useHost<Snapshot>('snapshot', { poll: 2000 })
  const { dialog, check } = useUpdater()
  const started = useRef(false)
  const [notice, setNotice] = useState('')
  const client = useQueryClient()
  useEffect(() => {
    const request = () => { void check(false) }
    window.addEventListener('unispace:check-update', request)
    const remove = listen('update-check-requested', request)
    void remove.catch(() => {})
    if (!started.current) { started.current = true; void check(true) }
    return () => { window.removeEventListener('unispace:check-update', request); void remove.then(clean => clean()).catch(() => {}) }
  }, [check])
  return <div className="app-window flex h-dvh flex-col overflow-hidden"><div className="ambient" aria-hidden="true"><span className="b3" /></div><WindowBar host={snapshot.data} />
    <AnimatePresence>
      {notice && <motion.div key="notice" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.18, ease: easeOut }}>
        <div className="flex items-center justify-between gap-2 border-b border-border bg-card px-4 py-2" role="status">{notice}<Button variant="ghost" size="sm" onClick={() => setNotice('')}>关闭</Button></div>
      </motion.div>}
    </AnimatePresence>
    {snapshot.data?.configured ? <HostShell host={snapshot.data} /> : <main className="flex-1 overflow-auto p-6">{snapshot.data ? <Setup host={snapshot.data} complete={message => { setNotice(message); void client.invalidateQueries({ queryKey: ['host'] }) }} /> : snapshot.isError ? <Page title="主机状态不可用"><ErrorMessage error={snapshot.error} retry={() => void snapshot.refetch()} /></Page> : <Hint>正在读取主机状态…</Hint>}</main>}
    {dialog}
  </div>
}
const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 1000 } } })
const desktop = isTauri()
if (desktop) {
  const report = (error: boolean, message: string) => {
    void invoke('report_ui_log', { error, message: message.slice(0, 512) }).catch(() => {})
  }
  window.addEventListener('error', () => report(true, 'Unhandled desktop UI error'))
  window.addEventListener('unhandledrejection', () => report(true, 'Unhandled desktop UI rejection'))
  report(false, 'UniSpace Windows UI started')
}
createRoot(document.getElementById('root')!).render(desktop ? <QueryClientProvider client={client}><HashRouter><MotionConfig reducedMotion="user"><App /></MotionConfig></HashRouter></QueryClientProvider> : <main className="p-6"><Page title="UniSpace"><Hint>请使用 Windows 版 UniSpace 打开主机界面。</Hint></Page></main>)
