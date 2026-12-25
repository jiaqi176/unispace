// 动态图标通用组件（PC 端）：播放 useAnimations 的 Lottie 素材。
// 素材来自 useanimations.com（MIT 许可），已随应用打包在 ./lottie 目录。
// 交互规则与 useAnimations 官网一致：
// - hover：悬停/键盘聚焦正向播放，移出反向播放（如文件夹、设置、回收站）。
// - replay：悬停/聚焦/点击时从头播放一次（如刷新、下载、箭头）。
// - loop：持续循环，仅在需要时播放（如加载指示）。
// - toggle：active 变化时播放一次，受控显示结束帧（如菜单开关）。
// 系统开启「减少动态效果」时一律静止：hover/replay 不播放，
// toggle 直接显示结束帧，loop 停在第一帧，由调用方保留文字/颜色反馈。
import { useEffect, useRef, useState, type CSSProperties, type FocusEvent, type HTMLAttributes, type PointerEvent, type ReactNode } from 'react'
import LottieModule, {type LottieRefCurrentProps} from 'lottie-react'
import { useReducedMotion } from 'motion/react'

// Vite 开发模式有时会把 UMD 包的导出对象作为默认导入。
const Lottie = typeof LottieModule === 'function' ? LottieModule : (LottieModule as {default: typeof LottieModule}).default

export type IconInteraction = 'hover' | 'replay' | 'loop' | 'toggle'

const modules = {
  home: {data: () => import('./lottie/home.json'), interaction: 'hover'},
  folder: {data: () => import('./lottie/folder.json'), interaction: 'hover'},
  download: {data: () => import('./lottie/download.json'), interaction: 'replay'},
  downloadCloud: {data: () => import('./lottie/download-cloud.json'), interaction: 'replay'},
  upload: {data: () => import('./lottie/upload.json'), interaction: 'replay'},
  image: {data: () => import('./lottie/image.json'), interaction: 'replay'},
  cast: {data: () => import('./lottie/cast.json'), interaction: 'replay'},
  server: {data: () => import('./lottie/server.json'), interaction: 'replay'},
  users: {data: () => import('./lottie/users.json'), interaction: 'replay'},
  user: {data: () => import('./lottie/user.json'), interaction: 'replay'},
  userCheck: {data: () => import('./lottie/user-check.json'), interaction: 'replay'},
  smartphone: {data: () => import('./lottie/smartphone.json'), interaction: 'replay'},
  monitor: {data: () => import('./lottie/monitor.json'), interaction: 'replay'},
  hardDrive: {data: () => import('./lottie/hard-drive.json'), interaction: 'replay'},
  globe: {data: () => import('./lottie/globe.json'), interaction: 'loop'},
  settings: {data: () => import('./lottie/settings.json'), interaction: 'hover'},
  clock: {data: () => import('./lottie/clock.json'), interaction: 'replay'},
  activity: {data: () => import('./lottie/activity.json'), interaction: 'loop'},
  check: {data: () => import('./lottie/check.json'), interaction: 'replay'},
  checkCircle: {data: () => import('./lottie/check-circle.json'), interaction: 'replay'},
  refresh: {data: () => import('./lottie/refresh.json'), interaction: 'replay'},
  copy: {data: () => import('./lottie/copy.json'), interaction: 'hover'},
  send: {data: () => import('./lottie/send.json'), interaction: 'replay'},
  share: {data: () => import('./lottie/share.json'), interaction: 'hover'},
  trash: {data: () => import('./lottie/trash.json'), interaction: 'hover'},
  delete: {data: () => import('./lottie/delete.json'), interaction: 'replay'},
  chevronLeft: {data: () => import('./lottie/chevron-left.json'), interaction: 'replay'},
  chevronRight: {data: () => import('./lottie/chevron-right.json'), interaction: 'replay'},
  chevronsLeft: {data: () => import('./lottie/chevrons-left.json'), interaction: 'replay'},
  chevronsRight: {data: () => import('./lottie/chevrons-right.json'), interaction: 'replay'},
  arrowRight: {data: () => import('./lottie/arrow-right.json'), interaction: 'replay'},
  file: {data: () => import('./lottie/file.json'), interaction: 'replay'},
  fileText: {data: () => import('./lottie/file-text.json'), interaction: 'replay'},
  music: {data: () => import('./lottie/music.json'), interaction: 'replay'},
  video: {data: () => import('./lottie/video.json'), interaction: 'replay'},
  archive: {data: () => import('./lottie/archive.json'), interaction: 'hover'},
  loading: {data: () => import('./lottie/loading.json'), interaction: 'loop'},
  loadingV2: {data: () => import('./lottie/loading-v2.json'), interaction: 'loop'},
  playPause: {data: () => import('./lottie/play-pause.json'), interaction: 'toggle'},
  star: {data: () => import('./lottie/star.json'), interaction: 'toggle'},
  heart: {data: () => import('./lottie/heart.json'), interaction: 'toggle'},
  zap: {data: () => import('./lottie/zap.json'), interaction: 'replay'},
  wifi: {data: () => import('./lottie/wifi.json'), interaction: 'replay'},
  bluetooth: {data: () => import('./lottie/bluetooth.json'), interaction: 'replay'},
  externalLink: {data: () => import('./lottie/external-link.json'), interaction: 'replay'},
  edit: {data: () => import('./lottie/edit.json'), interaction: 'hover'},
  maximize2: {data: () => import('./lottie/maximize-2.json'), interaction: 'replay'},
  menu: {data: () => import('./lottie/menu.json'), interaction: 'toggle'},
  folderPlus: {data: () => import('./lottie/folder-plus.json'), interaction: 'replay'},
  folderMinus: {data: () => import('./lottie/folder-minus.json'), interaction: 'replay'},
  printer: {data: () => import('./lottie/printer.json'), interaction: 'replay'},
  box: {data: () => import('./lottie/box.json'), interaction: 'replay'},
  inbox: {data: () => import('./lottie/inbox.json'), interaction: 'replay'},
  skipForward: {data: () => import('./lottie/skip-forward.json'), interaction: 'replay'},
  skipBack: {data: () => import('./lottie/skip-back.json'), interaction: 'replay'},
  plusCircle: {data: () => import('./lottie/plus-circle.json'), interaction: 'replay'},
  xSquare: {data: () => import('./lottie/x-square.json'), interaction: 'replay'},
  searchToX: {data: () => import('./lottie/search-to-x.json'), interaction: 'toggle'},
  lock: {data: () => import('./lottie/lock.json'), interaction: 'toggle'},
} as const satisfies Record<string, {data: () => Promise<{default: unknown}>; interaction: IconInteraction}>

