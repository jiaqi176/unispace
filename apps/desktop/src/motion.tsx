import { motion, useReducedMotion } from 'motion/react'
import type { HTMLMotionProps } from 'motion/react'
import type { ComponentType } from 'react'

export const easeOut = [0.22, 1, 0.36, 1] as const

// 页面入场：随侧栏导航方向从一侧滑入（1 前进 / -1 后退），形成空间连续感。
export function PageEntrance({ direction = 0, children, ...props }: HTMLMotionProps<'div'> & { direction?: number }) {
  const reduce = useReducedMotion()
  return <motion.div {...props}
    initial={reduce ? false : { opacity: 0, x: direction * 18 }}
    animate={{ opacity: 1, x: 0 }}
    transition={{ duration: reduce ? 0 : 0.2, ease: easeOut }}>{children}</motion.div>
}

// 数据区块入场：轻微的淡入上浮，用于面板、卡片等成组内容。as 可指定语义标签（如 section）。
export function Reveal({ children, delay = 0, className, as: Tag = 'div', ...props }: HTMLMotionProps<'div'> & { delay?: number; as?: 'div' | 'section' }) {
  const reduce = useReducedMotion()
  const Component = (Tag === 'section' ? motion.section : motion.div) as ComponentType<HTMLMotionProps<'div'>>
  return <Component {...props} className={className}
    initial={reduce ? false : { opacity: 0, y: 6 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: reduce ? 0 : 0.18, delay: reduce ? 0 : delay, ease: easeOut }}>{children}</Component>
}

// 交错容器：为带 variants 的直接子项设置进入顺序（列表行、卡片等）。as 可指定语义标签（如 ul）。
export function Stagger({ children, className, step = 0.03, delay = 0, as: Tag = 'div' }: { children: React.ReactNode; className?: string; step?: number; delay?: number; as?: 'div' | 'ul' }) {
  const reduce = useReducedMotion()
  const Component = (Tag === 'ul' ? motion.ul : motion.div) as ComponentType<HTMLMotionProps<'div'>>
  if (reduce) return <Tag className={className}>{children}</Tag>
  return <Component className={className} initial="hidden"
    animate="visible" variants={{ hidden: {}, visible: { transition: { delayChildren: delay, staggerChildren: step } } }}>
    {children}
  </Component>
}

export function StaggerItem({ children, className, as: Tag = 'div', ...props }: HTMLMotionProps<'div'> & { as?: 'div' | 'li' }) {
  const reduce = useReducedMotion()
  const Component = (Tag === 'li' ? motion.li : motion.div) as ComponentType<HTMLMotionProps<'div'>>
  return <Component {...props} className={className}
    variants={{ hidden: reduce ? {} : { opacity: 0, y: 5 }, visible: { opacity: 1, y: 0, transition: { duration: 0.16, ease: easeOut } } }}>
    {children}
  </Component>
}

// 纯淡入：用于状态条、提示等即时反馈，避免位移带来的跳动。
export function Fade({ children, delay = 0, duration = 0.16, className, ...props }: HTMLMotionProps<'div'> & { delay?: number; duration?: number }) {
  const reduce = useReducedMotion()
  return <motion.div {...props} className={className}
    initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }}
    transition={{ duration: reduce ? 0 : duration, delay: reduce ? 0 : delay, ease: easeOut }}>{children}</motion.div>
}

type EntranceProps = HTMLMotionProps<'div'> & { variant?: 'page' | 'panel' | 'feedback' }
export function Entrance({ variant = 'feedback', children, className, role, ...props }: EntranceProps) {
  const reduce = useReducedMotion()
  return <motion.div {...props} className={className} role={role}
    initial={reduce ? false : variant === 'panel' ? { opacity: 0.78, y: 8 } : { opacity: 0.78 }}
    animate={variant === 'panel' ? { opacity: 1, y: 0 } : { opacity: 1 }}
    transition={{ duration: reduce ? 0 : variant === 'feedback' ? 0.13 : 0.2, ease: easeOut }}>{children}</motion.div>
}

export function OperationProgress({ label, percent }: { label: string; percent?: number }) {
  const reduce = useReducedMotion()
  return <div className="operation-progress" role="progressbar" aria-label={label}
    aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
    {percent !== undefined && <motion.span initial={false} animate={{ scaleX: percent / 100 }}
      transition={{ duration: reduce ? 0 : 0.18, ease: easeOut }} />}
  </div>
}