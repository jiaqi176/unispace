import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Alert, AppState, BackHandler, FlatList, Image, NativeEventEmitter, NativeModules, PermissionsAndroid, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View} from 'react-native';
import {Chevron, Notice, NoticeText, Tag, Tile, cardShadow, colors} from './Theme';
import {reportLog} from './Telemetry';

type Session = {computer: {id: string; name: string; host: string; port: number}; token: string; username: string};
type API = <T,>(path: string, body?: object, method?: string) => Promise<T>;
type Config = {target: string; album: string | null; albums?: string[] | null; includeVideos: boolean; wifiOnly: boolean; chargingOnly: boolean; newOnly: boolean; layout: 'flat' | 'month' | 'day'; enabled: boolean};
type Task = {id: string; deviceId: string; deviceName: string; config: Config; done: number; pending: number; failed: number};
type Local = {task?: string; status?: string; message?: string; phase?: string; eta?: number; total?: number; done?: number; failed?: number};
type Album = {id: string; name: string; count: number; cover?: string};
type AlbumList = {items: Album[]; partial: boolean};
const scopeOf = (config: Config) => config.albums ?? (config.album ? [config.album] : null);
const isActive = (state: Local) => state.status === 'scanning' || state.status === 'running';
const backup = NativeModules.UnispaceBackup as {
  addListener(name: string): void;
  removeListeners(count: number): void;
  albums(videos: boolean): Promise<string>;
  albumCover(uri: string): Promise<string | null>;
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
  const [supportsMultiAlbum, setSupportsMultiAlbum] = useState(false);
  const localRef = useRef<Local>({});
  const localRead = useRef(0);
  const tasksRead = useRef(0);
  const starting = useRef(false);
  const connection = useRef<{raw: string; online: boolean} | null>(null);
  const retry = useRef(false);
  const raw = session ? JSON.stringify(session) : '';
  const readLocal = useCallback(async () => {
    const current = connection.current;
    if (!raw || !backup || current?.raw !== raw) return {} as Local;
    const seq = ++localRead.current;
    const state: Local = JSON.parse(await backup.state(raw));
    if (connection.current === current && seq === localRead.current) {
      const previous = localRef.current;
      if (state.status === 'error' && (previous.status !== 'error' || previous.phase !== state.phase)) {
        const phase = ['starting', 'connecting', 'reading', 'checking', 'uploading'].find(value => value === state.phase) ?? 'unknown';
        reportLog('Album backup interrupted during ' + phase, 'warning');
      }
      localRef.current = state;
      setLocal(state);
    }
    return state;
  }, [raw]);
  const refresh = useCallback(async () => {
    const current = connection.current;
    if (!raw || !online || !backup || current?.raw !== raw || !current.online) return;
    const seq = ++tasksRead.current;
    try {
      const result = await api<{items: Task[]; deviceId: string; supportsMultiAlbum?: boolean}>('/backup/tasks');
      if (connection.current !== current || seq !== tasksRead.current) return;
      setItems(result.items);
      setDevice(result.deviceId);
      setSupportsMultiAlbum(result.supportsMultiAlbum === true);
      setError('');
    } catch {
      if (connection.current === current && seq === tasksRead.current) setError('暂时无法读取电脑上的备份记录。');
    }
  }, [raw, online, api]);
  const start = useCallback(async (id: string) => {
    if (!raw || !online || !backup || AppState.currentState !== 'active') throw new Error('请在应用内连接电脑后重试。');
    retry.current = false;
    starting.current = true;
    try {
      await backup.start(raw, id);
    } finally {
      await readLocal().catch(() => undefined);
      starting.current = false;
    }
  }, [raw, online, readLocal]);
  const pause = useCallback(async () => {
    if (!raw || !backup) return;
    await backup.pause(raw);
    await readLocal();
  }, [raw, readLocal]);
  useEffect(() => {
    const current = {raw, online};
    connection.current = current;
    retry.current = online;
    let hostPending = false;
    let localPending = false;
    const poll = () => {
      if (AppState.currentState !== 'active') return;
      if (!localPending) {
        localPending = true;
        readLocal().catch(() => undefined).finally(() => { localPending = false; });
      }
      if (online && !hostPending) {
        hostPending = true;
        refresh().finally(() => { hostPending = false; });
      }
    };
    poll();
    const timer = raw && backup ? setInterval(poll, 1800) : undefined;
    return () => { connection.current = null; if (timer !== undefined) clearInterval(timer); };
  }, [raw, online, refresh, readLocal]);
  useEffect(() => {
    localRef.current = {};
    setLocal({}); setItems([]); setDevice(''); setSupportsMultiAlbum(false); setError('');
  }, [raw]);
  const own = items.filter(item => item.deviceId === device);
  const active = isActive(local);
  const enabledKey = own.filter(item => item.config.enabled).map(item => item.id).join(',');
  useEffect(() => {
    if (!enabledKey || !online || !backup) return;
    const enabled = enabledKey.split(',');
    const runQueue = () => {
      if (!backup.startMany) return backup.start(raw, enabled[0]);
      return backup.startMany(raw, JSON.stringify(enabled));
    };
    const check = async (resume: boolean) => {
      if (starting.current || AppState.currentState !== 'active') return;
      const state = localRef.current;
      if (isActive(state) || state.message === '已暂停') return;
      const waitingForCondition = ['等待 Wi-Fi', '等待充电'].includes(state.message ?? '');
      if (!resume && state.status && state.status !== 'done' && !waitingForCondition) return;
      starting.current = true;
      try { await runQueue(); }
      catch { /* The next state read shows the native start outcome. */ }
      finally {
        await readLocal().catch(() => undefined);
        starting.current = false;
      }
    };
    if (retry.current) {
      retry.current = false;
      check(true);
    }
    const subscription = new NativeEventEmitter(backup).addListener('unispaceMediaChanged', () => check(false));
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') readLocal().then(() => check(true)).catch(() => undefined);
    });
    const wait = setInterval(() => {
      if (['等待 Wi-Fi', '等待充电'].includes(localRef.current.message ?? '')) check(false);
    }, 15000);
    return () => { subscription.remove(); foreground.remove(); clearInterval(wait); };
  }, [enabledKey, online, raw, readLocal]);
  return {items, own, local, error, active, supportsMultiAlbum, refresh, start, pause, readLocal};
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
  if ((await Promise.all(permissions.map(permission => PermissionsAndroid.check(permission)))).every(Boolean)) return;
  const partial = p.READ_MEDIA_VISUAL_USER_SELECTED;
  if (Number(Platform.Version) >= 34 && await PermissionsAndroid.check(partial)) return;
  const grant = await PermissionsAndroid.requestMultiple(Number(Platform.Version) >= 34 ? [...permissions, partial] : permissions);
  if (permissions.some(permission => grant[permission] !== PermissionsAndroid.RESULTS.GRANTED) && grant[partial] !== PermissionsAndroid.RESULTS.GRANTED) {
    throw new Error('请允许 UniSpace 访问所选备份范围的相册和视频。');
  }
}

