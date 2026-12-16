import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Alert, AppState, NativeEventEmitter, NativeModules, PermissionsAndroid, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View} from 'react-native';
import {Notice, NoticeText, Tag, Tile, cardShadow, colors} from './Theme';

type Session = {computer: {id: string; name: string; host: string; port: number}; token: string; username: string};
type API = <T,>(path: string, body?: object, method?: string) => Promise<T>;
type Config = {target: string; album: string | null; includeVideos: boolean; wifiOnly: boolean; chargingOnly: boolean; newOnly: boolean; layout: 'flat' | 'month' | 'day'; enabled: boolean};
type Task = {id: string; deviceId: string; deviceName: string; config: Config; done: number; pending: number; failed: number};
type Local = {task?: string; status?: string; message?: string; eta?: number};
type Album = {id: string; name: string};
const backup = NativeModules.UnispaceBackup as {
  addListener(name: string): void;
  removeListeners(count: number): void;
  albums(): Promise<string>;
  state(session: string): Promise<string>;
  start(session: string, task: string): Promise<void>;
  startMany(session: string, tasks: string): Promise<void>;
  pause(session: string): Promise<void>;
} | undefined;

export function pauseBackup(session: Session) {
  return backup?.pause(JSON.stringify(session));
}

export function useBackup(session: Session | null, online: boolean, api: API) {
  const [items, setItems] = useState<Task[]>([]);
  const [device, setDevice] = useState('');
  const [local, setLocal] = useState<Local>({});
  const [error, setError] = useState('');
  const key = useRef('');
  const retry = useRef(false);
  const raw = session ? JSON.stringify(session) : '';
  const refresh = useCallback(async () => {
    if (!raw || !online || !backup) return;
    try {
      const [result, state] = await Promise.all([api<{items: Task[]; deviceId: string}>('/backup/tasks'), backup.state(raw)]);
      if (key.current !== raw) return;
      setItems(result.items);
      setDevice(result.deviceId);
      setLocal(JSON.parse(state));
      setError('');
    } catch {
      if (key.current === raw) setError('暂时无法读取电脑上的备份记录。');
    }
  }, [raw, online, api]);
  const start = useCallback(async (id: string) => {
    if (!raw || !online || !backup || AppState.currentState !== 'active') return;
    await backup.start(raw, id);
    setLocal({task: id, status: 'scanning'});
  }, [raw, online]);
  const pause = async () => {
    if (raw && backup) await backup.pause(raw);
  };
  useEffect(() => {
    key.current = raw;
    retry.current = online;
    if (!raw) { setItems([]); setDevice(''); setLocal({}); }
    if (!raw || !online || !backup) return;
    refresh();
    const timer = setInterval(() => { if (AppState.currentState === 'active') refresh(); }, 1800);
    return () => {key.current = ''; clearInterval(timer);};
  }, [raw, online, refresh]);
  const own = items.filter(item => item.deviceId === device);
  const active = local.status === 'scanning' || local.status === 'running';
  const enabledKey = own.filter(item => item.config.enabled).map(item => item.id).join(',');
  useEffect(() => {
    if (!enabledKey || !online || !backup) return;
    const enabled = enabledKey.split(',');
    const runQueue = () => {
      if (!backup.startMany) return backup.start(raw, enabled[0]);
      return backup.startMany(raw, JSON.stringify(enabled));
    };
    const check = (resume: boolean) => {
      if (AppState.currentState !== 'active' || active || local.message === '已暂停') return;
      if (resume || !local.status || local.status === 'done' || local.status === 'waiting') {
        runQueue().then(() => setLocal({task: enabled[0], status: 'scanning'})).catch(() => undefined);
      }
    };
    if (retry.current && !active) {
      retry.current = false;
      check(true);
    }
    const subscription = new NativeEventEmitter(backup).addListener('unispaceMediaChanged', () => check(false));
    const foreground = AppState.addEventListener('change', state => { if (state === 'active') check(true); });
    const wait = setInterval(() => {
      if (['等待 Wi-Fi', '等待充电'].includes(local.message ?? '')) check(false);
    }, 15000);
    return () => { subscription.remove(); foreground.remove(); clearInterval(wait); };
  }, [enabledKey, local.status, local.message, active, online, raw]);
  return {items, own, local, error, active, refresh, start, pause};
}

