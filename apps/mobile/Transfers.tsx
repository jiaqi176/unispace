import React, {useEffect, useRef, useState} from 'react';
import {NativeModules, ScrollView, StyleSheet, Text, View} from 'react-native';
import {Pressable} from './ui/Controls';
import {useDialog} from './ui/Dialog';
import {Notice, NoticeText, Tag, Tile, cardShadow, colors} from './Theme';
import Animated, {useAnimatedStyle, useSharedValue, withTiming} from 'react-native-reanimated';
import {Entrance, easeOut, Fade, useReducedMotion} from './ui/Motion';
import {AnimatedIcon} from './ui/animated-icon';

export type TransferInput = {
  direction: 'upload' | 'download';
  name: string;
  size: number;
  mountId: string;
  path: string;
  uri?: string;
};
export type TransferHost = {computer: {id: string; host: string; port: number}; username: string; token: string};
type Task = TransferInput & {id: string; status: string; transferred: number; speed?: number; error?: string};
type Operation = 'pause' | 'resume' | 'cancel';
type Document = Pick<TransferInput, 'name' | 'size' | 'uri'>;
export const nativeTransfer = NativeModules.UnispaceTransfer as {
  pick(images: boolean): Promise<string>;
  start(server: string, account: string, host: string, port: number, token: string, raw: string): Promise<string>;
  tasks(server: string, account: string): Promise<string>;
  control(server: string, account: string, host: string, port: number, token: string, id: string, action: Operation): Promise<void>;
};
export function queueTransfer(session: TransferHost, input: TransferInput) {
  const {computer, username, token} = session;
  return nativeTransfer.start(computer.id, username, computer.host, computer.port, token, JSON.stringify(input));
}
export async function pickUploads(session: TransferHost, mountId: string, path: string, images: boolean) {
  const documents = JSON.parse(await nativeTransfer.pick(images)) as Document[];
  for (const document of documents) await queueTransfer(session, {...document, direction: 'upload', mountId, path});
  return documents.length;
}

function Action({label, onPress, disabled}: {label: string; onPress: () => void; disabled?: boolean}) {
  return <Pressable accessibilityRole="button" accessibilityState={{disabled: !!disabled}} disabled={disabled}
    onPress={onPress} style={({pressed}) => [styles.action, (pressed || disabled) && styles.dim]}>
    <Text style={styles.actionText}>{label}</Text>
  </Pressable>;
}

const states: Record<string, string> = {queued: '排队中', running: '传输中', paused: '已暂停', failed: '失败', done: '已完成', cancelled: '已取消'};
const units = (bytes: number) => bytes < 1024 ? `${bytes} B` : bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;

function TransferProgress({label, percent}: {label: string; percent?: number}) {
  const reduce = useReducedMotion();
  const value = useSharedValue(percent ?? 0);
  useEffect(() => {
    value.set(reduce ? percent ?? 0 : withTiming(percent ?? 0, {duration: 180, easing: easeOut}));
  }, [percent, reduce, value]);
  const fill = useAnimatedStyle(() => ({transformOrigin: 'left center', transform: [{scaleX: value.get() / 100}]}));
  return <View style={styles.track} accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={percent === undefined ? undefined : {min: 0, max: 100, now: percent}}>
    {percent !== undefined && <Animated.View style={[styles.fill, fill]}/>}
  </View>;
}