function AlbumCover({uri}: {uri?: string}) {
  const [image, setImage] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    if (uri) backup?.albumCover(uri).then(value => { if (current) setImage(value); }).catch(() => undefined);
    return () => { current = false; };
  }, [uri]);
  return image ? <Image source={{uri: image}} style={styles.albumCover}/> : <Tile glyph="▣"/>;
}

function AlbumPicker({videos, initial, save, back}: {videos: boolean; initial: string[] | null; save: (ids: string[] | null) => void; back: () => void}) {
  const [catalog, setCatalog] = useState<AlbumList>();
  const [selected, setSelected] = useState(initial ?? []);
  const [all, setAll] = useState(initial === null);
  const [error, setError] = useState('');
  const [revision, reload] = useState(0);
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { back(); return true; });
    return () => subscription.remove();
  }, [back]);
  useEffect(() => {
    let current = true;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    setError('');
    setCatalog(undefined);
    (async () => {
      if (!backup) throw new Error('此设备暂不支持相册备份。');
      await allowPhotos(videos);
      if (!current) return;
      timeout = setTimeout(() => {
        current = false;
        setError('读取相簿超时，请重试。');
      }, 25_000);
      const result: AlbumList = JSON.parse(await backup.albums(videos));
      if (current) setCatalog(result);
    })().catch(e => { if (current) setError(e instanceof Error ? e.message : '无法读取相簿，请重试。'); })
      .finally(() => { if (timeout !== undefined) clearTimeout(timeout); });
    return () => { current = false; if (timeout !== undefined) clearTimeout(timeout); };
  }, [videos, revision]);
  const items = catalog?.items ?? [];
  const visible = new Set(items.map(item => item.id));
  const missing = all ? 0 : selected.filter(id => !visible.has(id)).length;
  const toggle = (id: string) => {
    if (all) { setAll(false); setSelected(items.filter(item => item.id !== id).map(item => item.id)); }
    else setSelected(values => values.includes(id) ? values.filter(value => value !== id) : [...values, id]);
  };
  const mark = (checked: boolean) => <View style={[styles.check, checked && styles.checked]}>
    {checked && <Text style={styles.tick}>✓</Text>}
  </View>;
  return <View style={styles.picker}>
    <View style={styles.cardHead}>
      <Button label="返回" run={back}/>
      <Text accessibilityRole="header" style={[styles.heading, styles.pickerTitle]}>选择备份相簿</Text>
      <Button label="保存" primary disabled={!catalog || (!all && !selected.length)} run={() => save(all ? null : selected)}/>
    </View>
    {error ? <View style={styles.card}><Text style={styles.copy}>{error}</Text><Button label="重试" run={() => reload(value => value + 1)}/></View> : !catalog ?
      <Text accessibilityLiveRegion="polite" style={styles.copy}>正在读取手机相簿…</Text> : <>
        {catalog.partial && <Notice tone="warn"><NoticeText tone="warn">只显示手机已授权的文件。可在系统设置中调整照片和视频权限。</NoticeText></Notice>}
        {missing > 0 && <Text style={styles.copy}>{missing} 个已选相簿当前不可读取。</Text>}
        <FlatList style={styles.albumList} data={items} keyExtractor={item => item.id}
          ListHeaderComponent={<Pressable accessibilityRole="checkbox" accessibilityState={{checked: all}} onPress={() => { setAll(!all); setSelected([]); }}
            style={({pressed}) => [styles.albumRow, pressed && styles.albumPressed]}>
            <View style={styles.cardCopy}><Text style={styles.label}>全选</Text><Text style={styles.copy}>备份全部可访问的相簿</Text></View>{mark(all)}
          </Pressable>}
          ListEmptyComponent={<Text style={styles.albumEmpty}>当前没有可读取的相簿。</Text>}
          renderItem={({item}) => {
            const checked = all || selected.includes(item.id);
            return <Pressable accessibilityRole="checkbox" accessibilityState={{checked}} onPress={() => toggle(item.id)}
              style={({pressed}) => [styles.albumRow, pressed && styles.albumPressed]}>
              <AlbumCover uri={item.cover}/><View style={styles.cardCopy}>
                <Text numberOfLines={2} style={styles.label}>{item.name}</Text><Text style={styles.copy}>{item.count} 个文件</Text>
              </View>{mark(checked)}
            </Pressable>;
          }}/>
      </>}
  </View>;
}

