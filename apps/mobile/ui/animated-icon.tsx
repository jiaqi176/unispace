// 动态图标通用组件（移动端）：播放 useAnimations 的 Lottie 素材。
// 素材来自 useanimations.com（MIT 许可），已随应用打包在 ../assets/lottie 目录。
// 交互规则与 useAnimations 官网一致，并适配 RN 原生能力：
// - hover：按下时正向播放（如文件夹、设置、回收站）。
// - replay：按下时从头播放一次（如刷新、下载、箭头）。
// - loop：持续循环，仅在需要时播放（如加载指示）。
// - toggle：受控显示，state 变化时播放一次（如菜单开关）。
// 注意：RN 原生只暴露 play/reset/pause/resume，没有反向播放，
// 因此「松开反向播回」在移动端降级为松开即 reset 回到首帧。
// 系统开启「减少动态效果」时一律静止：hover/replay 不播放，
// toggle 直接显示结束帧，loop 停在第一帧，由调用方保留文字/颜色反馈。
import Lottie, {type AnimationObject} from 'lottie-react-native';
import React, {useRef} from 'react';
import {StyleSheet, View, type StyleProp, type ViewStyle} from 'react-native';
import {useReducedMotion} from './Motion';

export type IconInteraction = 'hover' | 'replay' | 'loop' | 'toggle';

