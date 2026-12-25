import React, {createContext, useContext, useLayoutEffect, useRef} from 'react';
import {ActivityIndicator} from 'react-native';
import {LoaderCircle, type LucideIcon, type LucideProps} from 'lucide-react-native';
import Animated, {useAnimatedStyle, useSharedValue, withSequence, withTiming} from 'react-native-reanimated';
import {easeOut, useReducedMotion} from './Motion';

export const IconPressed = createContext(false);

type IconMotionProps = LucideProps & {
  icon: LucideIcon;
  selected?: boolean;
  direction?: 'back' | 'forward' | 'down';
};

// Press/selection feedback transforms the glyph without changing the button's hit area.
export function MotionIcon({icon: Icon, selected, direction, ...props}: IconMotionProps) {
  const pressed = useContext(IconPressed);
  const reduce = useReducedMotion();
  const wasSelected = useRef(selected);
  const progress = useSharedValue(0);
  useLayoutEffect(() => {
    const activated = wasSelected.current === false && selected === true;
    wasSelected.current = selected;
    if (reduce) progress.set(0);
    else if (pressed) progress.set(withTiming(-1, {duration: 95, easing: easeOut}));
    else if (activated) progress.set(withSequence(
      withTiming(1, {duration: 90, easing: easeOut}),
      withTiming(0, {duration: 140, easing: easeOut}),
    ));
    else progress.set(withTiming(0, {duration: 140, easing: easeOut}));
  }, [pressed, progress, reduce, selected]);
  const style = useAnimatedStyle(() => {
    const value = progress.get();
    const press = Math.max(0, -value);
    return {transform: [
      {translateX: press * (direction === 'back' ? -2 : direction === 'forward' ? 2 : 0)},
      {translateY: direction === 'down' ? press * 2 : -2 * Math.max(0, value)},
      {scale: 1 + 0.12 * value},
    ]};
  });
  return <Animated.View aria-hidden pointerEvents="none" style={reduce ? undefined : style}><Icon {...props}/></Animated.View>;
}

// Keep the indicator's footprint and nearby loading text unchanged in reduced motion.
export function BusyIcon({color, size = 20}: {color: string; size?: number}) {
  const reduce = useReducedMotion();
  return reduce ? <LoaderCircle aria-hidden color={color} size={size}/>
    : <ActivityIndicator aria-hidden color={color} size={size}/>;
}
