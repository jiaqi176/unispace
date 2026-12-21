import React, {createContext, useContext, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {AccessibilityInfo, Animated, Easing, Modal, type ModalProps, type ViewProps} from 'react-native';

const ReducedMotion = createContext(true);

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

const easeOut = Easing.out(Easing.cubic);

export function MotionModal(props: ModalProps) {
  const reduce = useReducedMotion();
  return <Modal {...props} animationType={reduce ? 'none' : 'fade'}/>;
}

type EntranceProps = ViewProps & {variant: 'tab' | 'panel' | 'sheet'; transition?: string; visible?: boolean};

export function Entrance({variant, transition, visible = true, style, ...props}: EntranceProps) {
  const reduce = useReducedMotion();
  const progress = useRef(new Animated.Value(1)).current;
  const wasReduced = useRef(reduce);
  useLayoutEffect(() => {
    const justEnabled = wasReduced.current && !reduce;
    wasReduced.current = reduce;
    if (reduce || !visible || justEnabled) {
      progress.setValue(1);
      return;
    }
    progress.setValue(0);
    const animation = Animated.timing(progress, {
      toValue: 1, duration: variant === 'tab' ? 150 : 220, easing: easeOut, useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [progress, reduce, transition, variant, visible]);

  const offset = variant === 'sheet' ? 24 : variant === 'panel' ? 12 : 0;
  const motionStyle = reduce ? undefined : {
    opacity: variant === 'sheet' ? 1 : progress.interpolate({inputRange: [0, 1], outputRange: [0.78, 1]}),
    transform: [{translateY: progress.interpolate({inputRange: [0, 1], outputRange: [offset, 0]})}],
  };
  return <Animated.View {...props} style={[style, motionStyle]}/>;
}
