import React from 'react';
import {Pressable as NativePressable, StyleSheet, Text, View, type PressableProps} from 'react-native';
import {createPressable} from '@gluestack-ui/pressable';
import Animated, {useAnimatedStyle, useSharedValue, withTiming} from 'react-native-reanimated';
import {colors} from '../Theme';
import {easeOut, useReducedMotion} from './Motion';
import {IconPressed} from './IconMotion';

const AnimatedPressable = Animated.createAnimatedComponent(NativePressable);

const PressableRoot = React.forwardRef<React.ComponentRef<typeof NativePressable>, PressableProps>(
  function PressableRoot({style, disabled, onPress, onLongPress, onPressIn, onPressOut, children, ...props}, ref) {
    const [pressed, setPressed] = React.useState(false);
    const reduce = useReducedMotion();
    const interactive = Boolean(onPress || onLongPress);
    const scale = useSharedValue(1);
    const animate = interactive && !disabled && !reduce && !props.android_ripple;
    React.useEffect(() => { if (!animate) scale.set(1); }, [animate, scale]);
    const motionStyle = useAnimatedStyle(() => ({transform: [{scale: scale.get()}]}));
    // Resolve the callback before NativeWind processes the style.
    const base = typeof style === 'function' ? style({pressed: pressed && !disabled}) :
      pressed && interactive && !disabled && !props.android_ripple ? [style, styles.pressed] : style;
    return <AnimatedPressable {...props} ref={ref} disabled={disabled} onPress={onPress} onLongPress={onLongPress}
      style={animate ? [base, motionStyle] : base}
      onPressIn={event => {
        if (interactive || typeof style === 'function' || typeof children === 'function') setPressed(true);
        if (animate) scale.set(withTiming(0.98, {duration: 100, easing: easeOut}));
        onPressIn?.(event);
      }}
      onPressOut={event => {
        setPressed(false);
        if (animate) scale.set(withTiming(1, {duration: 130, easing: easeOut}));
        onPressOut?.(event);
      }}>
      <IconPressed.Provider value={pressed && interactive && !disabled}>
        {typeof children === 'function' ? children({pressed: pressed && !disabled}) : children}
      </IconPressed.Provider>
    </AnimatedPressable>;
  },
);
export const Pressable = createPressable({Root: PressableRoot});

export function Toggle({label, value, set}: {label: string; value: boolean; set: (value: boolean) => void}) {
  const reduce = useReducedMotion();
  const offset = useSharedValue(value ? 20 : 0);
  React.useEffect(() => {
    const target = value ? 20 : 0;
    offset.set(reduce ? target : withTiming(target, {duration: 150, easing: easeOut}));
  }, [offset, reduce, value]);
  const thumbMotion = useAnimatedStyle(() => ({transform: [{translateX: offset.get()}]}));
  return <Pressable accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{checked: value}}
    onPress={() => set(!value)} style={{minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12}}>
    <Text style={{flex: 1, fontWeight: '600', color: colors.ink}}>{label}</Text>
    <View aria-hidden style={styles.state}>
      <Text style={[styles.stateLabel, value && styles.stateLabelOn]}>{value ? '开' : '关'}</Text>
      <View style={[styles.track, value && styles.trackOn]}>
        <Animated.View style={[styles.thumb, value && styles.thumbOn, thumbMotion]}/>
      </View>
    </View>
  </Pressable>;
}

const styles = StyleSheet.create({
  pressed: {opacity: 0.76},
  state: {flexDirection: 'row', alignItems: 'center', gap: 8},
  stateLabel: {color: colors.ink3, fontSize: 13, fontWeight: '600'},
  stateLabelOn: {color: colors.accentStrong},
  track: {width: 48, height: 28, borderRadius: 14, paddingHorizontal: 3, borderWidth: 1, borderColor: colors.ink4, justifyContent: 'center', backgroundColor: colors.inset},
  trackOn: {borderColor: colors.accentStrong, backgroundColor: colors.accentStrong},
  thumb: {width: 20, height: 20, borderRadius: 10, backgroundColor: colors.ink4},
  thumbOn: {backgroundColor: colors.cardStrong},
});