// 素材按 useAnimations 图标 id 命名（kebab-case），interaction 与官网一致。
const modules = {
  home: {data: () => require('../assets/lottie/home.json'), interaction: 'hover'},
  folder: {data: () => require('../assets/lottie/folder.json'), interaction: 'hover'},
  download: {data: () => require('../assets/lottie/download-cloud.json'), interaction: 'replay'},
  downloadV2: {data: () => require('../assets/lottie/download-v2.json'), interaction: 'replay'},
  upload: {data: () => require('../assets/lottie/upload.json'), interaction: 'replay'},
  uploadCloud: {data: () => require('../assets/lottie/upload-cloud.json'), interaction: 'replay'},
  image: {data: () => require('../assets/lottie/image.json'), interaction: 'replay'},
  cast: {data: () => require('../assets/lottie/cast.json'), interaction: 'replay'},
  airplay: {data: () => require('../assets/lottie/airplay.json'), interaction: 'loop'},
  tv: {data: () => require('../assets/lottie/tv.json'), interaction: 'replay'},
  server: {data: () => require('../assets/lottie/server.json'), interaction: 'replay'},
  users: {data: () => require('../assets/lottie/users.json'), interaction: 'replay'},
  user: {data: () => require('../assets/lottie/user.json'), interaction: 'replay'},
  userCheck: {data: () => require('../assets/lottie/user-check.json'), interaction: 'replay'},
  smartphone: {data: () => require('../assets/lottie/smartphone.json'), interaction: 'replay'},
  monitor: {data: () => require('../assets/lottie/monitor.json'), interaction: 'replay'},
  hardDrive: {data: () => require('../assets/lottie/hard-drive.json'), interaction: 'replay'},
  globe: {data: () => require('../assets/lottie/globe.json'), interaction: 'loop'},
  settings: {data: () => require('../assets/lottie/settings.json'), interaction: 'hover'},
  clock: {data: () => require('../assets/lottie/clock.json'), interaction: 'replay'},
  activity: {data: () => require('../assets/lottie/activity.json'), interaction: 'loop'},
  check: {data: () => require('../assets/lottie/check.json'), interaction: 'replay'},
  checkCircle: {data: () => require('../assets/lottie/check-circle.json'), interaction: 'replay'},
  shield: {data: () => require('../assets/lottie/shield.json'), interaction: 'replay'},
  refresh: {data: () => require('../assets/lottie/refresh.json'), interaction: 'replay'},
  copy: {data: () => require('../assets/lottie/copy.json'), interaction: 'hover'},
  send: {data: () => require('../assets/lottie/send.json'), interaction: 'replay'},
  share: {data: () => require('../assets/lottie/share.json'), interaction: 'hover'},
  trash: {data: () => require('../assets/lottie/trash.json'), interaction: 'hover'},
  trashV2: {data: () => require('../assets/lottie/trash-v2.json'), interaction: 'hover'},
  delete: {data: () => require('../assets/lottie/delete.json'), interaction: 'replay'},
  chevronLeft: {data: () => require('../assets/lottie/chevron-left.json'), interaction: 'replay'},
  chevronRight: {data: () => require('../assets/lottie/chevron-right.json'), interaction: 'replay'},
  chevronsLeft: {data: () => require('../assets/lottie/chevrons-left.json'), interaction: 'replay'},
  chevronsRight: {data: () => require('../assets/lottie/chevrons-right.json'), interaction: 'replay'},
  arrowRight: {data: () => require('../assets/lottie/arrow-right.json'), interaction: 'replay'},
  arrowUp: {data: () => require('../assets/lottie/arrow-up.json'), interaction: 'replay'},
  arrowDown: {data: () => require('../assets/lottie/arrow-down.json'), interaction: 'replay'},
  file: {data: () => require('../assets/lottie/file.json'), interaction: 'replay'},
  fileText: {data: () => require('../assets/lottie/file-text.json'), interaction: 'replay'},
  music: {data: () => require('../assets/lottie/music.json'), interaction: 'replay'},
  video: {data: () => require('../assets/lottie/video.json'), interaction: 'replay'},
  archive: {data: () => require('../assets/lottie/archive.json'), interaction: 'hover'},
  loading: {data: () => require('../assets/lottie/loading.json'), interaction: 'loop'},
  loadingV2: {data: () => require('../assets/lottie/loading-v2.json'), interaction: 'loop'},
  playPause: {data: () => require('../assets/lottie/play-pause.json'), interaction: 'toggle'},
  playPauseCircle: {data: () => require('../assets/lottie/play-pause-circle.json'), interaction: 'toggle'},
  star: {data: () => require('../assets/lottie/star.json'), interaction: 'toggle'},
  heart: {data: () => require('../assets/lottie/heart.json'), interaction: 'toggle'},
  zap: {data: () => require('../assets/lottie/zap.json'), interaction: 'replay'},
  wifi: {data: () => require('../assets/lottie/wifi.json'), interaction: 'replay'},
  wifiOff: {data: () => require('../assets/lottie/wifi-off.json'), interaction: 'toggle'},
  bluetooth: {data: () => require('../assets/lottie/bluetooth.json'), interaction: 'replay'},
  externalLink: {data: () => require('../assets/lottie/external-link.json'), interaction: 'replay'},
  edit: {data: () => require('../assets/lottie/edit.json'), interaction: 'hover'},
  edit2: {data: () => require('../assets/lottie/edit-2.json'), interaction: 'replay'},
  maximize2: {data: () => require('../assets/lottie/maximize-2.json'), interaction: 'replay'},
  menu: {data: () => require('../assets/lottie/menu.json'), interaction: 'toggle'},
  menuV2: {data: () => require('../assets/lottie/menu-v2.json'), interaction: 'toggle'},
  moreVertical: {data: () => require('../assets/lottie/more-vertical.json'), interaction: 'loop'},
  moreHorizontal: {data: () => require('../assets/lottie/more-horizontal.json'), interaction: 'loop'},
  folderPlus: {data: () => require('../assets/lottie/folder-plus.json'), interaction: 'replay'},
  folderMinus: {data: () => require('../assets/lottie/folder-minus.json'), interaction: 'replay'},
  printer: {data: () => require('../assets/lottie/printer.json'), interaction: 'replay'},
  box: {data: () => require('../assets/lottie/box.json'), interaction: 'replay'},
  inbox: {data: () => require('../assets/lottie/inbox.json'), interaction: 'replay'},
  skipForward: {data: () => require('../assets/lottie/skip-forward.json'), interaction: 'replay'},
  skipBack: {data: () => require('../assets/lottie/skip-back.json'), interaction: 'replay'},
  plusCircle: {data: () => require('../assets/lottie/plus-circle.json'), interaction: 'replay'},
  xSquare: {data: () => require('../assets/lottie/x-square.json'), interaction: 'replay'},
  xOctagon: {data: () => require('../assets/lottie/x-octagon.json'), interaction: 'replay'},
  searchToX: {data: () => require('../assets/lottie/search-to-x.json'), interaction: 'toggle'},
  lock: {data: () => require('../assets/lottie/lock.json'), interaction: 'toggle'},
  grid: {data: () => require('../assets/lottie/grid.json'), interaction: 'replay'},
  list: {data: () => require('../assets/lottie/list.json'), interaction: 'replay'},
  columns: {data: () => require('../assets/lottie/columns.json'), interaction: 'replay'},
  layout: {data: () => require('../assets/lottie/layout.json'), interaction: 'replay'},
  table: {data: () => require('../assets/lottie/table.json'), interaction: 'replay'},
  filter: {data: () => require('../assets/lottie/filter.json'), interaction: 'replay'},
  camera: {data: () => require('../assets/lottie/camera.json'), interaction: 'replay'},
  disc: {data: () => require('../assets/lottie/disc.json'), interaction: 'replay'},
  headphones: {data: () => require('../assets/lottie/headphones.json'), interaction: 'replay'},
  film: {data: () => require('../assets/lottie/film.json'), interaction: 'replay'},
  save: {data: () => require('../assets/lottie/save.json'), interaction: 'replay'},
  bookmark: {data: () => require('../assets/lottie/bookmark.json'), interaction: 'toggle'},
  award: {data: () => require('../assets/lottie/award.json'), interaction: 'replay'},
  cloud: {data: () => require('../assets/lottie/cloud.json'), interaction: 'loop'},
  cloudOff: {data: () => require('../assets/lottie/cloud-off.json'), interaction: 'toggle'},
  database: {data: () => require('../assets/lottie/database.json'), interaction: 'replay'},
  layers: {data: () => require('../assets/lottie/layers.json'), interaction: 'replay'},
  code: {data: () => require('../assets/lottie/code.json'), interaction: 'replay'},
  terminal: {data: () => require('../assets/lottie/terminal.json'), interaction: 'loop'},
  command: {data: () => require('../assets/lottie/command.json'), interaction: 'replay'},
  battery: {data: () => require('../assets/lottie/battery.json'), interaction: 'replay'},
  batteryCharging: {data: () => require('../assets/lottie/battery-charging.json'), interaction: 'replay'},
  cpu: {data: () => require('../assets/lottie/cpu.json'), interaction: 'replay'},
  tablet: {data: () => require('../assets/lottie/tablet.json'), interaction: 'replay'},
  watch: {data: () => require('../assets/lottie/watch.json'), interaction: 'replay'},
  moon: {data: () => require('../assets/lottie/moon.json'), interaction: 'replay'},
  sun: {data: () => require('../assets/lottie/sun.json'), interaction: 'replay'},
  info: {data: () => require('../assets/lottie/info.json'), interaction: 'hover'},
  help: {data: () => require('../assets/lottie/help.json'), interaction: 'loop'},
  alertCircle: {data: () => require('../assets/lottie/alert-circle.json'), interaction: 'loop'},
  alertTriangle: {data: () => require('../assets/lottie/alert-triangle.json'), interaction: 'loop'},
  error: {data: () => require('../assets/lottie/error.json'), interaction: 'loop'},
  mail: {data: () => require('../assets/lottie/mail.json'), interaction: 'hover'},
  link: {data: () => require('../assets/lottie/link.json'), interaction: 'replay'},
  key: {data: () => require('../assets/lottie/key.json'), interaction: 'replay'},
  flag: {data: () => require('../assets/lottie/flag.json'), interaction: 'replay'},
  target: {data: () => require('../assets/lottie/target.json'), interaction: 'replay'},
  mapPin: {data: () => require('../assets/lottie/map-pin.json'), interaction: 'replay'},
  navigation: {data: () => require('../assets/lottie/navigation.json'), interaction: 'replay'},
  explore: {data: () => require('../assets/lottie/explore.json'), interaction: 'hover'},
  aperture: {data: () => require('../assets/lottie/aperture.json'), interaction: 'replay'},
  percent: {data: () => require('../assets/lottie/percent.json'), interaction: 'replay'},
  tag: {data: () => require('../assets/lottie/tag.json'), interaction: 'replay'},
  gift: {data: () => require('../assets/lottie/gift.json'), interaction: 'replay'},
  truck: {data: () => require('../assets/lottie/truck.json'), interaction: 'replay'},
  shoppingBag: {data: () => require('../assets/lottie/shopping-bag.json'), interaction: 'replay'},
  shoppingCart: {data: () => require('../assets/lottie/shopping-cart.json'), interaction: 'replay'},
  creditCard: {data: () => require('../assets/lottie/credit-card.json'), interaction: 'replay'},
  briefcase: {data: () => require('../assets/lottie/briefcase.json'), interaction: 'replay'},
  package: {data: () => require('../assets/lottie/package.json'), interaction: 'replay'},
  barChart: {data: () => require('../assets/lottie/bar-chart.json'), interaction: 'replay'},
  pieChart: {data: () => require('../assets/lottie/pie-chart.json'), interaction: 'replay'},
  trendingUp: {data: () => require('../assets/lottie/trending-up.json'), interaction: 'replay'},
  trendingDown: {data: () => require('../assets/lottie/trending-down.json'), interaction: 'replay'},
  hash: {data: () => require('../assets/lottie/hash.json'), interaction: 'replay'},
  type: {data: () => require('../assets/lottie/type.json'), interaction: 'replay'},
  atSign: {data: () => require('../assets/lottie/at-sign.json'), interaction: 'replay'},
  messageCircle: {data: () => require('../assets/lottie/message-circle.json'), interaction: 'replay'},
  messageSquare: {data: () => require('../assets/lottie/message-square.json'), interaction: 'replay'},
  phone: {data: () => require('../assets/lottie/phone.json'), interaction: 'replay'},
  phoneCall: {data: () => require('../assets/lottie/phone-call.json'), interaction: 'replay'},
  rss: {data: () => require('../assets/lottie/rss.json'), interaction: 'replay'},
  voicemail: {data: () => require('../assets/lottie/voicemail.json'), interaction: 'replay'},
  wind: {data: () => require('../assets/lottie/wind.json'), interaction: 'replay'},
  umbrella: {data: () => require('../assets/lottie/umbrella.json'), interaction: 'replay'},
  thermometer: {data: () => require('../assets/lottie/thermometer.json'), interaction: 'replay'},
  droplet: {data: () => require('../assets/lottie/droplet.json'), interaction: 'replay'},
  sunrise: {data: () => require('../assets/lottie/sunrise.json'), interaction: 'replay'},
  sunset: {data: () => require('../assets/lottie/sunset.json'), interaction: 'replay'},
  smile: {data: () => require('../assets/lottie/smile.json'), interaction: 'replay'},
  frown: {data: () => require('../assets/lottie/frown.json'), interaction: 'replay'},
  meh: {data: () => require('../assets/lottie/meh.json'), interaction: 'replay'},
  scrollDown: {data: () => require('../assets/lottie/scroll-down.json'), interaction: 'loop'},
  infinity: {data: () => require('../assets/lottie/infinity.json'), interaction: 'loop'},
  circle: {data: () => require('../assets/lottie/circle.json'), interaction: 'replay'},
  square: {data: () => require('../assets/lottie/square.json'), interaction: 'replay'},
  triangle: {data: () => require('../assets/lottie/triangle.json'), interaction: 'replay'},
  hexagon: {data: () => require('../assets/lottie/hexagon.json'), interaction: 'replay'},
  octagon: {data: () => require('../assets/lottie/octagon.json'), interaction: 'replay'},
  divide: {data: () => require('../assets/lottie/divide.json'), interaction: 'replay'},
  move: {data: () => require('../assets/lottie/move.json'), interaction: 'replay'},
  mousePointer: {data: () => require('../assets/lottie/mouse-pointer.json'), interaction: 'replay'},
  penTool: {data: () => require('../assets/lottie/pen-tool.json'), interaction: 'replay'},
  scissors: {data: () => require('../assets/lottie/scissors.json'), interaction: 'replay'},
  crop: {data: () => require('../assets/lottie/crop.json'), interaction: 'replay'},
  sidebar: {data: () => require('../assets/lottie/sidebar.json'), interaction: 'replay'},
  logIn: {data: () => require('../assets/lottie/log-in.json'), interaction: 'replay'},
  logOut: {data: () => require('../assets/lottie/log-out.json'), interaction: 'replay'},
  clipboard: {data: () => require('../assets/lottie/clipboard.json'), interaction: 'replay'},
  book: {data: () => require('../assets/lottie/book.json'), interaction: 'replay'},
  bookOpen: {data: () => require('../assets/lottie/book-open.json'), interaction: 'replay'},
  paperclip: {data: () => require('../assets/lottie/paperclip.json'), interaction: 'replay'},
  userMinus: {data: () => require('../assets/lottie/user-minus.json'), interaction: 'replay'},
  userPlus: {data: () => require('../assets/lottie/user-plus.json'), interaction: 'replay'},
  userX: {data: () => require('../assets/lottie/user-x.json'), interaction: 'replay'},
  fileMinus: {data: () => require('../assets/lottie/file-minus.json'), interaction: 'replay'},
  filePlus: {data: () => require('../assets/lottie/file-plus.json'), interaction: 'replay'},
  power: {data: () => require('../assets/lottie/power.json'), interaction: 'replay'},
  rotateCcw: {data: () => require('../assets/lottie/rotate-ccw.json'), interaction: 'replay'},
  rotateCw: {data: () => require('../assets/lottie/rotate-cw.json'), interaction: 'replay'},
  minus: {data: () => require('../assets/lottie/minus.json'), interaction: 'replay'},
  minusCircle: {data: () => require('../assets/lottie/minus-circle.json'), interaction: 'replay'},
  minusSquare: {data: () => require('../assets/lottie/minus-square.json'), interaction: 'replay'},
  plusSquare: {data: () => require('../assets/lottie/plus-square.json'), interaction: 'replay'},
  slash: {data: () => require('../assets/lottie/slash.json'), interaction: 'replay'},
  visibility: {data: () => require('../assets/lottie/visibility.json'), interaction: 'toggle'},
  zoomIn: {data: () => require('../assets/lottie/zoom-in.json'), interaction: 'replay'},
  zoomOut: {data: () => require('../assets/lottie/zoom-out.json'), interaction: 'replay'},
  checkBox: {data: () => require('../assets/lottie/check-box.json'), interaction: 'toggle'},
  radioButton: {data: () => require('../assets/lottie/radio-button.json'), interaction: 'toggle'},
  toggleSwitch: {data: () => require('../assets/lottie/toggle.json'), interaction: 'toggle'},
  thumbsDown: {data: () => require('../assets/lottie/thumbs-down.json'), interaction: 'replay'},
  notification: {data: () => require('../assets/lottie/notification.json'), interaction: 'toggle'},
  chevronDown: {data: () => require('../assets/lottie/chevron-down.json'), interaction: 'replay'},
  chevronUp: {data: () => require('../assets/lottie/chevron-up.json'), interaction: 'replay'},
  chevronsDown: {data: () => require('../assets/lottie/chevrons-down.json'), interaction: 'replay'},
  chevronsUp: {data: () => require('../assets/lottie/chevrons-up.json'), interaction: 'replay'},
  arrowLeft: {data: () => require('../assets/lottie/arrow-left.json'), interaction: 'replay'},
  arrowDownCircle: {data: () => require('../assets/lottie/arrow-down-circle.json'), interaction: 'replay'},
  arrowUpCircle: {data: () => require('../assets/lottie/arrow-up-circle.json'), interaction: 'replay'},
  arrowLeftCircle: {data: () => require('../assets/lottie/arrow-left-circle.json'), interaction: 'replay'},
  arrowRightCircle: {data: () => require('../assets/lottie/arrow-right-circle.json'), interaction: 'replay'},
  arrowUpLeft: {data: () => require('../assets/lottie/arrow-up-left.json'), interaction: 'replay'},
  arrowUpRight: {data: () => require('../assets/lottie/arrow-up-right.json'), interaction: 'replay'},
  arrowDownLeft: {data: () => require('../assets/lottie/arrow-down-left.json'), interaction: 'replay'},
  arrowDownRight: {data: () => require('../assets/lottie/arrow-down-right.json'), interaction: 'replay'},
  cornerDownLeft: {data: () => require('../assets/lottie/corner-down-left.json'), interaction: 'replay'},
  cornerDownRight: {data: () => require('../assets/lottie/corner-down-right.json'), interaction: 'replay'},
  cornerLeftDown: {data: () => require('../assets/lottie/corner-left-down.json'), interaction: 'replay'},
  cornerLeftUp: {data: () => require('../assets/lottie/corner-left-up.json'), interaction: 'replay'},
  cornerRightDown: {data: () => require('../assets/lottie/corner-right-down.json'), interaction: 'replay'},
  cornerRightUp: {data: () => require('../assets/lottie/corner-right-up.json'), interaction: 'replay'},
  cornerUpLeft: {data: () => require('../assets/lottie/corner-up-left.json'), interaction: 'replay'},
  cornerUpRight: {data: () => require('../assets/lottie/corner-up-right.json'), interaction: 'replay'},
  maximizeMinimize: {data: () => require('../assets/lottie/maximize-minimize.json'), interaction: 'toggle'},
  maximizeMinimizeV2: {data: () => require('../assets/lottie/maximize-minimize-v2.json'), interaction: 'toggle'},
  cameraOff: {data: () => require('../assets/lottie/camera-off.json'), interaction: 'toggle'},
  videoOff: {data: () => require('../assets/lottie/video-off.json'), interaction: 'toggle'},
  zapOff: {data: () => require('../assets/lottie/zap-off.json'), interaction: 'toggle'},
  micOff: {data: () => require('../assets/lottie/mic-off.json'), interaction: 'toggle'},
  shieldOff: {data: () => require('../assets/lottie/shield-off.json'), interaction: 'toggle'},
  cloudDrizzle: {data: () => require('../assets/lottie/cloud-drizzle.json'), interaction: 'replay'},
  cloudLightning: {data: () => require('../assets/lottie/cloud-lightning.json'), interaction: 'replay'},
  cloudRain: {data: () => require('../assets/lottie/cloud-rain.json'), interaction: 'replay'},
  cloudSnow: {data: () => require('../assets/lottie/cloud-snow.json'), interaction: 'replay'},
  speaker: {data: () => require('../assets/lottie/speaker.json'), interaction: 'replay'},
  volume: {data: () => require('../assets/lottie/volume.json'), interaction: 'toggle'},
  radio: {data: () => require('../assets/lottie/radio.json'), interaction: 'replay'},
  repeat: {data: () => require('../assets/lottie/repeat.json'), interaction: 'replay'},
  shuffle: {data: () => require('../assets/lottie/shuffle.json'), interaction: 'replay'},
  fastForward: {data: () => require('../assets/lottie/fast-forward.json'), interaction: 'replay'},
  rewind: {data: () => require('../assets/lottie/rewind.json'), interaction: 'replay'},
  stopCircle: {data: () => require('../assets/lottie/stop-circle.json'), interaction: 'replay'},
  videoV2: {data: () => require('../assets/lottie/video-v2.json'), interaction: 'replay'},
  alignLeft: {data: () => require('../assets/lottie/align-left.json'), interaction: 'replay'},
  alignCenter: {data: () => require('../assets/lottie/align-center.json'), interaction: 'replay'},
  bold: {data: () => require('../assets/lottie/bold.json'), interaction: 'replay'},
  italic: {data: () => require('../assets/lottie/italic.json'), interaction: 'replay'},
  underline: {data: () => require('../assets/lottie/underline.json'), interaction: 'replay'},
  coffee: {data: () => require('../assets/lottie/coffee.json'), interaction: 'replay'},
  tool: {data: () => require('../assets/lottie/tool.json'), interaction: 'replay'},
  lifeBuoy: {data: () => require('../assets/lottie/life-buoy.json'), interaction: 'replay'},
  anchor: {data: () => require('../assets/lottie/anchor.json'), interaction: 'replay'},
  crosshair: {data: () => require('../assets/lottie/crosshair.json'), interaction: 'replay'},
  gitBranch: {data: () => require('../assets/lottie/git-branch.json'), interaction: 'replay'},
  gitCommit: {data: () => require('../assets/lottie/git-commit.json'), interaction: 'replay'},
  gitMerge: {data: () => require('../assets/lottie/git-merge.json'), interaction: 'replay'},
  gitPullRequest: {data: () => require('../assets/lottie/git-pull-request.json'), interaction: 'replay'},
  settingsV2: {data: () => require('../assets/lottie/settings-v2.json'), interaction: 'toggle'},
  menuV3: {data: () => require('../assets/lottie/menu-v3.json'), interaction: 'toggle'},
  menuV4: {data: () => require('../assets/lottie/menu-v4.json'), interaction: 'toggle'},
} as const satisfies Record<string, {data: () => unknown; interaction: IconInteraction}>;