export default function Transfers({session}: {session: TransferHost}) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [completed, setCompleted] = useState(false);
  const [message, setMessageState] = useState('');
  const messageTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setMessage = (text: string, transient = false) => {
    if (messageTimer.current) { clearTimeout(messageTimer.current); messageTimer.current = null; }
    setMessageState(text);
    if (transient && text !== '') {
      messageTimer.current = setTimeout(() => { setMessageState(''); messageTimer.current = null; }, 4000);
    }
  };
  useEffect(() => () => { if (messageTimer.current) clearTimeout(messageTimer.current); }, []);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [readRevision, setReadRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const {computer, username, token} = session;
  useEffect(() => {
    let current = true;
    let pending = false;
    const load = async () => {
      if (pending) return;
      pending = true;
      try {
        const result = JSON.parse(await nativeTransfer.tasks(computer.id, username)) as Task[];
        if (current) { setTasks(result); setLoadState('ready'); }
      } catch {
        if (current) setLoadState('error');
      } finally { pending = false; }
    };
    load();
    const timer = setInterval(load, 500);
    return () => {current = false; clearInterval(timer);};
  }, [computer.id, username, readRevision]);

  async function control(selection: Task[], action: Operation) {
    setBusy(true);
    setMessage('');
    try {
      for (const task of selection) await nativeTransfer.control(computer.id, username, computer.host, computer.port, token, task.id, action);
      setMessage(action === 'cancel' ? '传输已取消。' : '传输状态已更新。', true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '无法更改任务状态。');
    } finally {setBusy(false);}
  }

  const showDialog = useDialog();
  const confirmCancel = (task: Task) => showDialog('取消传输？', task.direction === 'upload' ? '已上传的部分会丢弃，需要重新选择文件上传。' : '已下载的部分会删除，需要重新下载。', [
    {text: '继续传输', style: 'cancel'},
    {text: '取消传输', style: 'destructive', onPress: () => control([task], 'cancel')},
  ]);
  const pending = tasks.filter(task => ['queued', 'running'].includes(task.status));
  const paused = tasks.filter(task => task.status === 'paused');
  const active = tasks.filter(task => !['done', 'cancelled'].includes(task.status));
  const done = tasks.filter(task => task.status === 'done');
  const shown = completed ? done : active;
  return <ScrollView contentContainerStyle={styles.content}>
    <Fade style={styles.phoneHead}>
      <View><Text accessibilityRole="header" style={styles.title}>传输</Text><Text style={styles.note}>查看上传、下载和失败重试。</Text></View>
    </Fade>
    <Fade delay={40}>
      <View style={styles.segments} accessibilityLabel="传输状态">
        {([['active', '待处理', active.length], ['done', '已完成', done.length]] as const).map(([mode, label, count]) => {
          const on = completed === (mode === 'done');
          return <Pressable key={mode} accessibilityRole="button" accessibilityState={{selected: on}} onPress={() => setCompleted(mode === 'done')}
            style={[styles.segment, on && styles.segmentActive]}>
            <Text style={[styles.segmentText, on && styles.segmentTextActive]}>{label} {count}</Text>
          </Pressable>;
        })}
      </View>
    </Fade>
    {message !== '' && <Notice tone="warn"><NoticeText tone="warn">{message}</NoticeText></Notice>}
    {busy && <Notice><NoticeText>正在更新传输任务…</NoticeText></Notice>}
    {!completed && loadState === 'ready' && (pending.length > 0 || paused.length > 0) && <View style={styles.buttons}>
      {pending.length > 0 && <Action label="全部暂停" disabled={busy} onPress={() => control(pending, 'pause')}/>}
      {paused.length > 0 && <Action label="全部继续" disabled={busy} onPress={() => control(paused, 'resume')}/>}
    </View>}
    {loadState === 'loading' && <Notice><NoticeText>正在读取传输任务…</NoticeText></Notice>}
    {loadState === 'error' && <Notice tone="warn"><NoticeText tone="warn">无法读取传输任务。</NoticeText><Action label="重新读取" onPress={()=>{setLoadState('loading'); setReadRevision(value=>value+1);}}/></Notice>}
    {loadState === 'ready' && shown.length === 0 && <Fade><View style={styles.empty}><Text style={styles.note}>{completed ? '暂无传输记录' : '暂无待传输的文件'}</Text></View></Fade>}
    {loadState === 'ready' && shown.map((task, index) => {
      const percent = task.status === 'done' ? 100 : task.size > 0 ? Math.max(0, Math.min(100, Math.floor(task.transferred / task.size * 100))) : undefined;
      const speed = task.speed ?? 0;
      const running = task.status === 'running';
      return <Fade key={task.id} delay={Math.min(index, 6) * 35} duration={180}>
        <View style={styles.card}>
          <View style={styles.cardHead}>
            <Tile icon={task.direction === 'upload' ? 'upload' : 'download'}/>
            <View style={styles.cardCopy}>
              <Text numberOfLines={2} style={styles.name}>{task.name}</Text>
              <Text style={styles.note}>{task.direction === 'upload' ? '上传到电脑' : '下载到手机'}</Text>
            </View>
            <Entrance variant="feedback" transition={task.status} style={styles.taskState}>
              {task.status === 'done' && <AnimatedIcon name="check" size={16} color={colors.success}/>}
              <Tag label={states[task.status] ?? task.status} dot={task.status !== 'done'} tone={task.status === 'failed' ? 'warn' : task.status === 'done' ? 'success' : task.status === 'paused' || task.status === 'cancelled' ? 'neutral' : 'info'}/>
            </Entrance>
          </View>
          {percent !== undefined && <View style={styles.progressRow}>
            <TransferProgress label={`${task.name}的传输进度`} percent={percent}/>
            <Text style={styles.percent}>{percent}%</Text>
          </View>}
          <Text style={styles.note}>{units(task.transferred)} / {units(task.size)}{running && speed > 0 ? ` · ${units(speed)}/秒 · 约 ${Math.ceil((task.size-task.transferred)/speed)} 秒` : ''}</Text>
          {task.error && <Text style={styles.error}>{task.error}</Text>}
          {!completed && <View style={styles.buttons}>
            {['running', 'queued'].includes(task.status)
              ? <Action label="暂停" disabled={busy} onPress={() => control([task], 'pause')}/>
              : <Action label={task.status === 'failed' ? '重试' : '继续'} disabled={busy} onPress={() => control([task], 'resume')}/>}
            <Action label="取消传输" disabled={busy} onPress={() => confirmCancel(task)}/>
          </View>}
        </View>
      </Fade>;
    })}
  </ScrollView>;
}

