import React, {createContext, useCallback, useContext, useEffect, useRef, useState} from 'react';
import {ScrollView, Text, View} from 'react-native';
import {Pressable} from './Controls';
import {MotionModal} from './Motion';

type Action = {text: string; style?: 'cancel' | 'destructive'; onPress?: () => void};
type Dialog = {title: string; message: string; actions: Action[]};
type ShowDialog = (title: string, message: string, actions?: Action[]) => void;
const DialogContext = createContext<ShowDialog | null>(null);

export function DialogProvider({children}: {children: React.ReactNode}) {
  const [dialogs, setDialogs] = useState<Dialog[]>([]);
  const show = useCallback<ShowDialog>((title, message, actions = [{text: '确定'}]) => {
    setDialogs(items => [...items, {title, message, actions}]);
  }, []);
  const dialog = dialogs[0];
  const active = useRef<Dialog | undefined>(dialog);
  useEffect(() => { active.current = dialog; }, [dialog]);
  const close = (action?: Action) => {
    if (!dialog || active.current !== dialog) return;
    active.current = undefined;
    setDialogs(items => items.slice(1));
    action?.onPress?.();
  };
  return <DialogContext.Provider value={show}>
    {children}
    {dialog && <MotionModal transparent onRequestClose={() => close(dialog.actions.find(a => a.style === 'cancel'))}>
      <View className="flex-1 items-center justify-center bg-black/40 p-6">
        <View accessibilityViewIsModal className="max-h-full w-full max-w-md gap-4 rounded-3xl bg-surface p-5">
          <Text accessibilityRole="header" className="text-xl font-bold text-ink">{dialog.title}</Text>
          <ScrollView style={{flexGrow: 0}}><Text selectable className="text-base leading-6 text-ink">{dialog.message}</Text></ScrollView>
          <View className="flex-row flex-wrap justify-end gap-2">
            {dialog.actions.map(action => <Pressable key={action.text} accessibilityRole="button" onPress={() => close(action)}
              style={{minHeight: 44, justifyContent: 'center', paddingHorizontal: 12}}>
              <Text className={action.style === 'destructive' ? 'font-bold text-red-700' : action.style === 'cancel' ? 'font-semibold text-ink' : 'font-bold text-accent'}>{action.text}</Text>
            </Pressable>)}
          </View>
        </View>
      </View>
    </MotionModal>}
  </DialogContext.Provider>;
}

export function useDialog() {
  const show = useContext(DialogContext);
  if (!show) throw new Error('DialogProvider is required');
  return show;
}
