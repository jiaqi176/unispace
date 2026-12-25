import { cva, type VariantProps } from 'class-variance-authority'
import { clsx } from 'clsx'
import { Dialog as Primitive, Select as SelectPrimitive, Checkbox as CheckboxPrimitive } from 'radix-ui'
import { Check, ChevronDown, X } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { useState, type ComponentProps, type ReactNode } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { easeOut, Entrance } from './motion'

const cn = (...classes: Parameters<typeof clsx>) => twMerge(clsx(...classes))
const buttonVariants = cva('inline-flex shrink-0 items-center justify-center gap-2 rounded-lg text-sm font-medium transition-[background-color,color,border-color,scale] duration-150 motion-safe:active:enabled:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none [&_svg]:size-4', {
  variants: {
    variant: {
      default: 'bg-primary text-primary-foreground hover:bg-primary/90',
      outline: 'border border-border bg-card hover:bg-muted',
      ghost: 'hover:bg-muted',
      destructive: 'bg-destructive text-white hover:bg-destructive/90',
    },
    size: { default: 'min-h-10 px-4 py-2', sm: 'min-h-8 px-3 py-1.5', icon: 'size-9' },
  },
  defaultVariants: { variant: 'default', size: 'default' },
})
export function Button({ className, variant, size, type = 'button', ...props }: ComponentProps<'button'> & VariantProps<typeof buttonVariants>) {
  return <button type={type} className={cn(buttonVariants({ variant, size }), 'icon-control', className)} {...props} />
}
export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input className={cn('min-h-10 min-w-0 w-full rounded-lg border border-border bg-card px-3 text-sm placeholder:text-muted-foreground disabled:opacity-60', className)} {...props} />
}
export function Dialog({ title, description, children, onClose, returnFocus, busy = false }: { title: string; description?: string; children: ReactNode; onClose: () => void; returnFocus?: () => HTMLElement | null; busy?: boolean }) {
  const reduce = useReducedMotion()
  const [previousFocus] = useState(() => returnFocus?.() ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null))
  return <Primitive.Root open onOpenChange={open => { if (!open && !busy) onClose() }}><Primitive.Portal>
    <Primitive.Overlay asChild><motion.div className="fixed inset-0 z-40 bg-slate-950/45" initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: reduce ? 0 : 0.15 }} /></Primitive.Overlay>
    <Primitive.Content asChild {...(!description ? { 'aria-describedby': undefined } : {})} aria-busy={busy} onCloseAutoFocus={event => { const target = returnFocus?.() ?? previousFocus; if (target?.isConnected) { event.preventDefault(); target.focus() } }}>
      <motion.div className="glass-dialog fixed top-1/2 left-1/2 z-50 max-h-[85vh] min-w-0 w-[min(90vw,38rem)] -translate-1/2 overflow-x-hidden overflow-y-auto rounded-2xl p-6 text-foreground"
        initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduce ? 0 : 0.2, ease: easeOut }}>
      <div className="flex items-start justify-between gap-4"><Primitive.Title className="text-xl font-semibold break-words">{title}</Primitive.Title><Primitive.Close asChild><Button size="icon" variant="ghost" disabled={busy} aria-label="关闭"><X /></Button></Primitive.Close></div>
      {description && <Primitive.Description className="mt-1 min-w-0 text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere]">{description}</Primitive.Description>}
      <div className="mt-4 min-w-0">{children}</div>
      </motion.div>
    </Primitive.Content>
  </Primitive.Portal></Primitive.Root>
}
export function Select({ label, value, onChange, options, disabled }: { label: string; value: string; onChange: (value: string) => void; options: readonly (readonly [string, string])[]; disabled?: boolean }) {
  const reduce = useReducedMotion()
  return <SelectPrimitive.Root value={value} onValueChange={onChange} disabled={disabled}>
    <SelectPrimitive.Trigger aria-label={label} className="control-feedback icon-control inline-flex min-h-9 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm disabled:opacity-50"><SelectPrimitive.Value placeholder={label} /><SelectPrimitive.Icon asChild><ChevronDown className="select-chevron" size={14} aria-hidden="true" /></SelectPrimitive.Icon></SelectPrimitive.Trigger>
    <SelectPrimitive.Portal><SelectPrimitive.Content asChild position="popper" sideOffset={4}><motion.div initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: reduce ? 0 : 0.13 }} className="z-[60] max-h-[min(65vh,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] overflow-auto rounded-lg border border-border bg-card p-1 text-sm text-foreground shadow-lg">
      <SelectPrimitive.Viewport>{options.map(([id, text]) => <SelectPrimitive.Item key={id} value={id} className="relative cursor-pointer rounded-md py-2 pr-7 pl-3 outline-none data-highlighted:bg-muted"><SelectPrimitive.ItemText>{text}</SelectPrimitive.ItemText><SelectPrimitive.ItemIndicator className="absolute top-2 right-2"><Check size={15} /></SelectPrimitive.ItemIndicator></SelectPrimitive.Item>)}</SelectPrimitive.Viewport>
    </motion.div></SelectPrimitive.Content></SelectPrimitive.Portal>
  </SelectPrimitive.Root>
}
export function Checkbox({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return <label className="flex w-fit cursor-pointer items-center gap-2 text-sm"><CheckboxPrimitive.Root checked={checked} onCheckedChange={value => onChange(value === true)} className="interactive-check grid size-5 place-items-center rounded border border-border bg-card data-checked:bg-primary data-checked:text-white"><CheckboxPrimitive.Indicator><Check size={14} /></CheckboxPrimitive.Indicator></CheckboxPrimitive.Root>{label}</label>
}
export function ErrorMessage({ error, retry }: { error: unknown; retry?: () => void }) {
  return <Entrance role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm break-words text-destructive"><span>{error instanceof Error ? error.message : String(error)}</span>{retry && <Button onClick={retry} variant="outline" size="sm">重试</Button>}</Entrance>
}
export function Page({ title, description, actions, children }: { title: string; description?: string; actions?: ReactNode; children: ReactNode }) {
  return <div className="mx-auto max-w-6xl space-y-5"><header className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-3xl font-semibold tracking-tight">{title}</h1>{description && <p className="mt-1.5 text-sm text-muted-foreground">{description}</p>}</div>{actions && <div className="flex flex-wrap gap-2">{actions}</div>}</header>{children}</div>
}
export function Panel({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return <section className="glass-panel min-w-0 rounded-2xl px-5 py-4"><header className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-base font-semibold">{title}</h2>{actions}</header><div className="mt-3 divide-y divide-border">{children}</div></section>
}
export function Row({ title, detail, children }: { title: string; detail?: ReactNode; children?: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 first:pt-1 last:pb-1"><div className="min-w-40 flex-1"><p className="text-sm font-semibold break-words">{title}</p>{detail && <div className="mt-1 text-sm break-words whitespace-pre-line text-muted-foreground">{detail}</div>}</div>{children && <div className="flex flex-wrap items-center gap-2">{children}</div>}</div>
}
export function Badge({ children }: { children: ReactNode }) { return <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-primary">{children}</span> }
export function Hint({ children }: { children: ReactNode }) { return <p className="py-2 text-sm text-muted-foreground">{children}</p> }