export default function Backup({api, model, online, deviceName, back}: {api: API; model: ReturnType<typeof useBackup>; back: () => void; online: boolean; deviceName: string}) {
  const [draft, setDraft] = useState<{id: string; config: Config} | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const add = () => {
    setDraft({id: 'new', config: {target: `相册/${deviceName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '') || 'Android'}`, album: null, includeVideos: false, wifiOnly: true, chargingOnly: false, newOnly: true, layout: 'day', enabled: true}});
  };
  const change = <K extends keyof Config>(key: K, value: Config[K]) => setDraft(current => current && ({...current, config: {...current.config, [key]: value}}));
  const closePicker = useCallback(() => setPicking(false), []);
  const setScope = (ids: string[] | null) => {
    setDraft(current => current && ({...current, config: {...current.config, album: ids?.[0] ?? null, albums: ids}}));
    closePicker();
  };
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
  const counts = (item: Task) => {
    const local = model.local;
    if (!item.config.enabled || local.task !== item.id || local.total === undefined) return item;
    if (local.status === 'scanning') {
      return {...item, pending: Math.max(item.pending, local.total - item.done - item.failed, 0)};
    }
    if (!['running', 'done', 'failed'].includes(local.status ?? '')) return item;
    const done = local.done ?? 0;
    const failed = local.failed ?? 0;
    return {done: Math.max(item.done, done), pending: Math.max(0, local.total - done - failed), failed};
  };
  const totals = model.own.map(counts).reduce((sum, item) => ({done: sum.done + item.done, pending: sum.pending + item.pending, failed: sum.failed + item.failed}), {done: 0, pending: 0, failed: 0});
  const total = totals.done + totals.pending + totals.failed;
  const percent = total ? Math.round(totals.done / total * 100) : 0;
  const scanLabels: Record<string, string> = {starting: '正在启动备份', connecting: '正在连接电脑', reading: '正在读取相簿', checking: '正在核对文件'};
  const scanLabel = scanLabels[model.local.phase ?? ''] ?? '正在检查相册';
  const status = !online ? '电脑离线' : model.local.status === 'scanning' ? scanLabel : model.local.status === 'running' ? '正在备份' : model.local.status === 'error' ? '备份中断' : model.local.status === 'done' ? '检查完成' : model.own.length ? model.local.message || '可开始备份' : '尚未设置备份';
  const warn = !online || model.local.status === 'error';
  const scope = draft ? scopeOf(draft.config) : null;
  if (draft && picking) return <AlbumPicker videos={draft.config.includeVideos} initial={scope} save={setScope} back={closePicker}/>;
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
      </View>
      <Text style={styles.label}>时间范围</Text>
      <View style={styles.options}>
        <Button label="全部时间" primary={!draft.config.newOnly} run={() => change('newOnly', false)}/>
        <Button label="仅备份新增" primary={draft.config.newOnly} run={() => change('newOnly', true)}/>
      </View>
      {draft.config.newOnly && <Text style={styles.copy}>只检查任务创建后加入手机相簿的文件。</Text>}
      <Text style={styles.label}>归档方式</Text>
      <View style={styles.options}>{[['day', '年/月/日'], ['month', '年/月'], ['flat', '平铺']].map(([value, label]) =>
        <Button key={value} label={label} primary={draft.config.layout === value} run={() => change('layout', value as Config['layout'])}/>)}</View>
      <Pressable accessibilityRole="button" accessibilityLabel="选择备份相簿" disabled={busy} onPress={() => setPicking(true)}
        style={({pressed}) => [styles.scopeRow, pressed && styles.dim]}>
        <Tile glyph="▣"/><View style={styles.cardCopy}><Text style={styles.label}>备份相簿</Text>
          <Text style={styles.copy}>{scope ? '已选择 ' + scope.length + ' 个相簿' : '全部相簿'}</Text></View><Chevron/>
      </Pressable>
      {model.active && <Text style={styles.copy}>暂停当前备份后可保存设置。</Text>}
      <View style={styles.actions}>
        <Button label={draft.id === 'new' && draft.config.enabled ? '授权并开始备份' : '保存设置'} primary disabled={busy || !online || model.active}
          run={() => run(async () => {
            if ((scope?.length ?? 0) > 1 && !model.supportsMultiAlbum) throw new Error('请更新电脑端 UniSpace 后保存多相簿设置。');
            if (draft.config.enabled) await allowPhotos(draft.config.includeVideos);
            const {id} = await api<{id: string}>(`/backup/tasks/${draft.id}`, draft.config);
            setDraft(null);
            try {
              if (draft.config.enabled) {
                await model.start(id);
                if (Number(Platform.Version) >= 33) PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS).catch(() => undefined);
              }
            } finally {
              await model.refresh();
            }
          })}/>
        {model.active && <Button label="暂停备份" disabled={busy} run={() => run(model.pause)}/>}
        <Button label="取消" disabled={busy} run={() => setDraft(null)}/>
      </View>
    </View> : <>
      {model.own.map(item => {
        const local = model.local.task === item.id ? model.local : {};
        const tally = counts(item);
        const labels: Record<string, string> = {scanning: scanLabel, running: '正在备份', done: '检查完成', failed: '部分项目待重试', waiting: '等待继续', error: '备份中断'};
        return <View key={item.id} style={styles.card}>
          <View style={styles.cardHead}>
            <Tile glyph="▣"/>
            <View style={styles.cardCopy}><Text accessibilityRole="header" style={styles.heading}>{item.config.target}</Text><Text style={styles.copy}>我的空间</Text></View>
            <Tag label={item.config.enabled ? '已开启' : '已关闭'} dot tone={item.config.enabled ? 'default' : 'warn'}/>
          </View>
          <Text style={styles.copy}>{tally.done} 已备份 · {tally.pending} 待备份 · {tally.failed} 待重试</Text>
          {local.total !== undefined && item.config.enabled && <Text style={styles.copy}>本次范围读取到 {local.total} 个文件</Text>}
          <Text accessibilityLiveRegion="polite" style={styles.copy}>{item.config.enabled ? local.message || labels[local.status ?? ''] || '等待检查' : '备份已关闭'}{local.status === 'running' && !!local.eta ? ` · 预计约 ${Math.max(1, Math.ceil(local.eta / 60))} 分钟` : ''}</Text>
          <View style={styles.actions}>
            {item.config.enabled && (model.active && model.local.task === item.id ? <Button label="暂停备份" run={() => run(model.pause)} disabled={busy}/> :
              <Button label={item.failed ? '重试全部' : local.status === 'waiting' || local.status === 'error' ? '继续备份' : '立即备份'} primary run={() => run(() => start(item))} disabled={busy || !online || model.active}/>)}
            <Button label="备份设置" disabled={busy} run={() => setDraft({id: item.id, config: item.config})}/>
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
  picker: {flex: 1, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12, gap: 12},
  pickerTitle: {flex: 1, textAlign: 'center'},
  albumList: {flex: 1, borderRadius: 18, borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: colors.card},
  albumRow: {flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 10, minHeight: 62, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line},
  albumPressed: {backgroundColor: colors.accentSoft},
  albumCover: {width: 44, height: 44, borderRadius: 10, backgroundColor: colors.inset},
  albumEmpty: {padding: 18, color: colors.ink2},
  check: {width: 23, height: 23, borderRadius: 12, borderWidth: 1.5, borderColor: colors.ink4, alignItems: 'center', justifyContent: 'center'},
  checked: {backgroundColor: colors.accent, borderColor: colors.accent},
  tick: {color: colors.cardStrong, fontWeight: '700', fontSize: 14},
  scopeRow: {flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: 14, borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: colors.cardStrong},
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
