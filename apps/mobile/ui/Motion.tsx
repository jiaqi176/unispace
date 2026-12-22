import React, {createContext, useContext, useEffect, useLayoutEffect, useState} from 'react';
import {AccessibilityInfo, Modal, StyleSheet, type ModalProps, type ViewProps} from 'react-native';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import Animated, {Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming} from 'react-native-reanimated';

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

export function MotionModal({children, ...props}: ModalProps) {
  const reduce = useReducedMotion();
  return <Modal {...props} animationType={reduce ? 'none' : 'fade'}>
    <GestureHandlerRootView style={styles.fill}>{children}</GestureHandlerRootView>
  </Modal>;
}

const entrances = {
  tab: {duration: 150, offset: 0, opacity: 0.82},
  // 标签页切换：按导航方向从侧边滑入，形成空间连续感。
  slide: {duration: 210, offset: 0, opacity: 0.55},
  panel: {duration: 220, offset: 10, opacity: 0.82},
  sheet: {duration: 220, offset: 20, opacity: 1},
  feedback: {duration: 130, offset: 0, opacity: 0.75},
};
type EntranceProps = ViewProps & {variant: keyof typeof entrances; transition?: string; visible?: boolean; slideFrom?: number};

// 纯淡入：用于列表行、卡片等大量子项的数据出现，避免位移带来的跳动。
export function Fade({children, delay = 0, duration = 180, style, ...props}: ViewProps & {children?: React.ReactNode; delay?: number; duration?: number}) {
  const reduce = useReducedMotion();
  const opacity = useSharedValue(reduce ? 1 : 0);
  useLayoutEffect(() => {
    opacity.set(1);
    if (!reduce) {
      opacity.set(0);
      opacity.set(withDelay(withTiming(1, {duration, easing: easeOut}), delay));
    }
    // 仅在挂载与偏好变化时播放一次；delay/duration 视为挂载参数。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [duration, opacity, reduce]);
  const motionStyle = useAnimatedStyle(() => ({opacity: opacity.get()}));
  return <Animated.View {...props} style={reduce ? style : [style, motionStyle]}>{children}</Animated.View>;
}

export function Entrance({variant, transition, visible = true, slideFrom = 0, style, ...props}: EntranceProps) {
  const reduce = useReducedMotion();
  const progress = useSharedValue(1);
  const {duration, offset, opacity} = entrances[variant];
  useLayoutEffect(() => {
    progress.set(1);
    if (!reduce && visible) {
      progress.set(0);
      progress.set(withTiming(1, {duration, easing: easeOut}));
    }
  }, [duration, offset, opacity, progress, reduce, transition, visible]);

  const motionStyle = useAnimatedStyle(() => ({
    opacity: reduce ? 1 : opacity + (1 - opacity) * progress.get(),
    transform: reduce ? [] : [{translateX: slideFrom * (1 - progress.get())}, {translateY: offset * (1 - progress.get())}],
  }));
  return <Animated.View {...props} style={reduce ? style : [style, motionStyle]}/>;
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
