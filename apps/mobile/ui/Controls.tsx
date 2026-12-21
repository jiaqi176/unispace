import React from 'react';
import {Pressable as NativePressable, StyleSheet, Text, View, type PressableProps} from 'react-native';
import {createPressable} from '@gluestack-ui/pressable';
import {colors} from '../Theme';

const PressableRoot = React.forwardRef<React.ComponentRef<typeof NativePressable>, PressableProps>(
  function PressableRoot({style, disabled, onPress, onLongPress, onPressIn, onPressOut, ...props}, ref) {
    const [pressed, setPressed] = React.useState(false);
    const interactive = Boolean(onPress || onLongPress);
    // Resolve the callback before NativeWind processes the style.
    return <NativePressable {...props} ref={ref} disabled={disabled} onPress={onPress} onLongPress={onLongPress}
      style={typeof style === 'function' ? style({pressed: pressed && !disabled}) :
        pressed && interactive && !disabled && !props.android_ripple ? [style, styles.pressed] : style}
      onPressIn={event => {if (interactive || typeof style === 'function') setPressed(true); onPressIn?.(event);}}
      onPressOut={event => {setPressed(false); onPressOut?.(event);}}
    />;
  },
);
export const Pressable = createPressable({Root: PressableRoot});

export function Toggle({label, value, set}: {label: string; value: boolean; set: (value: boolean) => void}) {
  return <Pressable accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{checked: value}}
    onPress={() => set(!value)} style={{minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12}}>
    <Text style={{flex: 1, fontWeight: '600', color: colors.ink}}>{label}</Text>
    <View aria-hidden style={styles.state}>
      <Text style={[styles.stateLabel, value && styles.stateLabelOn]}>{value ? '开' : '关'}</Text>
      <View style={[styles.track, value && styles.trackOn]}>
        <View style={[styles.thumb, value && styles.thumbOn]}/>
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
  trackOn: {alignItems: 'flex-end', borderColor: colors.accentStrong, backgroundColor: colors.accentStrong},
  thumb: {width: 20, height: 20, borderRadius: 10, backgroundColor: colors.ink4},
  thumbOn: {backgroundColor: colors.cardStrong},
});
