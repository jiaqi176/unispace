import React, {createContext, useContext, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {AccessibilityInfo, Modal, StyleSheet, type ModalProps, type ViewProps} from 'react-native';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import Animated, {Easing, useAnimatedStyle, useSharedValue, withDelay, withSpring, withTiming} from 'react-native-reanimated';

const ReducedMotion = createContext(true);
export const easeOut = Easing.out(Easing.cubic);

export function MotionProvider({children}: {children: React.ReactNode}) {
  const [reduce, setReduce] = useState(true);
  useEffect(() => {
    let current = true;
    let receivedChange = false;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', enabled => {
      receivedChange = true;
      setReduce(enabled);
    });
    AccessibilityInfo.isReduceMotionEnabled().then(enabled => {
      if (current && !receivedChange) setReduce(enabled);
    }).catch(() => {});
    return () => {
      current = false;
      subscription.remove();
    };
  }, []);
  return <ReducedMotion.Provider value={reduce}>{children}</ReducedMotion.Provider>;
}

export function useReducedMotion() {
  return useContext(ReducedMotion);
}

// 覆盖层（整页备份/相册、选择器页面等）专用：open 变 false 后保留挂载 duration 毫秒，
// 让内部 Entrance 播完退出动画再卸载，避免整页切换生硬硬切。
// 减少动态效果或 duration<=0 时立即卸载。返回的 visible 始终跟随 open，用于驱动进入/退出方向。
export function useDelayedUnmount(open: boolean, duration = 240) {
  const reduce = useReducedMotion();
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) { setMounted(true); return; }
    if (reduce || duration <= 0) { setMounted(false); return; }
    const timer = setTimeout(() => setMounted(false), duration);
    return () => clearTimeout(timer);
  }, [open, reduce, duration]);
  return {mounted, visible: open};
}

const MotionModalContext = createContext<{closing: boolean} | null>(null);
// 让弹窗内部组件感知「正在关闭」，据此播放退出动画。
export function useMotionModal() {
  return useContext(MotionModalContext);
}

// visible 从 true→false 时先保留渲染 exitDuration 毫秒，让内部 Entrance 播完退出动画再卸载，
// 避免弹层（详情、预览、诊断等）关闭瞬间消失；reduce 或 exitDuration=0 时保持旧的即时关闭。
export function MotionModal({children, visible = true, exitDuration = 240, ...props}: ModalProps & {exitDuration?: number}) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(visible);
  useEffect(() => {
    if (visible) { setShown(true); return; }
    const duration = reduce ? 0 : exitDuration;
    if (duration <= 0) { setShown(false); return; }
    setShown(true);
    const timer = setTimeout(() => setShown(false), duration);
    return () => clearTimeout(timer);
  }, [visible, reduce, exitDuration]);
  const closing = shown && !visible;
  // 关闭期 children 可能已被条件渲染成 null（如 `{details && ...}`），缓存上一帧用于播放退出动画。
  const lastChildren = useRef(children);
  if (children) lastChildren.current = children;
  // children 可能为 false/null（条件渲染），关闭期用 || 回退到缓存帧。
  const rendered = closing ? (children || lastChildren.current) : children;
  return <MotionModalContext.Provider value={{closing}}>
    <Modal {...props} visible={shown} animationType={reduce ? 'none' : 'fade'}>
      <GestureHandlerRootView style={styles.fill}>{rendered}</GestureHandlerRootView>
    </Modal>
  </MotionModalContext.Provider>;
}

// 各变体的位移基准与弹簧参数：offset 为纵向位移，opacity 为起始透明度，
// spring 控制回弹手感（damping 越小回弹越强，stiffness 越大越快）。
const entrances = {
  tab: {offset: 0, opacity: 0.82, spring: {damping: 45, stiffness: 320, mass: 0.9}},
  // 标签页切换：按导航方向做整页横滑推移，带轻微弹簧回弹，形成空间连续感。
  slide: {offset: 0, opacity: 0.9, spring: {damping: 30, stiffness: 320, mass: 1}},
  panel: {offset: 10, opacity: 0.82, spring: {damping: 42, stiffness: 300, mass: 1}},
  sheet: {offset: 20, opacity: 1, spring: {damping: 45, stiffness: 300, mass: 1}},
  feedback: {offset: 0, opacity: 0.75, spring: {damping: 28, stiffness: 260, mass: 1}},
};
type EntranceProps = ViewProps & {variant: keyof typeof entrances; transition?: string; visible?: boolean; exit?: boolean; slideFrom?: number};

