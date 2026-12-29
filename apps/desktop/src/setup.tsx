import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { useQuery } from '@tanstack/react-query'
import { motion, useReducedMotion } from 'motion/react'
import { ArrowLeft, ArrowRight, Check, CircleAlert, FolderOpen, HardDrive, LoaderCircle, Monitor, Smartphone } from 'lucide-react'
import { Button, Checkbox, ErrorMessage, Input } from './ui'
import { easeOut } from './motion'
import { type Disk, type Snapshot, size } from './host'

const steps = [
  { label: '数据目录', title: '选择数据存放位置', description: '手机上传的文件和备份会保存在这台电脑的所选目录中。' },
  { label: '管理员', title: '创建管理员账号', description: '用此账号管理云盘。请记住用户名和密码。' },
  { label: '共享文件夹', title: '添加共享文件夹', description: '可以共享电脑上的现有文件。原文件会留在原位置，无需复制或移动。' },
  { label: '确认配置', title: '确认云盘配置', description: '核对下面的设置，完成后即可连接手机。' },
] as const

export function DirectoryField({ label, value, onChange, required, disabled, describedBy, invalid, onChoosingChange }: {
  label: string; value: string; onChange: (value: string) => void; required?: boolean; disabled?: boolean;
  describedBy?: string; invalid?: boolean; onChoosingChange?: (choosing: boolean) => void;
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const picker = useRef<HTMLButtonElement>(null)
  const [error, setError] = useState<unknown>(null)
  const [choosing, setChoosing] = useState(false)
  useEffect(() => { if (invalid) input.current?.focus() }, [invalid])
  async function browse() {
    setChoosing(true)
    onChoosingChange?.(true)
    setError(null)
    try {
      const result = await open({ directory: true, multiple: false, title: label })
      if (typeof result === 'string') onChange(result)
    } catch (e) {
      setError(e)
    } finally {
      setChoosing(false)
      onChoosingChange?.(false)
      requestAnimationFrame(() => picker.current?.focus())
    }
  }
  return <div className="grid min-w-0 gap-2">
    <label htmlFor={id} className="text-sm font-medium">{label}</label>
    <div className="flex flex-wrap items-start gap-2">
      <Input ref={input} id={id} className="w-auto min-w-0 flex-[1_1_12rem]" value={value} onChange={e => { setError(null); onChange(e.target.value) }} required={required} disabled={disabled || choosing} aria-invalid={invalid || undefined} aria-describedby={describedBy} spellCheck={false} />
      <Button ref={picker} variant="outline" onClick={() => void browse()} disabled={disabled || choosing}><FolderOpen aria-hidden="true" />{choosing ? '正在选择…' : '选择目录'}</Button>
    </div>
    {error != null && <ErrorMessage error={error} retry={disabled ? undefined : () => void browse()} />}
  </div>
}

export default function Setup({ host, complete }: { host: Snapshot; complete: (message: string) => void }) {
  const [step, setStep] = useState(0)
  // 步骤切换方向：1 前进 / -1 后退，驱动内容区滑入方向，形成连续感。
  const [stepDir, setStepDir] = useState(1)
  const reduce = useReducedMotion()
  const [root, setRoot] = useState(host.defaultRoot)
  const [deviceName, setDeviceName] = useState(host.name)
  const [shared, setShared] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [autostart, setAutostart] = useState(host.autostart)
  const [error, setError] = useState<unknown>(null)
  const [accountError, setAccountError] = useState<{ field: 'username' | 'repeat' | 'deviceName'; message: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const [choosing, setChoosing] = useState(false)
  const [saved, setSaved] = useState(false)
  const [path, setPath] = useState(root.trim())
  const heading = useRef<HTMLHeadingElement>(null)
    const deviceNameField = useRef<HTMLInputElement>(null)
  const usernameField = useRef<HTMLInputElement>(null)
  const repeatField = useRef<HTMLInputElement>(null)
  const changedStep = useRef(false)
  const trimmedRoot = root.trim()
  const trimmedShared = shared.trim()
  const current = steps[step]
  const locked = busy || saved
  const disk = useQuery({ queryKey: ['setup-directory', path], enabled: step === 0 && !!path && path === trimmedRoot, queryFn: () => invoke<Disk | null>('inspect_directory', { path }), retry: false })
  useEffect(() => { const timer = setTimeout(() => setPath(trimmedRoot), 300); return () => clearTimeout(timer) }, [trimmedRoot])
  useEffect(() => { if (changedStep.current) heading.current?.focus() }, [step])
  useEffect(() => {
    if (accountError) {
      const field = accountError.field === 'username' ? usernameField : accountError.field === 'repeat' ? repeatField : deviceNameField
      field.current?.focus()
    }
  }, [accountError])

  function goTo(next: number) {
    setStepDir(next > step ? 1 : -1)
    changedStep.current = true
    setError(null)
    setAccountError(null)
    setStep(next)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (submitting.current || locked || choosing) return
    setError(null)
    setAccountError(null)
    if (step === 1) {
      if (!deviceName.trim()) {
        setAccountError({ field: 'deviceName', message: '请输入设备名称。' })
        return
      }
      if (!username.trim() || /\s/.test(username.trim())) {
        setAccountError({ field: 'username', message: '请输入用户名，且不要在用户名中使用空格。' })
        return
      }
      if (password !== repeat) {
        setAccountError({ field: 'repeat', message: '两次输入的密码不一致。' })
        return
      }
    }
    submitting.current = true
    setBusy(true)
    try {
      if (step === 0) {
        if (!trimmedRoot) throw new Error('请选择或输入数据目录。')
        await invoke('inspect_directory', { path: trimmedRoot })
      }
      if (step < steps.length - 1) {
        goTo(step + 1)
        return
      }
      const result = await invoke<string | null>('finish_setup', { input: { root: trimmedRoot, shared: trimmedShared || null, name: deviceName.trim(), username: username.trim(), password, autostart } })
      setPassword('')
      setRepeat('')
      setSaved(true)
      complete(result || '主机配置已完成')
    } catch (e) {
      setError(e)
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  const readingDisk = !!trimmedRoot && (path !== trimmedRoot || disk.isPending || disk.isFetching)
  const lowSpace = !readingDisk && !disk.isError && disk.data && disk.data.free < 1e10

  return <div className="mx-auto grid w-full max-w-[55rem] gap-5 pb-2 pt-2 sm:gap-6 sm:pt-5 lg:pt-9">
    <header className="flex items-center gap-3.5 px-1">
      <span className="glass-panel grid size-12 shrink-0 place-items-center rounded-[14px] text-primary sm:size-14"><Monitor size={25} strokeWidth={1.6} aria-hidden="true" /></span>
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">设置家庭云盘</h1>
        <p className="mt-0.5 text-sm leading-5 text-muted-foreground">将这台电脑设为家庭云盘主机。</p>
      </div>
    </header>
    {host.problem && <ErrorMessage error={host.problem} />}
    {(host.defaultRoot || !host.problem) && <div className="glass-panel grid min-w-0 overflow-hidden rounded-[22px] sm:grid-cols-[12rem_minmax(0,1fr)] md:grid-cols-[13rem_minmax(0,1fr)]">
      <aside className="border-b border-border bg-muted/55 px-4 py-4 sm:border-r sm:border-b-0 sm:px-4 sm:py-6">
        <p className="mb-3 px-1 text-xs font-medium text-muted-foreground">设置进度 <span className="ml-1 tabular-nums">{step + 1} / {steps.length}</span></p>
        <ol className="grid grid-cols-4 gap-1 sm:grid-cols-1 sm:gap-1.5" aria-label="设置步骤">
          {steps.map(({ label }, i) => <li key={label} aria-current={step === i ? 'step' : undefined} className={`flex min-w-0 flex-col items-center gap-1.5 rounded-xl px-1 py-2 text-center text-xs transition-colors motion-reduce:transition-none sm:flex-row sm:gap-3 sm:px-2.5 sm:text-left sm:text-sm ${step === i ? 'bg-white/80 font-semibold text-foreground ring-1 ring-inset ring-border' : 'text-muted-foreground'}`}>
            <span className={`grid size-6 shrink-0 place-items-center rounded-full text-xs tabular-nums transition-colors motion-reduce:transition-none ${step === i ? 'bg-primary text-primary-foreground' : i < step ? 'bg-white/75 text-primary' : 'border border-border'}`} aria-hidden="true">{i < step ? <Check size={14} strokeWidth={1.8} /> : i + 1}</span>
            <span>{label}{i < step && <span className="sr-only">（已完成）</span>}</span>
          </li>)}
        </ol>
      </aside>
      <form className="flex min-w-0 flex-col" aria-labelledby="setup-step-title" onSubmit={e => void submit(e)}>
        <div className="grid flex-1 content-start gap-5 px-5 py-5 sm:min-h-[306px] sm:px-7 sm:py-6" aria-busy={busy}>
          <motion.div key={step} className="grid content-start gap-5"
            initial={reduce ? false : { opacity: 0, x: stepDir * 16 }} animate={{ opacity: 1, x: 0 }}
            transition={{ duration: reduce ? 0 : 0.18, ease: easeOut }}>
          <div>
            <h2 id="setup-step-title" ref={heading} tabIndex={-1} className="w-fit rounded-sm text-xl font-semibold tracking-tight focus:outline-none sm:text-[22px]">{current.title}</h2>
            <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{current.description}</p>
          </div>
          {step === 0 && <>
            <DirectoryField label="数据目录" value={root} onChange={value => { setRoot(value); setError(null) }} required disabled={locked} onChoosingChange={setChoosing} describedBy="setup-disk-info" invalid={error != null} />
            <div id="setup-disk-info" role="status" className={`flex items-start gap-3 rounded-xl border px-3.5 py-3 ${lowSpace ? 'border-warning/15 bg-warning-surface text-warning' : 'border-border bg-muted/50 text-muted-foreground'}`}>
              <HardDrive size={18} strokeWidth={1.7} className="mt-0.5 shrink-0" aria-hidden="true" />
              <p className="text-sm leading-5">{!trimmedRoot ? '选择目录后可查看磁盘可用空间。' : readingDisk ? '正在读取磁盘空间…' : disk.isError ? '无法读取该目录，请检查路径后重试。' : disk.data ? <>可用空间 <strong className="font-semibold tabular-nums">{size(disk.data.free)}</strong>{lowSpace && '，建议至少保留 10 GB。'}</> : '未获取到磁盘空间，可继续检查目录。'}</p>
            </div>
          </>}
          {step === 1 && <div className="grid gap-4">
            <label className="grid gap-1.5 text-sm font-medium">设备名称<Input ref={deviceNameField} value={deviceName} required maxLength={32} disabled={locked} spellCheck={false} aria-invalid={accountError?.field === 'deviceName' || undefined} aria-describedby="setup-device-name-hint" onChange={e => { setDeviceName(e.target.value); if (accountError?.field === 'deviceName') setAccountError(null) }} /><span id="setup-device-name-hint" className={`text-xs font-normal ${accountError?.field === 'deviceName' ? 'text-destructive' : 'text-muted-foreground'}`}>{accountError?.field === 'deviceName' ? <span role="alert">{accountError.message}</span> : '手机连接时会显示这个名字，默认为电脑主机名，最多 32 个字符。'}</span></label>
            <label className="grid gap-1.5 text-sm font-medium">用户名<Input ref={usernameField} value={username} required maxLength={32} disabled={locked} autoComplete="username" spellCheck={false} aria-invalid={accountError?.field === 'username' || undefined} aria-describedby="setup-username-hint" onChange={e => { setUsername(e.target.value); if (accountError?.field === 'username') setAccountError(null) }} /><span id="setup-username-hint" className={`text-xs font-normal ${accountError?.field === 'username' ? 'text-destructive' : 'text-muted-foreground'}`}>{accountError?.field === 'username' ? <span role="alert">{accountError.message}</span> : '最多 32 个字符，不含空格。'}</span></label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="grid content-start gap-1.5 text-sm font-medium">密码<Input type="password" value={password} required minLength={8} disabled={locked} autoComplete="new-password" aria-describedby="setup-password-hint" onChange={e => { setPassword(e.target.value); if (accountError?.field === 'repeat') setAccountError(null) }} /><span id="setup-password-hint" className="text-xs font-normal text-muted-foreground">至少 8 个字符。</span></label>
              <label className="grid content-start gap-1.5 text-sm font-medium">再次输入密码<Input ref={repeatField} type="password" value={repeat} required disabled={locked} autoComplete="new-password" aria-invalid={accountError?.field === 'repeat' || undefined} aria-describedby={accountError?.field === 'repeat' ? 'setup-repeat-error' : undefined} onChange={e => { setRepeat(e.target.value); if (accountError?.field === 'repeat') setAccountError(null) }} />{accountError?.field === 'repeat' && <span id="setup-repeat-error" role="alert" className="text-xs font-normal text-destructive">{accountError.message}</span>}</label>
            </div>
          </div>}
          {step === 2 && <>
            <DirectoryField label="共享文件夹（可选）" value={shared} onChange={setShared} disabled={locked} describedBy="setup-share-hint" onChoosingChange={setChoosing} />
            <p id="setup-share-hint" className="text-sm leading-5 text-muted-foreground">请选择数据目录之外的文件夹，也可以在设置完成后再添加。</p>
          </>}
          {step === 3 && <>
            <dl className="divide-y divide-border rounded-xl border border-border bg-white/50 px-3.5">
              {[
                { label: '数据目录', value: trimmedRoot, step: 0 },
                { label: '设备名称', value: deviceName.trim(), step: 1 },
                { label: '管理员', value: username.trim(), step: 1 },
                { label: '共享文件夹', value: trimmedShared || '暂不共享', step: 2 },
              ].map(({ label, value, step }) => <div key={label} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 py-2.5">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="col-start-1 row-start-2 text-sm font-medium [overflow-wrap:anywhere]">{value}</dd>
                <dd className="col-start-2 row-span-2 row-start-1"><Button variant="ghost" size="sm" className="text-primary" disabled={locked} aria-label={`修改${label}`} onClick={() => goTo(step)}>修改</Button></dd>
              </div>)}
            </dl>
            <fieldset disabled={locked} className="grid min-w-0 gap-1.5">
              <Checkbox label="登录 Windows 后自动启动 UniSpace" checked={autostart} onChange={setAutostart} />
              <p className="text-xs leading-5 text-muted-foreground">之后可在设置中更改。</p>
            </fieldset>
            <p className="flex items-start gap-2 border-t border-border pt-3 text-sm leading-5 text-muted-foreground"><Smartphone size={17} strokeWidth={1.7} className="mt-0.5 shrink-0" aria-hidden="true" />让手机和电脑连到同一 Wi-Fi，再到概览查看配对信息。</p>
          </>}
          {error != null && <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-destructive/15 bg-[#f5e9e7] px-3.5 py-3 text-sm leading-5 text-destructive"><CircleAlert size={17} className="mt-0.5 shrink-0" aria-hidden="true" /><span className="min-w-0 [overflow-wrap:anywhere]">{error instanceof Error ? error.message : String(error)}</span></div>}
          </motion.div>
        </div>
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-white/35 px-5 py-3.5 sm:px-7">
          {step > 0 && <Button variant="ghost" className="text-muted-foreground" disabled={locked || choosing} onClick={() => goTo(step - 1)}><ArrowLeft aria-hidden="true" />上一步</Button>}
          <span role="status" className="sr-only">{saved ? '配置已保存，正在打开概览。' : busy ? step === 0 ? '正在检查目录。' : '正在保存配置。' : ''}</span>
          <Button type="submit" className="ml-auto min-w-28" disabled={locked || choosing}>
            {saved ? '正在打开概览…' : busy ? step === 0 ? '正在检查目录…' : '正在保存配置…' : step === 3 ? '完成设置' : step === 2 && !trimmedShared ? '暂不共享' : '下一步'}
            {locked ? <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <ArrowRight aria-hidden="true" />}
          </Button>
        </footer>
      </form>
    </div>}
  </div>
}
