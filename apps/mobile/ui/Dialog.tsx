import React, {createContext, useCallback, useContext, useEffect, useRef, useState} from 'react';
import {ScrollView, Text, View} from 'react-native';
import Animated, {Easing, useAnimatedStyle, useSharedValue, withSpring, withTiming} from 'react-native-reanimated';
import {Pressable} from './Controls';
import {MotionModal, useReducedMotion} from './Motion';

type Action = {text: string; style?: 'cancel' | 'destructive'; onPress?: () => void};
type Dialog = {title: string; message: string; actions: Action[]};
type ShowDialog = (title: string, message: string, actions?: Action[]) => void;
const DialogContext = createContext<ShowDialog | null>(null);

let dialogSeq = 0;
type DialogItem = Dialog & {id: number};
// 卡片退出动画时长（ms），需与 DialogCard 的收起动画保持一致，作为移除前的缓冲。
const CLOSE_DURATION = 200;

// 居中确认卡片：打开时从缩小/下移/透明弹入，关闭时反向收起，避免弹窗生硬硬切。
// 减少动态效果时直接显示/隐藏，不做缩放位移。
function DialogCard({dialog, closing, onAction}: {dialog: Dialog; closing: boolean; onAction: (action: Action) => void}) {
  const reduce = useReducedMotion();
  const progress = useSharedValue(reduce ? 1 : 0);
  useEffect(() => {
    if (reduce) { progress.set(closing ? 0 : 1); return; }
    progress.set(closing
      // 关闭：加速离场，不带回弹。
      ? withTiming(0, {duration: CLOSE_DURATION - 20, easing: Easing.in(Easing.cubic)})
      // 打开：缩放 + 上移弹入，带轻微回弹，与页面切换手感统一。
      : withSpring(1, {damping: 24, stiffness: 300, mass: 0.9}));
  }, [closing, progress, reduce]);
  const motionStyle = useAnimatedStyle(() => {
    const p = progress.get();
    return {opacity: p, transform: [{scale: 0.92 + 0.08 * p}, {translateY: 12 * (1 - p)}]};
  });
  return <Animated.View className="max-h-full w-full max-w-md gap-4 rounded-3xl bg-surface p-5"
    accessibilityViewIsModal style={reduce ? undefined : motionStyle}>
    <Text accessibilityRole="header" className="text-xl font-bold text-ink">{dialog.title}</Text>
    <ScrollView style={{flexGrow: 0}}><Text selectable className="text-base leading-6 text-ink">{dialog.message}</Text></ScrollView>
    <View className="flex-row flex-wrap justify-end gap-2">
      {dialog.actions.map(action => <Pressable key={action.text} accessibilityRole="button" onPress={() => onAction(action)}
        style={{minHeight: 44, justifyContent: 'center', paddingHorizontal: 12}}>
        <Text className={action.style === 'destructive' ? 'font-bold text-red-700' : action.style === 'cancel' ? 'font-semibold text-ink' : 'font-bold text-accent'}>{action.text}</Text>
      </Pressable>)}
    </View>
  </Animated.View>;
}

export function DialogProvider({children}: {children: React.ReactNode}) {
  const [dialogs, setDialogs] = useState<DialogItem[]>([]);
  const [closingId, setClosingId] = useState<number | null>(null);
  const show = useCallback<ShowDialog>((title, message, actions = [{text: '确定'}]) => {
    setDialogs(items => [...items, {id: ++dialogSeq, title, message, actions}]);
  }, []);
  const dialog = dialogs[0];
  const active = useRef<DialogItem | undefined>(dialog);
  useEffect(() => { active.current = dialog; }, [dialog]);
  const close = (action?: Action) => {
    const top = dialogs[0];
    if (!top || active.current !== top) return;
    active.current = undefined;
    // 先播完收起动画再触发后续操作，避免确认弹窗瞬间消失、下一步反馈突兀出现。
    setClosingId(top.id);
    setTimeout(() => {
      setDialogs(items => items.filter(d => d.id !== top.id));
      setClosingId(current => (current === top.id ? null : current));
      action?.onPress?.();
    }, CLOSE_DURATION);
  };
  return <DialogContext.Provider value={show}>
    {children}
    {dialog && <MotionModal transparent onRequestClose={() => close(dialog.actions.find(a => a.style === 'cancel'))}>
      <View className="flex-1 items-center justify-center bg-black/40 p-6">
        <DialogCard key={dialog.id} dialog={dialog} closing={closingId === dialog.id} onAction={(a) => close(a)}/>
      </View>
    </MotionModal>}
  </DialogContext.Provider>;
}

export function useDialog() {
  const show = useContext(DialogContext);
  if (!show) throw new Error('DialogProvider is required');
  return show;
}