function Button({label, run, primary = false, danger = false, disabled = false}: {label: string; run: () => void; primary?: boolean; danger?: boolean; disabled?: boolean}) {
  return <Pressable accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled} onPress={run}
    style={({pressed}) => [styles.button, primary && styles.primary, danger && styles.danger, (pressed || disabled) && styles.dim]}>
    <Text style={[styles.buttonText, primary && styles.onPrimary, danger && styles.dangerText]}>{label}</Text>
  </Pressable>;
}
function Toggle({label, value, set}: {label: string; value: boolean; set: (value: boolean) => void}) {
  return <View style={styles.toggle}><Text style={styles.label}>{label}</Text><Switch accessibilityLabel={label} value={value} onValueChange={set} trackColor={{false: '#D5DAE1', true: colors.accent}} thumbColor="#FFFFFF" ios_backgroundColor="#D5DAE1"/></View>;
}
async function allowPhotos(videos: boolean) {
  const p = PermissionsAndroid.PERMISSIONS;
  const permissions = Number(Platform.Version) < 33 ? [p.READ_EXTERNAL_STORAGE] : videos ? [p.READ_MEDIA_IMAGES, p.READ_MEDIA_VIDEO] : [p.READ_MEDIA_IMAGES];
  const grant = await PermissionsAndroid.requestMultiple(permissions);
  if (permissions.some(permission => grant[permission] !== PermissionsAndroid.RESULTS.GRANTED)) {
    throw new Error('请允许 UniSpace 访问所选备份范围的相册和视频。');
  }
}

