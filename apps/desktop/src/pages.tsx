import { useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { invoke } from '@tauri-apps/api/core'
import { NavLink } from 'react-router-dom'
import { ArrowRight, Check, Copy, Smartphone } from 'lucide-react'
import { Fade, OperationProgress, Reveal, Stagger, StaggerItem } from './motion'
import { Badge, Button, Checkbox, Dialog, ErrorMessage, Hint, Input, Page, Panel, Row, Select } from './ui'
import { DirectoryField } from './setup'
import { address, code, size, states, time, useHost, type Audit, type Backup, type Device, type Member, type Pairing, type Permission, type PermissionMount, type Protocols, type Snapshot, type Space, type Upload } from './host'

export function useAction() {
  const client = useQueryClient()
  return useMutation({ mutationFn: ({ command, args }: { command: string; args?: Record<string, unknown> }) => invoke(command, args), onSuccess: () => client.invalidateQueries({ queryKey: ['host'] }) })
}
const errorOf = (value: { isError: boolean; error: unknown; refetch: () => unknown }) => value.isError ? <ErrorMessage error={value.error} retry={() => void value.refetch()} /> : null
const transferStates: Record<string, string> = { queued: '等待手机继续', running: '接收中', paused: '已暂停', host_paused: '电脑已暂停', done: '已完成' }
const recentDevices = (items: Device[] = []) => items.flatMap(device => {
  const stamp = device.connectedAt || device.lastSeen
  return stamp ? [{ ...device, stamp }] : []
}).sort((a, b) => b.stamp - a.stamp)

export function Network({ host, pairing }: { host: Snapshot; pairing?: Pairing }) {
  const ip = address(host)
  const origin = ip && host.port ? `${ip}:${host.port}` : null
  const [copied, setCopied] = useState(false)
  const copy = useMutation({ mutationFn: () => invoke('copy_address'), onSuccess: () => setCopied(true) })
  return <Panel title="局域网连接" actions={<Badge tone={origin ? 'info' : 'neutral'} dot>{origin ? '可用' : '不可用'}</Badge>}>
    {origin ? <div className="flex flex-wrap items-center gap-4 pt-2">{host.qrUrl && <img className="size-20 rounded-lg bg-white p-1" src={host.qrUrl} alt="局域网连通性检查二维码" />}<div className="flex-1">{pairing && <p className="text-2xl font-bold tracking-widest tabular-nums">{code(pairing.code)}</p>}<p className="font-mono text-sm">{origin}</p><Hint>{pairing ? '让手机与电脑连接到同一 Wi-Fi，再输入六位配对码。' : '可从同一 Wi-Fi 打开地址检查连通性。'}</Hint></div><Button variant="outline" disabled={copy.isPending} onClick={() => copy.mutate()}><Copy />复制连接地址</Button></div> : <Hint>请确认服务已启动，并连接家庭网络。</Hint>}
    {copied && <p className="py-2 text-sm" role="status">已复制局域网地址</p>}{copy.isError && <ErrorMessage error={copy.error} />}
  </Panel>
}
export function Overview({ host, onPair }: { host: Snapshot; onPair: () => void }) {
  const pairing = useHost<Pairing>('pairing_state', { poll: 2000 })
  const action = useAction()
  const online = pairing.data?.devices.filter(d => d.online).length
  const recent = recentDevices(pairing.data?.devices).slice(0, 3)
  const disk = host.disk && host.disk.total > 0 ? host.disk : null
  const used = disk ? Math.max(0, disk.total - disk.free) : 0
  return <Page title="概览" actions={<Button variant="outline" disabled={action.isPending} onClick={() => action.mutate({ command: 'toggle_service' })}>{action.isPending ? '正在更新…' : host.port ? '暂停服务' : '恢复服务'}</Button>}>
    {host.problem && <ErrorMessage error={host.problem} />}{action.isError && <ErrorMessage error={action.error} />}{errorOf(pairing)}
    {disk && disk.free / disk.total < .1 && <p role="status" className="rounded-xl bg-warning-surface px-4 py-3 text-sm text-warning">磁盘可用空间不足 10%，仅剩 {size(disk.free)}。</p>}
    <Reveal as="section" className="overview-hero grid items-stretch gap-5 rounded-panel p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(12rem,34%)] lg:p-6" aria-labelledby="overview-host">
      <div className="flex min-w-0 flex-col justify-center">
        <p className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><span aria-hidden="true" className={`size-1.5 rounded-full ${host.status === 'running' ? 'bg-success' : host.status === 'error' ? 'bg-destructive' : 'bg-warning'}`} />{states[host.status] || host.status}</p>
        <h2 id="overview-host" className="display-heading mt-2 text-2xl [overflow-wrap:anywhere] lg:text-3xl">{host.name}</h2>
        <p className="mt-1.5 text-sm text-muted-foreground">为家人保存文件和相册的主机</p>
        <dl className="mt-5 grid grid-cols-[repeat(auto-fit,minmax(6.25rem,1fr))] gap-x-3 gap-y-2 border-t border-border pt-3">{[['局域网地址', address(host) || '—'], ['在线设备', online === undefined ? '—' : `${online} 台`], ['可用空间', disk ? size(disk.free) : '—']].map(([label, value]) => <div key={label} className="flex min-w-0 flex-col-reverse gap-0.5"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-sm font-semibold tabular-nums [overflow-wrap:anywhere]">{value}</dd></div>)}</dl>
      </div>
      <aside className="overview-inset flex min-w-0 flex-col items-start justify-center gap-2 rounded-control p-4">
        <span className="grid size-9 place-items-center rounded-xl bg-primary/10 text-primary ring-1 ring-inset ring-primary/25"><Smartphone size={19} strokeWidth={1.65} aria-hidden="true" /></span>
        <h3 className="font-semibold">连接新设备</h3><p className="text-sm leading-5 text-muted-foreground">让手机和电脑连接到同一 Wi-Fi。</p>
        <Button className="mt-1" onClick={onPair}>查看配对信息 <ArrowRight aria-hidden="true" /></Button>
      </aside>
    </Reveal>
    <div className="grid gap-4 lg:grid-cols-2">
      <Reveal delay={0.05}><Panel title="主机存储" actions={<NavLink className="overview-action" to="/spaces">管理文件夹</NavLink>}>
        {disk ? <div className="space-y-2">
          <p className="flex flex-wrap items-baseline gap-x-2 tabular-nums"><strong className="text-2xl font-semibold tracking-tight">{size(used)}</strong><span className="text-xs text-muted-foreground">/ {size(disk.total)}</span></p>
          <progress className="storage-meter" value={used} max={disk.total} aria-label="磁盘用量" />
          <p className="flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground"><span className="[overflow-wrap:anywhere]">{host.root}</span><span className="tabular-nums">剩余 {size(disk.free)}</span></p>
        </div> : <Hint>磁盘空间不可用</Hint>}
      </Panel></Reveal>
      <Reveal delay={0.1}><Panel title="连接的设备" actions={<NavLink className="overview-action" to="/devices">管理设备</NavLink>}>
        <div>
          <p className="flex items-baseline gap-2"><strong className="text-2xl font-semibold tracking-tight tabular-nums">{online ?? '—'}</strong><span className="text-xs text-muted-foreground">台设备在线</span></p>
          <p className="mt-1 text-sm text-muted-foreground">{pairing.isError ? '暂时无法更新连接状态' : pairing.isPending ? '正在读取设备状态…' : online ? '设备已连接到此主机' : '当前没有设备在线'}</p>
        </div>
      </Panel></Reveal>
    </div>
    <Reveal delay={0.15}><Panel title="最近连接" actions={<NavLink className="overview-action" to="/activity">活动记录</NavLink>}>
      {recent.length ? <Stagger>
        {recent.map(d => <StaggerItem key={d.id} className="flex flex-wrap items-center gap-3 py-2 first:pt-0 last:pb-0">
          <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${d.online ? 'bg-primary/10 text-primary ring-1 ring-inset ring-primary/25' : 'bg-muted text-muted-foreground'}`}><Smartphone size={17} strokeWidth={1.65} aria-hidden="true" /></span>
          <div className="min-w-0 flex-1 [overflow-wrap:anywhere]"><p className="text-sm font-medium">{d.name}</p><p className="text-xs text-muted-foreground">{d.online ? '在线' : '最近连接'}</p></div>
          <time className="text-xs text-muted-foreground tabular-nums" dateTime={new Date(d.stamp).toISOString()}>{time(d.stamp)}</time>
        </StaggerItem>)}
      </Stagger> : <Hint>{pairing.isError ? '暂时无法读取连接记录。' : pairing.isPending ? '正在读取连接记录…' : '暂无设备连接记录。'}</Hint>}
    </Panel></Reveal>
  </Page>
}
export function Devices({ host, onPair, decide }: { host: Snapshot; onPair: () => void; decide: (id: string) => void }) {
  const data = useHost<Pairing>('pairing_state', { poll: 2000 })
  const action = useAction()
  const [removing, setRemoving] = useState<Device | null>(null)
  return <Page title="设备" description="审批连接请求并管理已信任的手机。" actions={<Button onClick={onPair}>查看配对码</Button>}>
    {errorOf(data)}{!removing && action.isError && <ErrorMessage error={action.error} />}
    <Reveal><Panel title="配对请求">{data.isPending ? <Hint>正在读取设备…</Hint> : data.data?.pending.length ? <Stagger>{data.data.pending.map(d => <StaggerItem key={d.id}><Row title={d.name} detail={`${d.ip} · 剩余 ${d.seconds} 秒`}><Button size="sm" onClick={() => decide(d.id)}>处理请求</Button></Row></StaggerItem>)}</Stagger> : <Hint>没有待审批的请求。</Hint>}</Panel></Reveal>
    <Reveal delay={0.06}><Panel title="已信任的设备">{data.data?.devices.length ? <Stagger>{data.data.devices.map(d => <StaggerItem key={d.id}><Row title={d.name} detail={[d.platform, d.ip, d.connectedAt ? time(d.connectedAt) : d.lastSeen ? time(d.lastSeen) : ''].filter(Boolean).join(' · ')}><Badge tone={d.online ? 'info' : 'neutral'} dot>{d.online ? '在线' : '离线'}</Badge>{d.online && <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate({ command: 'disconnect_device', args: { id: d.id } })}>断开连接</Button>}<Button size="sm" variant="ghost" onClick={() => { action.reset(); setRemoving(d) }}>撤销信任</Button></Row></StaggerItem>)}</Stagger> : data.isSuccess ? <Hint>已信任的设备会显示在这里。</Hint> : null}</Panel></Reveal>
    <Reveal delay={0.12}><Network host={host} /></Reveal>
    {removing && <Dialog title={`撤销「${removing.name}」的信任？`} description="手机需要重新配对，电脑上的文件不会删除。" busy={action.isPending} onClose={() => { setRemoving(null); action.reset() }}><MutationFooter error={action.error} busy={action.isPending} cancel={() => setRemoving(null)} label="撤销信任" destructive confirm={() => action.mutate({ command: 'revoke_device', args: { id: removing.id } }, { onSuccess: () => setRemoving(null) })} /></Dialog>}
  </Page>
}

function MutationFooter({ error, busy, cancel, label, confirm, destructive }: { error: unknown; busy: boolean; cancel: () => void; label: string; confirm?: () => void; destructive?: boolean }) {
  return <div className="space-y-3">{error != null && <ErrorMessage error={error} />}<div className="flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={cancel}>取消</Button><Button type={confirm ? 'button' : 'submit'} disabled={busy} variant={destructive ? 'destructive' : 'default'} onClick={confirm}>{busy ? '正在处理…' : label}</Button></div></div>
}
export function Spaces() {
  const data = useHost<Space[]>('list_spaces', { poll: 4000 })
  const action = useAction()
  const [editing, setEditing] = useState(false)
  const [removing, setRemoving] = useState<Space | null>(null)
  const [path, setPath] = useState('')
  const [readOnly, setReadOnly] = useState(true)
  const close = () => { setEditing(false); setRemoving(null); action.reset() }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget)
    action.mutate({ command: 'add_space', args: { name: String(form.get('name')).trim(), path: path.trim(), readOnly } }, { onSuccess: close })
  }
  return <Page title="共享文件夹" description="让家人访问你选中的目录。原文件保留在电脑上。" actions={<Button onClick={() => { setPath(''); setReadOnly(true); setEditing(true) }}>添加文件夹</Button>}>
    {errorOf(data)}<Reveal><Panel title="共享目录">{data.isPending && <Hint>正在读取共享目录…</Hint>}{data.data?.length ? <Stagger>{data.data.map(s => <StaggerItem key={s.id}><Row title={s.name} detail={s.root}><Badge tone="neutral" dot>{s.readOnly ? '只读' : '可读写'}</Badge>{s.available === false && <Badge tone="neutral" dot>设备未连接</Badge>}<Button size="sm" variant="ghost" onClick={() => setRemoving(s)}>移除共享</Button></Row></StaggerItem>)}</Stagger> : data.isSuccess ? <Hint>尚未添加目录。添加后，文件会按授权显示给家人。</Hint> : null}</Panel></Reveal>
    {editing && <Dialog title="添加共享文件夹" onClose={close} busy={action.isPending}><form className="space-y-4" onSubmit={submit}><label className="grid gap-2 text-sm">显示名称<Input name="name" required maxLength={40} disabled={action.isPending} /></label><DirectoryField label="电脑目录" value={path} onChange={setPath} required disabled={action.isPending} /><Checkbox label="只允许读取" checked={readOnly} onChange={setReadOnly} /><MutationFooter error={action.error} busy={action.isPending} cancel={close} label="添加共享目录" /></form></Dialog>}
    {removing && <Dialog title={`移除「${removing.name}」的共享？`} description="电脑上的原文件会保留。" onClose={close} busy={action.isPending}><MutationFooter error={action.error} busy={action.isPending} cancel={close} label="移除共享" destructive confirm={() => action.mutate({ command: 'remove_space', args: { id: removing.id } }, { onSuccess: close })} /></Dialog>}
  </Page>
}
export function Members() {
  const users = useHost<Member[]>('list_members')
  const mounts = useHost<PermissionMount[]>('list_permission_mounts')
  const perms = useHost<Permission[]>('list_mount_perms')
  const action = useAction()
  const [editing, setEditing] = useState(false)
  const [removing, setRemoving] = useState<Member | null>(null)
  const [invite, setInvite] = useState<{ name: string; code: string } | null>(null)
  const getCode = useMutation({ mutationFn: (user: Member) => invoke<{ code: string }>('member_pairing_code', { userId: user.id }), onSuccess: (result, user) => setInvite({ name: user.name, code: result.code }) })
  const close = () => { setEditing(false); setRemoving(null); action.reset() }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget)
    action.mutate({ command: 'create_member', args: { name: String(form.get('name')).trim(), username: String(form.get('username')).trim(), password: String(form.get('password')) } }, { onSuccess: close })
  }
  return <Page title="家庭成员" description="管理家人的账号与共享文件夹权限。" actions={<Button onClick={() => { action.reset(); setEditing(true) }}>添加成员</Button>}>
    {errorOf(users)}{errorOf(mounts)}{errorOf(perms)}{getCode.isError && <ErrorMessage error={getCode.error} />}{!editing && !removing && action.isError && <ErrorMessage error={action.error} />}
    <Reveal><Panel title="成员">{users.isPending && <Hint>正在读取成员…</Hint>}{users.data?.length ? <Stagger>{users.data.map(user => <StaggerItem key={user.id}><Row title={user.name} detail={`${user.username} · ${user.role === 'admin' ? '管理员' : '家庭成员'} · ${user.devices} 台设备`}><Badge tone={user.status === 'active' ? 'success' : 'neutral'} dot>{user.status === 'active' ? '正常' : '已停用'}</Badge>{user.role !== 'admin' && <><Button size="sm" variant="outline" disabled={getCode.isPending} onClick={() => getCode.mutate(user)}>配对码</Button><Button size="sm" variant="ghost" disabled={action.isPending} onClick={() => action.mutate({ command: 'update_member', args: { id: user.id, status: user.status === 'active' ? 'locked' : 'active' } })}>{user.status === 'active' ? '停用' : '启用'}</Button><Button size="sm" variant="ghost" onClick={() => { action.reset(); setRemoving(user) }}>移除</Button></>}</Row></StaggerItem>)}</Stagger> : users.isSuccess ? <Hint>尚未添加家庭成员。</Hint> : null}</Panel></Reveal>
    <Reveal delay={0.06}><Panel title="目录权限">{(mounts.isPending || perms.isPending) && <Hint>正在读取目录权限…</Hint>}{mounts.data?.length ? <Stagger step={0.05}>{mounts.data.map(mount => <StaggerItem key={mount.id}><Row title={mount.name} detail={mount.builtin ? '内置共享空间' : mount.readOnly ? '目录本身为只读' : '共享文件夹'}>{users.data?.filter(u => u.role !== 'admin').map(user => <div key={user.id} className="grid gap-1 text-xs"><span>{user.name}</span><Select label={`${user.name} 对 ${mount.name} 的权限`} value={perms.data?.find(p => p.userId === user.id && p.mountId === mount.id)?.perm ?? (mount.id === 'shared' ? 'rw' : 'none')} disabled={!perms.isSuccess || action.isPending} options={[[ 'none', '不可见' ], [ 'ro', '只读' ], [ 'rw', '可读写' ]]} onChange={perm => action.mutate({ command: 'save_mount_perm', args: { mountId: mount.id, userId: user.id, perm } })} /></div>)}</Row></StaggerItem>)}</Stagger> : mounts.isSuccess ? <Hint>添加共享文件夹后，可在这里按成员分配权限。</Hint> : null}</Panel></Reveal>
    {editing && <Dialog title="添加家庭成员" description="成员只能访问自己的空间和获授权的共享文件夹。" onClose={close} busy={action.isPending}><form className="space-y-4" onSubmit={submit}><label className="grid gap-2 text-sm">用户名<Input name="username" required maxLength={32} autoComplete="off" /></label><label className="grid gap-2 text-sm">显示名称<Input name="name" required maxLength={32} /></label><label className="grid gap-2 text-sm">初始密码<Input name="password" type="password" minLength={8} autoComplete="new-password" required /></label><MutationFooter error={action.error} busy={action.isPending} cancel={close} label="创建成员" /></form></Dialog>}
    {removing && <Dialog title={`移除「${removing.name}」？`} description="账号和已配对设备将被移除，个人空间里的文件会保留。" onClose={close} busy={action.isPending}><MutationFooter error={action.error} busy={action.isPending} cancel={close} label="移除成员" destructive confirm={() => action.mutate({ command: 'remove_member', args: { id: removing.id } }, { onSuccess: close })} /></Dialog>}
    {invite && <Dialog title={`${invite.name} 的配对码`} description="让家人在手机上输入此配对码，10 分钟内有效，配对成功后作废。" onClose={() => setInvite(null)}><p className="text-3xl font-bold tracking-widest tabular-nums">{code(invite.code)}</p></Dialog>}
  </Page>
}
export function Transfers() {
  const data = useHost<{ items: Upload[] }>('list_transfer_tasks', { poll: 2000 })
  const action = useAction()
  return <Page title="传输" description="管理手机发起的文件上传。">
    {errorOf(data)}{action.isError && <ErrorMessage error={action.error} retry={action.variables ? () => action.mutate(action.variables!) : undefined} />}
    {action.isPending && <Fade role="status"><Hint>正在更新传输任务…</Hint></Fade>}
    <Reveal><Panel title="手机上传">{data.isPending && <Hint>正在读取传输任务…</Hint>}{data.data?.items.length ? <Stagger>{data.data.items.map(t => {
      const done = t.status === 'done'
      const progress = done ? 100 : t.size > 0 ? Math.max(0, Math.min(100, Math.floor(t.transferred / t.size * 100))) : undefined
      const resume = t.status === 'paused' || t.status === 'host_paused'
      const canControl = resume || t.status === 'queued' || t.status === 'running'
      return <StaggerItem key={t.id} className="pb-3">
        <Row title={t.name} detail={`${transferStates[t.status] ?? t.status} · ${size(t.transferred)} / ${size(t.size)}`}>
          {done && <span className="inline-flex items-center gap-1 text-sm text-primary"><Check aria-hidden="true" size={16} />已完成</span>}
          {!done && progress !== undefined && <Badge tone="info" dot>{progress}%</Badge>}
          {canControl && <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate({ command: 'control_transfer_task', args: { id: t.id, action: resume ? 'resume' : 'pause' } })}>{resume ? '允许继续' : '暂停'}</Button>}
        </Row>
        {progress !== undefined && <OperationProgress label={`${t.name}的上传进度`} percent={progress} />}
      </StaggerItem>
    })}</Stagger> : data.isSuccess ? <Hint>暂无上传任务。</Hint> : null}</Panel></Reveal>
  </Page>
}
export function Backups() {
  const data = useHost<{ items: Backup[] }>('list_backup_tasks', { poll: 2000 })
  return <Page title="相册备份" description="查看各设备的备份进度。">{errorOf(data)}<Reveal><Panel title="备份任务">{data.isPending && <Hint>正在读取备份进度…</Hint>}{data.data?.items.length ? <Stagger>{data.data.items.map(t => <StaggerItem key={t.id}><Row title={t.deviceName} detail={`我的空间 / ${t.config.target}\n${t.done} 已备份 · ${t.pending} 待备份 · ${t.failed} 待重试`}><Badge tone={t.config.enabled ? 'success' : 'neutral'} dot>{t.config.enabled ? '已开启' : '已关闭'}</Badge></Row></StaggerItem>)}</Stagger> : data.isSuccess ? <Hint>手机开启相册备份后，进度会显示在这里。</Hint> : null}</Panel></Reveal></Page>
}
export function Services({ host }: { host: Snapshot }) {
  const data = useHost<Protocols>('protocol_state')
  const action = useAction()
  const [status, setStatus] = useState('')
  const p = data.data
  const running = host.status === 'running'
  const service = (title: string, command: string, enabled: boolean, canToggle: boolean, children: ReactNode) => <Panel title={title} actions={<><Badge tone={enabled ? 'success' : 'neutral'} dot>{enabled ? '已开启' : '已关闭'}</Badge>{canToggle && <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate({ command, args: { enabled: !enabled } })}>{enabled ? '关闭' : '开启'} {title}</Button>}</>}>{children}</Panel>
  const endpoint = (title: string, value?: string, fallback = '等待服务就绪') => <Row title={title} detail={value || fallback}>{value && <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate({ command: 'copy_text', args: { text: value } }, { onSuccess: () => setStatus(`已复制${title}`) })}>复制</Button>}</Row>
  return <Page title="对外服务" description="为电脑、电视和第三方播放器开放共享空间。">{errorOf(data)}{action.isError && <ErrorMessage error={action.error} />}{data.isPending && <Hint>正在读取服务状态…</Hint>}{status && <Fade role="status"><p>{status}</p></Fade>}{p && <>
    <Reveal>{service('WebDAV', 'toggle_dav', p.davEnabled, true, endpoint('服务地址', running ? p.davUrl : undefined, p.davEnabled ? '等待服务就绪' : '关闭后不监听 8788 端口'))}</Reveal>
    <Reveal delay={0.06}>{service('SMB', 'toggle_smb', p.smbEnabled, p.smbSupported || p.smbEnabled, <>{endpoint('共享路径', running ? p.smbUrl : undefined, p.smbSupported ? '关闭或等待服务就绪' : '当前系统不支持自动配置 SMB')}{p.smbMessage && <Hint>{p.smbMessage}</Hint>}</>)}</Reveal>
    <Reveal delay={0.12}>{service('HTTPS', 'toggle_https', p.httpsEnabled, true, <>{endpoint('HTTPS 地址', running ? p.httpsUrl : undefined, '开启后使用自签证书提供 HTTPS API 与 WebDAV')}{p.httpsDavUrl && running && endpoint('HTTPS WebDAV', p.httpsDavUrl)}{p.httpsFingerprint && endpoint('证书指纹（SHA-256）', p.httpsFingerprint)}<Hint>手机首次连接时，请核对这里的证书指纹。HTTP 端口保持兼容可用。</Hint></>)}</Reveal>
  </>}<Reveal delay={0.15}><Panel title="连接指引"><Row title="电视、播放器和访达" detail="选择 WebDAV，填入服务地址和家庭成员的账号密码。" /><Row title="Windows 资源管理器" detail="开启 SMB 后，在资源管理器中输入共享路径。配置系统 SMB 需要管理员权限。" /></Panel></Reveal></Page>
}
export function Activity() {
  const pairing = useHost<Pairing>('pairing_state', { poll: 4000 })
  const audit = useHost<Audit[]>('list_audit_logs', { args: { limit: 50 } })
  const download = useMutation({ mutationFn: () => invoke<{ count: number; path: string }>('export_audit_logs') })
  const names: Record<string, string> = { 'dav.auth': 'WebDAV 认证', 'dav.propfind': 'WebDAV 浏览', 'dav.get': 'WebDAV 读取', 'dav.put': 'WebDAV 写入', 'dav.delete': 'WebDAV 删除', 'dav.mkcol': 'WebDAV 新建目录', 'dav.move': 'WebDAV 移动', 'dav.copy': 'WebDAV 复制' }
  return <Page title="活动记录" description="设备连接、协议访问与审计记录。">{errorOf(pairing)}{errorOf(audit)}{download.isError && <ErrorMessage error={download.error} />}{download.data && <Fade role="status"><p className="break-all">已导出 {download.data.count} 条审计日志：{download.data.path}</p></Fade>}<Reveal><Panel title="设备连接">{recentDevices(pairing.data?.devices).length ? <Stagger>{recentDevices(pairing.data?.devices).map(d => <StaggerItem key={d.id}><Row title={d.name} detail={time(d.stamp)}><Badge tone={d.online ? 'info' : 'neutral'} dot>{d.online ? '在线' : '最近连接'}</Badge></Row></StaggerItem>)}</Stagger> : pairing.isSuccess ? <Hint>暂无设备连接记录。</Hint> : null}</Panel></Reveal><Reveal delay={0.06}><Panel title="协议访问审计" actions={<Button size="sm" variant="outline" disabled={download.isPending} onClick={() => download.mutate()}>导出 CSV</Button>}><Hint>显示最近 50 条 · 保留 90 天</Hint>{audit.data?.length ? <Stagger step={0.02}>{audit.data.map((entry, i) => <StaggerItem key={`${entry.ts}/${i}`}><Row title={`${entry.username || '未知用户'} · ${names[entry.action] || entry.action}`} detail={[entry.target, entry.ip, time(entry.ts)].filter(Boolean).join(' · ')}><Badge tone={entry.result === 'ok' ? 'success' : 'neutral'} dot>{entry.result === 'ok' ? '成功' : '拒绝'}</Badge></Row></StaggerItem>)}</Stagger> : audit.isSuccess ? <Hint>暂无协议访问记录。</Hint> : null}</Panel></Reveal></Page>
}
export function Settings({ host, onUpdate }: { host: Snapshot; onUpdate: () => void }) {
  const trash = useHost<{ retentionDays: number }>('trash_settings')
  const action = useAction()
  const rename = useAction()
  const [deviceName, setDeviceName] = useState<string | null>(null)
  const closeRename = () => { setDeviceName(null); rename.reset() }
  return <Page title="设置" description="主机服务与局域网连接配置。">{errorOf(trash)}{action.isError && <ErrorMessage error={action.error} />}
    {rename.isSuccess && deviceName === null && <p role="status" className="text-sm text-muted-foreground">设备名称已保存。</p>}
    {deviceName !== null && <Dialog title="修改设备名称" description="手机查找或连接这台电脑时会显示此名称。" onClose={closeRename} busy={rename.isPending}>
      <form className="space-y-4" onSubmit={event => {
        event.preventDefault()
        if (!deviceName.trim() || rename.isPending) return
        rename.mutate({ command: 'set_device_name', args: { name: deviceName } }, { onSuccess: () => setDeviceName(null) })
      }}>
        <label className="grid gap-2 text-sm">设备名称<Input value={deviceName} onChange={event => setDeviceName(event.target.value)} required maxLength={32} disabled={rename.isPending} spellCheck={false} /></label>
        <p className="text-sm text-muted-foreground">1 到 32 个字符，首尾空格会自动去除。</p>
        <MutationFooter error={rename.error} busy={rename.isPending} cancel={closeRename} label="保存" />
      </form>
    </Dialog>}
    <Reveal><Panel title="主机设置"><Row title="设备名称" detail={host.name}><Button size="sm" variant="outline" onClick={() => { rename.reset(); setDeviceName(host.name) }}>修改设备名称</Button></Row><Row title="数据目录" detail={host.root} /><Row title="管理员" detail={host.username}><Badge tone={host.autostart ? 'success' : 'neutral'} dot>开机自启{host.autostart ? '已开启' : '已关闭'}</Badge></Row><Row title="共享文件夹" detail={host.shared || '尚未选择共享文件夹'} /></Panel></Reveal>
    <Reveal delay={0.05}><Panel title="网络与端口"><Row title="服务端口" detail={`${host.port ?? '—'} · WebDAV 预留端口 ${host.reservedPort ?? '—'}`} />{host.addresses.map(a => <Row key={`${a.name}/${a.ip}`} title={a.name} detail={a.ip}><Badge tone={a.listening ? 'success' : 'neutral'} dot>{a.listening ? '监听中' : '未监听'}</Badge></Row>)}</Panel></Reveal>
    <Reveal delay={0.1}><Panel title="回收站"><Row title="自动清理保留时间" detail="超过保留时间的文件会自动清理。">{trash.data && <Select label="回收站保留时间" value={String(trash.data.retentionDays)} onChange={days => action.mutate({ command: 'set_trash_retention', args: { days: Number(days) } })} options={[[ '0', '永久保留' ], [ '7', '7 天' ], [ '30', '30 天' ], [ '90', '90 天' ]]} disabled={action.isPending} />}</Row></Panel></Reveal>
    <Reveal delay={0.15}><Panel title="关于 UniSpace"><Row title={`Windows 主机端 v${host.version}`} detail="文件、索引与备份记录仅保存在这台电脑。"><Button variant="outline" size="sm" onClick={onUpdate}>检查更新</Button></Row></Panel></Reveal><Reveal delay={0.2}><Network host={host} /></Reveal>
  </Page>
}