export type AnimatedIconName = keyof typeof modules;
const interactionOf = (name: AnimatedIconName): IconInteraction => modules[name].interaction;

// 素材为纯黑描边（无填充），加载时把描边/填充统一重着色为调用方颜色。
// require 返回的就是 Lottie 动画对象本身（无 default 包裹），直接作为 source 传入。
function tinted(name: AnimatedIconName, color: string) {
  const source = modules[name].data() as unknown as AnimationObject;
  return {source, colorFilters: [{keypath: '', color}]};
}

type LottieRef = React.ComponentRef<typeof Lottie>;

// 独立播放的动态图标：loop 类持续循环，其余静止显示首帧，由调用方驱动。
export function AnimatedIcon({name, size = 20, color = '#000000', style}: {
  name: AnimatedIconName; size?: number; color?: string; style?: StyleProp<ViewStyle>;
}) {
  const reduce = useReducedMotion();
  const looping = interactionOf(name) === 'loop';
  const {source, colorFilters} = tinted(name, color);
  return <Lottie source={source} colorFilters={colorFilters} loop={looping}
    autoPlay={looping && !reduce} resizeMode="contain" style={[{width: size, height: size}, style]}/>;
}

// 按下触发的动态图标：事件绑定在外层真实元素（按钮/列表行）上。
// 按下正向播放一次，松开复位到首帧；loop 类由 AnimatedIcon 单独处理，不走这里。
// 用 render 把图标嵌入调用方自己的按钮，保留原有样式与无障碍属性。
export function AnimatedPressIcon({name, size = 20, color = '#000000', style, render}: {
  name: AnimatedIconName; size?: number; color?: string; style?: StyleProp<ViewStyle>;
  render?: (eventProps: Record<string, unknown>, animationProps: {ref: React.RefObject<LottieRef | null>}) => React.ReactNode;
}) {
  const reduce = useReducedMotion();
  const ref = useRef<LottieRef>(null);
  const {source, colorFilters} = tinted(name, color);
  const press = () => {
    if (reduce) return;
    ref.current?.play(0);
  };
  const release = () => {
    if (reduce) return;
    // 原生无法反向播放，松开即复位到首帧，视觉上等同于「收回」。
    ref.current?.reset();
  };
  const eventProps = reduce ? {} : {onPressIn: press, onPressOut: release};
  if (render) return <>{render(eventProps, {ref})}</>;
  return <View {...eventProps} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[{width: size, height: size}, style]}>
    <Lottie ref={ref} source={source} colorFilters={colorFilters} loop={false} autoPlay={false} resizeMode="contain"
      style={StyleSheet.absoluteFill}/>
  </View>;
}

// 点击重播：操作型按钮（刷新、下载、导出等）点击时从头播放一次。
// 播放失败或减少动态效果时静默跳过，不影响按钮原有行为。
export function useReplayOn(name: AnimatedIconName | null, color = '#000000') {
  const reduce = useReducedMotion();
  const ref = useRef<LottieRef>(null);
  const replay = () => {
    if (reduce || !name) return;
    ref.current?.play(0);
  };
  const {source, colorFilters} = name ? tinted(name, color) : {source: undefined, colorFilters: []};
  return {ref, source, colorFilters, replay};
}