export default function Backup({api, model, online, deviceName, back}: {api: API; model: ReturnType<typeof useBackup>; back: () => void; online: boolean; deviceName: string}) {
  const [draft, setDraft] = useState<{id: string; config: Config} | null>(null);
  const [albums, setAlbums] = useState<Album[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const add = () => {
    setAlbums(null);
    setDraft({id: 'new', config: {target: `相册/${deviceName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '') || 'Android'}`, album: null, includeVideos: false, wifiOnly: true, chargingOnly: false, newOnly: true, layout: 'day', enabled: true}});
  };
  const change = <K extends keyof Config>(key: K, value: Config[K]) => setDraft(current => current && ({...current, config: {...current.config, [key]: value}}));
  const run = async (action: () => Promise<void>) => {
    setMessage(''); setBusy(true);
    try { await action(); } catch (e) {setMessage(e instanceof Error ? e.message : '暂时无法操作，请重试。');} finally {setBusy(false);}
  };
  const start = async (item: Task) => {
    await allowPhotos(item.config.includeVideos);
    await model.start(item.id);
    if (Number(Platform.Version) >= 33) PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS).catch(() => undefined);
  };
  const confirmRemove = (item: Task) => Alert.alert('删除备份任务？', `将清除「${item.config.target}」的备份进度并移除此任务设置，已备份到电脑的照片和视频仍会保留。`, [
    {text: '取消', style: 'cancel'},
    {text: '删除任务', style: 'destructive', onPress: () => { run(async () => {
      await api(`/backup/tasks/${encodeURIComponent(item.id)}`, undefined, 'DELETE');
      await model.refresh();
      setMessage('已删除备份任务，已备份的文件仍保留在电脑上。');
    }); }},
  ]);
  const totals = model.own.reduce((sum, item) => ({done: sum.done + item.done, pending: sum.pending + item.pending, failed: sum.failed + item.failed}), {done: 0, pending: 0, failed: 0});
  const total = totals.done + totals.pending + totals.failed;
  const percent = total ? Math.round(totals.done / total * 100) : 0;
  const status = !online ? '电脑离线' : model.local.status === 'scanning' ? '正在检查相册' : model.local.status === 'running' ? '正在备份' : model.local.status === 'error' ? '备份中断' : model.local.status === 'done' ? '检查完成' : model.own.length ? model.local.message || '可开始备份' : '尚未设置备份';
  const warn = !online || model.local.status === 'error';
  return <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
    <View style={styles.phoneHead}>
      <View style={styles.headCopy}>
        <Pressable accessibilityRole="button" onPress={back} style={styles.backButton}>
          <Text style={styles.backText}>‹ 返回</Text>
        </Pressable>
        <Text accessibilityRole="header" style={styles.title}>相册备份</Text>
        <Text style={styles.copy}>原始照片和视频存到书房电脑。</Text>
      </View>
    </View>
    <View style={styles.summaryCard}>
      <View style={styles.cardHead}><Text style={styles.cardTitle}>备份进度</Text><Tag label={status} dot tone={warn ? 'warn' : 'default'}/></View>
      <View style={styles.metrics}>
        <View style={styles.metricItem}><Text style={styles.metric}>{totals.done}</Text><Text style={styles.copy}>已备份</Text></View>
        <View style={styles.metricItem}><Text style={styles.metric}>{totals.pending}</Text><Text style={styles.copy}>待备份</Text></View>
        <View style={styles.metricItem}><Text style={styles.metric}>{totals.failed}</Text><Text style={styles.copy}>待重试</Text></View>
      </View>
      <View style={styles.track} accessibilityRole="progressbar" accessibilityLabel="相册备份进度" accessibilityValue={{min: 0, max: 100, now: percent}}>
        <View style={[styles.fill, {width: `${percent}%`}]}/>
      </View>
      <Text style={styles.copy}>{online ? '照片原件存到电脑，手机里的照片会保留。' : '电脑离线。重新连接后可继续备份。'}</Text>
    </View>
    {(message || online && model.error) ? <Notice tone="warn"><NoticeText tone="warn">{message || model.error}</NoticeText></Notice> : null}
    {draft ? <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.heading}>{draft.id === 'new' ? '开启相册备份' : '备份设置'}</Text>
      <Text style={styles.label}>存到我的空间</Text>
      <TextInput accessibilityLabel="备份目录" style={styles.input} value={draft.config.target} onChangeText={value => change('target', value)} autoCorrect={false}/>
      <Text style={styles.copy}>可以用 / 分隔子目录。</Text>
      <View style={styles.toggleGroup}>
        <Toggle label="启用备份" value={draft.config.enabled} set={value => change('enabled', value)}/>
        <Toggle label="包含视频原件" value={draft.config.includeVideos} set={value => change('includeVideos', value)}/>
        <Toggle label="仅 Wi-Fi" value={draft.config.wifiOnly} set={value => change('wifiOnly', value)}/>
        <Toggle label="仅充电时" value={draft.config.chargingOnly} set={value => change('chargingOnly', value)}/>
        <Toggle label="仅备份新照片" value={draft.config.newOnly} set={value => change('newOnly', value)}/>
      </View>
      <Text style={styles.copy}>关闭后，本机已有照片也会检查是否需要备份。</Text>
      <Text style={styles.label}>归档方式</Text>
      <View style={styles.options}>{[['day', '年/月/日'], ['month', '年/月'], ['flat', '平铺']].map(([value, label]) =>
        <Button key={value} label={label} primary={draft.config.layout === value} run={() => change('layout', value as Config['layout'])}/>)}</View>
      <Text style={styles.label}>来源</Text>
      <Text style={styles.copy}>{draft.config.album ? albums?.find(album => album.id === draft.config.album)?.name ?? '指定相簿' : '全部相册'}</Text>
      {albums ? <View style={styles.options}><Button label="全部相册" primary={!draft.config.album} run={() => change('album', null)}/>{albums.map(album =>
        <Button key={album.id} label={album.name} primary={draft.config.album === album.id} run={() => change('album', album.id)}/>)}</View> :
        <Button label="选择指定相簿" disabled={busy} run={() => run(async () => { await allowPhotos(draft.config.includeVideos); setAlbums(JSON.parse(await backup!.albums())); })}/>}
      <View style={styles.actions}>
        <Button label={draft.id === 'new' && draft.config.enabled ? '授权并开始备份' : '保存设置'} primary disabled={busy || !online || model.active}
          run={() => run(async () => {
            if (draft.id === 'new' && draft.config.enabled) await allowPhotos(draft.config.includeVideos);
            const {id} = await api<{id: string}>(`/backup/tasks/${draft.id}`, draft.config);
            setDraft(null);
            if (draft.id === 'new' && draft.config.enabled) {
              await model.start(id);
              if (Number(Platform.Version) >= 33) PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS).catch(() => undefined);
            }
            await model.refresh();
          })}/>
        <Button label="取消" disabled={busy} run={() => setDraft(null)}/>
      </View>
    </View> : <>
      {model.own.map(item => {
        const local = model.local.task === item.id ? model.local : {};
        const labels: Record<string, string> = {scanning: '正在检查相册', running: '正在备份', done: '检查完成', failed: '部分项目待重试', waiting: '等待继续', error: '备份中断'};
        return <View key={item.id} style={styles.card}>
          <View style={styles.cardHead}>
            <Tile glyph="▣"/>
            <View style={styles.cardCopy}><Text accessibilityRole="header" style={styles.heading}>{item.config.target}</Text><Text style={styles.copy}>我的空间</Text></View>
            <Tag label={item.config.enabled ? '已开启' : '已关闭'} dot tone={item.config.enabled ? 'default' : 'warn'}/>
          </View>
          <Text style={styles.copy}>{item.done} 已备份 · {item.pending} 待备份 · {item.failed} 待重试</Text>
          <Text accessibilityLiveRegion="polite" style={styles.copy}>{item.config.enabled ? local.message || labels[local.status ?? ''] || '等待检查' : '备份已关闭'}{local.status === 'running' && !!local.eta ? ` · 预计约 ${Math.max(1, Math.ceil(local.eta / 60))} 分钟` : ''}</Text>
          <View style={styles.actions}>
            {item.config.enabled && (model.active && model.local.task === item.id ? <Button label="暂停备份" run={() => run(model.pause)} disabled={busy}/> :
              <Button label={item.failed ? '重试全部' : local.status === 'waiting' || local.status === 'error' ? '继续备份' : '立即备份'} primary run={() => run(() => start(item))} disabled={busy || !online || model.active}/>)}
            <Button label="备份设置" disabled={busy || model.active} run={() => {setAlbums(null); setDraft({id: item.id, config: item.config});}}/>
            <Button label="删除任务" danger disabled={busy || model.active} run={() => confirmRemove(item)}/>
          </View>
        </View>;
      })}
      <Button label={model.own.length ? '添加备份任务' : '开启相册备份'} primary={!model.own.length} disabled={!online || busy || !backup || model.active} run={add}/>
      {model.items.filter(item => !model.own.includes(item)).map(item => <View key={item.id} style={styles.card}>
        <View style={styles.cardHead}><Tile glyph="▣"/><View style={styles.cardCopy}><Text style={styles.heading}>{item.deviceName}</Text><Text style={styles.copy}>{item.config.target}</Text></View></View>
        <Text style={styles.copy}>{item.done} 已备份 · {item.pending} 待备份 · {item.failed} 待重试</Text>
      </View>)}
    </>}
  </ScrollView>;
}