export function Entrance({variant, transition, visible = true, exit = false, slideFrom = 0, style, ...props}: EntranceProps) {
  const reduce = useReducedMotion();
  // 0=进入、1=退出：进入从 slideFrom 归位（带回弹），退出向 slideFrom 推出（加速离场）。
  const progress = useSharedValue(0);
  const direction = useSharedValue(0);
  const hasEntered = useRef(false);
  // 弹窗内的 sheet 关闭时，MotionModal 广播 closing，让 Entrance 自动播退出动画，无需逐处传 exit。
  const modal = useMotionModal();
  const exiting = exit || (modal ? modal.closing : false);
  const {offset, opacity, spring} = entrances[variant];
  useLayoutEffect(() => {
    if (reduce) { progress.set(visible ? 1 : 0); direction.set(visible ? 0 : 1); return; }
    if (exiting && hasEntered.current) {
      direction.set(1);
      // 退出：从当前页位置向 slideFrom 推出，加速离场，不带回弹。
      progress.set(0);
      progress.set(withTiming(1, {duration: 200, easing: Easing.in(Easing.cubic)}));
    } else if (visible) {
      hasEntered.current = true;
      direction.set(0);
      progress.set(0);
      // 进入：位移/透明度用 spring，轻微回弹更有物理感。
      progress.set(withSpring(1, spring));
    } else if (exiting) {
      progress.set(0);
    }
    // visible=false 且非 exiting 时保持当前 progress（通常配合 hidden 样式，不可见）。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offset, opacity, progress, reduce, transition, visible, exiting, spring]);

  const motionStyle = useAnimatedStyle(() => {
    const p = progress.get();
    if (reduce) return {opacity: 1, transform: []};
    if (direction.get() === 1) {
      // 退出：translateX 0 → slideFrom，opacity 1 → 0。
      return {opacity: 1 - p, transform: [{translateX: slideFrom * p}, {translateY: offset * p}]};
    }
    // 进入：translateX slideFrom → 0，opacity opacity → 1。
    return {opacity: opacity + (1 - opacity) * p, transform: [{translateX: slideFrom * (1 - p)}, {translateY: offset * (1 - p)}]};
  });
  return <Animated.View {...props} style={reduce ? style : [style, motionStyle]}/>;
}

// 淡入用于加载、空态或操作反馈，不应用到逐行滚动的列表项。
export function Fade({children, delay = 0, duration = 180, style, ...props}: ViewProps & {children?: React.ReactNode; delay?: number; duration?: number}) {
  const reduce = useReducedMotion();
  const opacity = useSharedValue(reduce ? 1 : 0);
  useLayoutEffect(() => {
    opacity.set(1);
    if (!reduce) {
      opacity.set(0);
      opacity.set(withDelay(delay, withTiming(1, {duration, easing: easeOut})));
    }
    // 仅在挂载与偏好变化时播放一次；delay/duration 视为挂载参数。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [duration, opacity, reduce]);
  const motionStyle = useAnimatedStyle(() => ({opacity: opacity.get()}));
  return <Animated.View {...props} style={reduce ? style : [style, motionStyle]}>{children}</Animated.View>;
}

export function SelectionIndicator({selected, style}: {selected: boolean; style: ViewProps['style']}) {
  const reduce = useReducedMotion();
  const opacity = useSharedValue(selected ? 1 : 0);
  useLayoutEffect(() => {
    const target = selected ? 1 : 0;
    opacity.set(reduce ? target : withTiming(target, {duration: 150, easing: easeOut}));
  }, [opacity, reduce, selected]);
  const motionStyle = useAnimatedStyle(() => ({opacity: opacity.get()}));
  return <Animated.View pointerEvents="none" aria-hidden style={[style, motionStyle]}/>;
}

const styles = StyleSheet.create({fill: {flex: 1}});