export type AnimatedIconName = keyof typeof modules
const interactionOf = (name: AnimatedIconName): IconInteraction => modules[name].interaction
const loadData = (name: AnimatedIconName) => modules[name].data()

// 素材按需加载；未就绪前返回 null，由调用方占位。
function useIconData(name: AnimatedIconName) {
  const [animationData, setAnimationData] = useState<unknown>(null)
  useEffect(() => {
    let current = true
    void loadData(name).then(module => { if (current) setAnimationData(() => module.default) }).catch(() => {})
    return () => { current = false }
  }, [name])
  return animationData
}

const iconStyle = (size: number, style?: CSSProperties): CSSProperties => ({width: size, height: size, flexShrink: 0, ...style})

// 素材画布留白较大，统一放大到接近图标满幅显示。
const scaledStyle = (size: number, factor: number, style?: CSSProperties): CSSProperties => ({width: Math.round(size * factor), height: Math.round(size * factor), flexShrink: 0, ...style})

// 独立播放的动态图标：loop 类持续循环，其余交互由外层按钮事件驱动。
export function AnimatedIcon({name, size = 17, className, style}: {
  name: AnimatedIconName; size?: number; className?: string; style?: CSSProperties;
}) {
  const reduce = !!useReducedMotion()
  const animationData = useIconData(name)
  if (animationData == null) {
    return <span aria-hidden="true" className={className} style={{display: 'inline-block', ...iconStyle(size, style)}} />
  }
  const looping = interactionOf(name) === 'loop'
  return <Lottie
    animationData={animationData}
    loop={looping}
    autoplay={looping && !reduce}
    className={`text-current [&_path]:stroke-current [&_path[fill='rgb(0,0,0)']]:fill-current ${className ?? ''}`}
    style={scaledStyle(size, 1.35, style)}
    rendererSettings={{preserveAspectRatio: 'xMidYMid meet'}}
  />
}

// 在真实的外层控件上绑定事件，只给正在交互的图标创建播放器。
// 文件列表等密集界面可提供静态 SVG，覆盖加载中、加载失败和减少动态效果。
export function AnimatedHoverIcon({name, size = 17, className, style, fallback, render}: {
  name: AnimatedIconName; size?: number; className?: string; style?: CSSProperties;
  fallback?: ReactNode;
  render?: (eventProps: Pick<HTMLAttributes<HTMLElement>, 'onPointerEnter' | 'onPointerLeave' | 'onFocus' | 'onBlur'>, icon: ReactNode) => ReactNode;
}) {
  const reduce = !!useReducedMotion()
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const eventProps = {
    onPointerEnter: (event: PointerEvent<HTMLElement>) => { if (event.pointerType === 'mouse') setHovered(true) },
    onPointerLeave: () => setHovered(false),
    onFocus: (event: FocusEvent<HTMLElement>) => { if (event.target.matches(':focus-visible')) setFocused(true) },
    onBlur: () => setFocused(false),
  }
  const icon = <span aria-hidden="true" className={className} style={{display: 'inline-grid', placeItems: 'center', ...iconStyle(size, style)}}>
    {!reduce && (hovered || focused) ? <HoverPlayback key={name} name={name} fallback={fallback} /> : fallback}
  </span>
  return render ? <>{render(eventProps, icon)}</> : <span {...eventProps}>{icon}</span>
}

function HoverPlayback({name, fallback}: {name: AnimatedIconName; fallback?: ReactNode}) {
  const animationData = useIconData(name)
  const [ready, setReady] = useState(false)
  return <>
    {!ready && fallback}
    {animationData != null && <Lottie
      animationData={animationData}
      loop={false}
      autoplay
      onDOMLoaded={() => setReady(true)}
      className="pointer-events-none [&_path]:stroke-current [&_path[fill='rgb(0,0,0)']]:fill-current"
      style={{gridArea: '1 / 1', width: '92%', height: '92%', visibility: ready ? 'visible' : 'hidden'}}
      rendererSettings={{preserveAspectRatio: 'xMidYMid meet'}}
    />}
  </>
}

// 点击重播：操作型按钮（刷新、下载、导出等）点击时从头播放一次。
// 播放失败或减少动态效果时静默跳过，不影响按钮原有行为。
export function useReplayOn(name: AnimatedIconName | null) {
  const reduce = !!useReducedMotion()
  const ref = useRef<LottieRefCurrentProps>(null)
  const [animationData, setAnimationData] = useState<unknown>(null)
  useEffect(() => {
    if (!name) { setAnimationData(null); return }
    let current = true
    void loadData(name).then(module => { if (current) setAnimationData(() => module.default) }).catch(() => {})
    return () => { current = false }
  }, [name])
  const replay = () => {
    if (reduce || !animationData) return
    const player = ref.current
    if (!player) return
    player.goToAndPlay(0, true)
  }
  return {ref, animationData, replay}
}