const styles = StyleSheet.create({
  content: {paddingHorizontal: 16, paddingTop: 18, paddingBottom: 26, gap: 12},
  phoneHead: {flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, paddingTop: 4},
  title: {fontSize: 28, fontWeight: '600', color: colors.ink, letterSpacing: -0.6},
  note: {fontSize: 13.5, color: colors.ink2, lineHeight: 20},
  segments: {flexDirection: 'row', alignSelf: 'flex-start', gap: 3, padding: 3, borderRadius: 999, borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: 'rgba(255,255,255,0.46)'},
  segment: {minHeight: 36, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 999},
  segmentActive: {backgroundColor: colors.cardStrong, shadowColor: '#2D3748', shadowOpacity: 0.1, shadowRadius: 4, shadowOffset: {width: 0, height: 1}, elevation: 1},
  segmentText: {fontSize: 12.5, fontWeight: '500', color: colors.ink2},
  segmentTextActive: {color: colors.ink, fontWeight: '600'},
  buttons: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  action: {minHeight: 40, justifyContent: 'center', paddingHorizontal: 13, borderRadius: 12, borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: 'rgba(255,255,255,0.56)'},
  actionText: {fontSize: 14, fontWeight: '500', color: colors.accent},
  dim: {opacity: 0.5},
  card: {gap: 10, borderRadius: 20, padding: 16, borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: colors.card, ...cardShadow},
  cardHead: {flexDirection: 'row', alignItems: 'center', gap: 10},
  cardCopy: {flex: 1, minWidth: 0, gap: 2},
  name: {fontSize: 15, fontWeight: '500', color: colors.ink},
  progressRow: {flexDirection: 'row', alignItems: 'center', gap: 10},
  track: {flex: 1, height: 5, borderRadius: 99, backgroundColor: colors.accentTrack, overflow: 'hidden'},
  taskState: {flexDirection: 'row', alignItems: 'center', gap: 4},
  fill: {width: '100%', height: 5, borderRadius: 99, backgroundColor: colors.accent},
  percent: {minWidth: 38, textAlign: 'right', fontSize: 12, color: colors.ink3, fontVariant: ['tabular-nums']},
  error: {fontSize: 12.5, color: colors.danger, lineHeight: 18},
  empty: {alignItems: 'center', paddingVertical: 28, paddingHorizontal: 16, borderRadius: 20, borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: 'rgba(248,248,250,0.72)'},
});