const styles = StyleSheet.create({
  screen: {paddingHorizontal: 16, paddingTop: 18, paddingBottom: 26, gap: 14},
  phoneHead: {flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, paddingTop: 4},
  headCopy: {flex: 1, minWidth: 0},
  backButton: {alignSelf: 'flex-start', minHeight: 32, justifyContent: 'center', paddingRight: 10, marginBottom: 2},
  backText: {color: colors.accent, fontSize: 14, fontWeight: '500'},
  title: {fontSize: 28, fontWeight: '600', color: colors.ink, letterSpacing: -0.6, marginBottom: 4},
  copy: {color: colors.ink2, fontSize: 13.5, lineHeight: 21},
  summaryCard: {padding: 18, gap: 13, borderRadius: 22, borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: colors.card, ...cardShadow},
  card: {backgroundColor: colors.card, borderColor: colors.glassBorder, borderWidth: 1, borderRadius: 20, padding: 16, gap: 11, ...cardShadow},
  cardHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10},
  cardCopy: {flex: 1, minWidth: 0, gap: 3},
  cardTitle: {fontSize: 15.5, fontWeight: '600', color: colors.ink},
  heading: {fontSize: 17, fontWeight: '600', color: colors.ink},
  metrics: {flexDirection: 'row', justifyContent: 'space-between', gap: 10},
  metricItem: {flex: 1, gap: 2},
  metric: {fontSize: 32, lineHeight: 36, fontWeight: '600', color: colors.ink, letterSpacing: -1, fontVariant: ['tabular-nums']},
  track: {height: 5, borderRadius: 99, backgroundColor: '#DFE0E4', overflow: 'hidden'},
  fill: {height: 5, borderRadius: 99, backgroundColor: '#8D9CB0'},
  label: {color: colors.ink, fontSize: 14.5, fontWeight: '500'},
  input: {fontSize: 15.5, minHeight: 44, paddingHorizontal: 12, color: colors.ink, borderWidth: 1, borderRadius: 12, borderColor: colors.lineStrong, backgroundColor: 'rgba(255,255,255,0.78)'},
  toggleGroup: {paddingHorizontal: 14, borderRadius: 16, borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: 'rgba(255,255,255,0.46)'},
  toggle: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 50, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line},
  options: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  button: {minHeight: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: 'rgba(255,255,255,0.56)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14},
  primary: {borderColor: colors.accent, backgroundColor: colors.accent, shadowColor: '#48586C', shadowOpacity: 0.16, shadowRadius: 10, shadowOffset: {width: 0, height: 3}, elevation: 2},
  danger: {borderColor: 'rgba(164,95,89,0.26)', backgroundColor: 'rgba(245,233,231,0.68)'},
  buttonText: {fontWeight: '500', fontSize: 14.5, color: colors.accent},
  onPrimary: {color: '#FFFFFF', fontWeight: '600'},
  dangerText: {color: colors.danger},
  dim: {opacity: 0.5},
});
