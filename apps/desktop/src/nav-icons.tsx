import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { NavLink } from 'react-router-dom'
import LottieModule, { type LottieRefCurrentProps } from 'lottie-react'
import { animate } from 'motion/react'
import home from './lottie/home.json'
import folder from './lottie/folder.json'
import download from './lottie/download-v2.json'
import image from './lottie/image.json'
import archive from './lottie/inbox.json'
import users from './lottie/users.json'
import smartphone from './lottie/smartphone.json'
import globe from './lottie/globe.json'
import clock from './lottie/clock.json'
import settings from './lottie/settings.json'

// Vite's development and production builds can expose the Lottie export differently.
const Lottie = typeof LottieModule === 'function' ? LottieModule : (LottieModule as { default: typeof LottieModule }).default

// Keep the motion recognizable without playing the parts that spin, shake,
// or change the icon's silhouette. Some assets already peak in a few frames.
const icons = {
  house: { data: home, peak: 21 },
  folder: { data: folder, peak: 5.5 },
  download: { data: download, peak: 7 },
  images: { data: image, peak: 9 },
  folderOpen: { data: archive, peak: 6 },
  users: { data: users, peak: 8 },
  smartphone: { data: smartphone, peak: 2 },
  globe: { data: globe, peak: 5.5 },
  history: { data: clock, peak: 4 },
  settings: { data: settings, peak: 22 },
} as const

const HOVER_DELAY_MS = 145
const MOTION_DURATION = 0.62
const MOTION_PEAK_AT = 0.43

const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
const subscribeToReducedMotion = (listener: () => void) => {
  reducedMotionQuery.addEventListener('change', listener)
  return () => reducedMotionQuery.removeEventListener('change', listener)
}
const getReducedMotion = () => reducedMotionQuery.matches

export function SidebarLink({ to, label, icon }: { to: string; label: string; icon: keyof typeof icons }) {
  const reduceMotion = useSyncExternalStore(subscribeToReducedMotion, getReducedMotion)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const player = useRef<LottieRefCurrentProps>(null)
  const playback = useRef<{ stop: () => void } | null>(null)
  const { data, peak } = icons[icon]
  const active = !reduceMotion && (hovered || focused)

  useEffect(() => {
    if (reduceMotion) player.current?.goToAndStop(0, true)
    return () => {
      playback.current?.stop()
      playback.current = null
    }
  }, [reduceMotion, icon])

  useEffect(() => {
    if (!active) return
    const timer = window.setTimeout(() => {
      const lottie = player.current
      if (!lottie?.animationLoaded || playback.current) return
      playback.current = animate(0, [0, peak, 0], {
        duration: MOTION_DURATION,
        times: [0, MOTION_PEAK_AT, 1],
        // Start with a visible response, slow at the turn, and ease back to rest.
        ease: [[0.25, 0.18, 0.45, 1], [0.42, 0, 0.36, 1]],
        onUpdate: frame => lottie.goToAndStop(frame, true),
        onComplete: () => { playback.current = null },
      })
    }, focused ? 0 : HOVER_DELAY_MS)
    // Cancel a pending hover, but let a running animation settle to its first frame.
    return () => window.clearTimeout(timer)
  }, [active, focused, hovered, peak])

  return <NavLink to={to} end={to === '/'} aria-label={label} title={label} className="sidebar-link"
    onPointerEnter={event => { if (event.pointerType === 'mouse') setHovered(true) }}
    onPointerLeave={() => setHovered(false)}
    onFocus={event => setFocused(event.currentTarget.matches(':focus-visible'))}
    onBlur={() => setFocused(false)}>
    <Lottie lottieRef={player} animationData={data} autoplay={false} loop={false} aria-hidden="true"
      className="nav-icon pointer-events-none size-6 [&_path]:stroke-current [&_path[fill='rgb(0,0,0)']]:fill-current" />
    <span className="hidden md:inline">{label}</span>
  </NavLink>
}
