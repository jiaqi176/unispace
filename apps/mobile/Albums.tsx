import React, {useEffect, useMemo, useState} from 'react';
import {BackHandler, FlatList, Image, NativeModules, StyleSheet, Text, View} from 'react-native';
import {Pressable} from './ui/Controls';
import {Entrance, Fade, MotionModal, SelectionIndicator} from './ui/Motion';
import {Notice, NoticeText, colors} from './Theme';
import {ChevronLeft, Play, ShieldCheck, SlidersHorizontal} from 'lucide-react-native';
import AlbumOptions, {defaultOptions, views, types, statuses, type Options} from './ui/AlbumOptions';
import {allowPhotos} from './Backup';
import {CloudPhotoPreview, LocalPhotoPreview, type CloudPhotoTarget} from './ui/PhotoPreview';
import {DlnaButton} from './ui/Dlna';

type Entry = {id:string; name:string; kind:string; size:number; mtime:number; date?:number; relativePath?:string; hasThumb?:boolean};
type Api = <T,>(path:string, body?:object) => Promise<T>;
type AlbumItem = {id:string; uri:string; name:string; size:number; taken:number; added:number; width:number; height:number; duration:number; video:boolean; backupHash?:string};
type AlbumList = {items:AlbumItem[]; partial:boolean};
type LocalState = {status?:string; message?:string; done?:number; failed?:number};
const albumBackup = NativeModules.UnispaceBackup as {
  assets(album:string):Promise<string>;
  assetCover(uri:string):Promise<string|null>;
} | undefined;


const durationLabel = (seconds:number) => seconds >= 3600 ? `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds % 3600 / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}` : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

function LocalPreviewImage({uri, name}: {uri:string; name:string}) {
  const [image, setImage] = useState('');
  useEffect(() => {
    let current = true;
    albumBackup?.assetCover(uri).then(value => { if (current && value) setImage(value); }).catch(() => undefined);
    return () => { current = false; };
  }, [uri]);
  return image ? <Image accessibilityLabel={name} resizeMode="contain" style={styles.previewImage} source={{uri:image}}/> : <View style={[styles.previewLoading]}><Text style={styles.caption}>无法读取本机照片。</Text></View>;
}

function LocalArt({uri, name, video}: {uri:string; name:string; video:boolean}) {
  const [image, setImage] = useState('');
  useEffect(() => {
    let current = true;
    albumBackup?.assetCover(uri).then(value => { if (current && value) setImage(value); }).catch(() => undefined);
    return () => { current = false; };
  }, [uri]);
  return image ? <><Image accessibilityLabel={name} resizeMode="cover" style={styles.tileImage} source={{uri:image}}/>{video && <View style={styles.playBadge}><Play size={12} color="#FFFFFF" fill="#FFFFFF"/></View>}</> : <View style={[styles.tile, styles.tileImage]}/>;
}


type GridRow<T> = {key:string; label?:string; items:T[]};
function albumRows<T>(items:T[], view:Options['view'], timestamp:(item:T)=>number):GridRow<T>[] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const date = new Date(timestamp(item));
    const year = date.getFullYear() + '年';
    const month = year + (date.getMonth() + 1) + '月';
    const label = view === 'standard' ? '' : view === 'year' ? year : view === 'month' ? month : month + date.getDate() + '日';
    const group = groups.get(label);
    if (group) group.push(item);
    else groups.set(label, [item]);
  }
  return Array.from(groups).flatMap(([label, group]) => {
    const rows:GridRow<T>[] = [];
    for (let i = 0; i < group.length; i += 3) rows.push({key:label + '/' + i, label:i === 0 ? label : undefined, items:group.slice(i, i + 3)});
    return rows;
  });
}

function CloudThumb({api, item, contain}: {api:Api; item:Entry; contain?:boolean}) {
  const [uri, setUri] = useState('');
  useEffect(() => {
    if (!item.hasThumb) { setUri(''); return; }
    let current = true;
    api<{kind:string; content?:string}>(`/fs/thumbnail?mountId=personal&path=${encodeURIComponent(item.relativePath ?? item.name)}`)
      .then(result => { if (current && result.kind === 'image' && result.content) setUri(result.content); })
      .catch(() => undefined);
    return () => { current = false; };
  }, [api, item.hasThumb, item.relativePath, item.name]);
  return uri ? <Image accessibilityLabel={item.name} resizeMode={contain ? "contain" : "cover"} style={styles.tileImage} source={{uri}}/> : <View style={styles.tile}/>;
}

function AlbumGrid<T>({rows, render, onEndReached, onRefresh, refreshing}: {
  rows:GridRow<T>[]; render:(item:T)=>React.ReactNode;
  onEndReached?:()=>void; onRefresh?:()=>void; refreshing?:boolean;
}) {
  return <FlatList style={styles.gridList} data={rows} keyExtractor={row => row.key}
    contentContainerStyle={styles.gridContent} onEndReached={onEndReached} onEndReachedThreshold={0.4}
    onRefresh={onRefresh} refreshing={refreshing}
    renderItem={({item:row}) => <Fade duration={200}>
      <View style={styles.timelineGroup}>
        {row.label ? <Text accessibilityRole="header" style={styles.timelineTitle}>{row.label}</Text> : null}
        <View style={styles.gridRow}>{row.items.map(render)}</View>
      </View>
    </Fade>}/>;
}

export default function Albums({api, model, online, openBackup, back}: {api:Api; model:{local:LocalState; own:Array<{config:{enabled:boolean}}>}; online:boolean; openBackup:()=>void; back:()=>void}) {
  const [scope, setScope] = useState<'cloud' | 'local'>('cloud');
  const [items, setItems] = useState<Entry[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [catalog, setCatalog] = useState<AlbumList | undefined>(undefined);
  const [localError, setLocalError] = useState('');
  const [options, setOptions] = useState({cloud:defaultOptions, local:defaultOptions});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [revision, refresh] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [checked, setChecked] = useState<{catalog:AlbumList; completed:Set<string>} | null>(null);
  const [statusError, setStatusError] = useState(false);
  const cloud = options.cloud;
  const local = options.local;
  const change = (patch:Partial<Options>) => {
    if (Object.entries(patch).every(([key, value]) => options[scope][key as keyof Options] === value)) return;
    if (scope === 'cloud' && (patch.type !== undefined || patch.sort !== undefined || patch.asc !== undefined)) {
      setPage(1); setItems([]); setTotal(0);
      setTruncated(false);
    }
    setOptions(previous => ({...previous, [scope]:{...previous[scope], ...patch}}));
  };
  const refreshCloud = () => {setRefreshing(true); setPage(1); refresh(value => value + 1);};
  const [preview, setPreview] = useState<CloudPhotoTarget | null>(null);
  const [cloudVideo, setCloudVideo] = useState<Entry | null>(null);
  const [localPreview, setLocalPreview] = useState<AlbumItem | null>(null);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (preview !== null) { setPreview(null); return true; }
      if (localPreview !== null) { setLocalPreview(null); return true; }
      back();
      return true;
    });
    return () => subscription.remove();
  }, [back, localPreview, preview]);

  useEffect(() => {
    if (!online) { setLoading(false); setRefreshing(false); return; }
    let current = true;
    setLoading(true);
    setError('');
    const kind = cloud.type === 'all' ? '' : '&kind=' + cloud.type;
    api<{items:Entry[]; total:number; truncated?:boolean}>('/fs/album?page=' + page + '&sort=' + cloud.sort + '&asc=' + cloud.asc + kind).then(result => {
      if (!current) return;
      setItems(previous => page === 1 ? result.items : Array.from(new Map([...previous, ...result.items].map(item => [item.relativePath ?? item.id, item])).values()));
      setTotal(result.total);
      setTruncated(Boolean(result.truncated));
    }).catch(err => {
      if (!current) return;
      setError(err instanceof Error ? err.message : '无法读取云端相册，请检查连接后重试。');
    }).finally(() => { if (current) { setLoading(false); setRefreshing(false); } });
    return () => { current = false; };
  }, [api, online, page, cloud.type, cloud.sort, cloud.asc, revision]);

  const backupActive = model.local.status === 'running' || model.local.status === 'scanning';
  const backupDone = model.local.done;

  useEffect(() => {
    if (scope !== 'local') return;
    let current = true;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    setLocalError('');
    (async () => {
      if (!albumBackup) throw new Error('此设备暂不支持相册备份。');
      await allowPhotos(true);
      if (!current) return;
      timeout = setTimeout(() => { current = false; setLocalError('读取手机相册超时，请重试。'); }, 25_000);
      const result: AlbumList = JSON.parse(await albumBackup.assets(''));
      if (current) setCatalog(result);
    })().catch(err => { if (current) setLocalError(err instanceof Error ? err.message : '无法读取手机相册，请重试。'); })
      .finally(() => { if (timeout !== undefined) clearTimeout(timeout); });
    return () => { current = false; if (timeout !== undefined) clearTimeout(timeout); };
  }, [scope, revision, backupActive, backupDone]);

  function openPreview(entry:Entry) {
    setPreview({name:entry.name, mountId:'personal', path:entry.relativePath ?? entry.name});
  }

  useEffect(() => {
    if (scope !== 'local' || local.status === 'all' || !catalog || !online) return;
    let current = true;
    setStatusError(false);
    setChecked(null);
    async function load() {
      if (!catalog) return;
      const hashes = Array.from(new Set(catalog.items.flatMap(item => item.backupHash ? [item.backupHash] : [])));
      const completed = new Set<string>();
      for (let i = 0; i < hashes.length && current; i += 500) {
        const result = await api<{completed:string[]}>('/backup/completed', {hashes:hashes.slice(i, i + 500)});
        result.completed.forEach(hash => completed.add(hash));
      }
      if (current) setChecked({catalog, completed});
    }
    load().catch(() => {if (current) setStatusError(true);});
    return () => {current = false;};
  }, [api, catalog, local.status, online, revision, scope]);
  const statusReady = local.status === 'all' || (online && checked !== null && checked.catalog === catalog);
  const localItems = useMemo(() => (catalog?.items ?? []).filter(item => {
    if (local.type !== 'all' && item.video !== (local.type === 'video')) return false;
    if (local.status === 'all') return true;
    const completed = Boolean(item.backupHash && checked?.completed.has(item.backupHash));
    return local.status === 'done' ? completed : !completed;
  }), [catalog, checked, local.status, local.type]);
  const cloudRows = useMemo(() => albumRows(items, cloud.view, item => item.date ?? item.mtime), [items, cloud.view]);
  const localRows = useMemo(() => albumRows(localItems, local.view, item => item.taken), [localItems, local.view]);
  const statusLabel = !online ? '电脑离线，备份暂停' : model.local.status === 'running' || model.local.status === 'scanning' ? (model.local.message || '正在备份') : model.local.status === 'error' ? '备份中断' : model.local.status === 'done' ? '备份完成' : model.own.some(item => item.config.enabled) ? '等待备份' : '未设置备份';
  const statusTone = !online || model.local.status === 'error' ? 'warn' as const : 'default' as const;

  return <View style={styles.screen}>
    <View style={styles.head}>
      <Pressable accessibilityRole="button" accessibilityLabel="返回" onPress={back} style={styles.backButton}><ChevronLeft size={22}/></Pressable>
      <Text accessibilityRole="header" style={styles.title}>相册</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="浏览设置" onPress={() => setSettingsOpen(true)} style={styles.backButton}>
        <SlidersHorizontal size={18} color={colors.ink}/>
      </Pressable>
    </View>
    <View style={styles.scopeRow} accessibilityRole="tablist">
      {([['cloud', '云端'], ['local', '本机']] as const).map(([key, label]) => {
        const active = scope === key;
        return <Pressable key={key} accessibilityRole="tab" accessibilityState={{selected:active}} onPress={() => setScope(key)} style={styles.scopeTab}>
          <Text style={[styles.scopeText, active && styles.scopeTextActive]}>{label}</Text>
          <SelectionIndicator selected={active} style={styles.scopeUnderline}/>
        </Pressable>;
      })}
      <Text style={styles.optionsSummary}>{[views[options[scope].view], types[options[scope].type], scope === 'local' && local.status !== 'all' ? statuses[local.status] : ''].filter(Boolean).join(' · ')}</Text>
    </View>

    {scope === 'cloud' ? <>
      {!online && <Notice tone="warn"><NoticeText tone="warn">电脑暂时离线，连接后可浏览云端相册。</NoticeText></Notice>}
      {error !== '' && <Notice tone="warn"><NoticeText tone="warn">{error}</NoticeText>
        <Pressable onPress={refreshCloud}><Text style={styles.emptyActionText}>重试</Text></Pressable></Notice>}
      {truncated && <Notice><NoticeText>本次仅列出扫描范围内的媒体文件。</NoticeText></Notice>}
      {online && items.length === 0 && error === '' && <Text style={styles.placeholder}>{loading ? '正在读取云端相册…' : '没有符合条件的云端文件。'}</Text>}
      <AlbumGrid rows={cloudRows} refreshing={refreshing} onRefresh={online ? refreshCloud : undefined}
        onEndReached={() => {if (online && !loading && !error && items.length > 0 && items.length < total) setPage(page + 1);}}
        render={entry => <Pressable key={entry.relativePath ?? entry.id} accessibilityRole="button" accessibilityLabel={entry.name}
          onPress={() => entry.kind === 'video' ? setCloudVideo(entry) : openPreview(entry)} style={styles.gridCell}>
          <CloudThumb api={api} item={entry}/>
          {entry.kind === 'video' && <View style={styles.playBadge}><Play size={12} color="#FFFFFF" fill="#FFFFFF"/></View>}
        </Pressable>}/>
    </> : <>
      <View style={styles.localBar}>
        <View style={styles.localStatus}>
          {statusTone === 'warn' ? <Notice tone="warn"><NoticeText tone="warn">{statusLabel}</NoticeText></Notice> :
            <><ShieldCheck size={18} color={colors.success} strokeWidth={2}/><Text style={styles.localStatusText}>{statusLabel}</Text></>}
        </View>
      </View>
      {localError !== '' ? <Notice tone="warn"><NoticeText tone="warn">{localError}</NoticeText>
        <Pressable onPress={() => refresh(value => value + 1)}><Text style={styles.emptyActionText}>重试</Text></Pressable></Notice> : catalog === undefined ?
        <Text accessibilityLiveRegion="polite" style={styles.placeholder}>正在读取本机相册…</Text> : !statusReady ?
        <Notice><NoticeText>{!online ? '连接电脑后可查询备份状态。' : statusError ? '无法查询备份状态。' : '正在查询备份状态…'}</NoticeText>
          {statusError && online && <Pressable onPress={() => refresh(value => value + 1)}><Text style={styles.emptyActionText}>重试</Text></Pressable>}
        </Notice> : <>
          {catalog.partial && <Notice tone="warn"><NoticeText tone="warn">仅显示已授权访问的照片和视频。</NoticeText></Notice>}
          {localItems.length === 0 && <View style={styles.empty}>
            <Text style={styles.emptyTitle}>没有符合条件的本机文件。</Text>
            {model.own.length === 0 && <Pressable accessibilityRole="button" onPress={openBackup} style={styles.emptyAction}><Text style={styles.emptyActionText}>设置备份</Text></Pressable>}
          </View>}
          <AlbumGrid rows={localRows} refreshing={false} onRefresh={() => refresh(value => value + 1)}
            render={item => <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={item.name} onPress={() => setLocalPreview(item)} style={styles.gridCell}>
              <LocalArt uri={item.uri} name={item.name} video={item.video}/>
              {item.video && item.duration > 0 && <View style={styles.duration}><Play size={10} color="#FFFFFF" fill="#FFFFFF"/><Text style={styles.durationText}>{durationLabel(item.duration)}</Text></View>}
            </Pressable>}/>
          <Text style={styles.localFooter}>共 {localItems.length} 项 · 仅在本设备显示</Text>
        </>}
    </>}

    {settingsOpen && <AlbumOptions cloud={scope === 'cloud'} value={options[scope]} change={change} close={() => setSettingsOpen(false)}/>}
    <MotionModal visible={cloudVideo !== null} transparent onRequestClose={() => setCloudVideo(null)}>
      {cloudVideo && <View style={styles.overlay}><Entrance variant="sheet" style={styles.sheet} accessibilityViewIsModal>
        <View style={styles.sheetHead}><Text style={styles.sheetTitle}>{cloudVideo.name}</Text>
          <Pressable accessibilityRole="button" onPress={() => setCloudVideo(null)} style={styles.closeButton}><Text style={styles.closeText}>关闭</Text></Pressable>
        </View>
        <View style={styles.previewImage}><CloudThumb api={api} item={cloudVideo} contain/></View>
        <DlnaButton target={{name:cloudVideo.name, video:true, mountId:'personal', path:cloudVideo.relativePath ?? cloudVideo.name, api}}/>
        <Text style={styles.caption}>视频封面</Text>
      </Entrance></View>}
    </MotionModal>

    <MotionModal visible={localPreview?.video === true} transparent onRequestClose={()=>setLocalPreview(null)}>
      {localPreview?.video && <View style={styles.overlay}><Entrance variant="sheet" style={styles.sheet} accessibilityViewIsModal>
        <View style={styles.sheetHandle}/>
        <View style={styles.sheetHead}><Text accessibilityRole="header" numberOfLines={2} style={styles.sheetTitle}>{localPreview.name}</Text>
          <Pressable accessibilityRole="button" onPress={()=>setLocalPreview(null)} style={styles.closeButton}><Text style={styles.closeText}>关闭</Text></Pressable>
        </View>
        <LocalPreviewImage uri={localPreview.uri} name={localPreview.name}/>
        <DlnaButton target={{name:localPreview.name, video:true, uri:localPreview.uri}}/>
      </Entrance></View>}
    </MotionModal>
    {localPreview && !localPreview.video && <LocalPhotoPreview
      photo={{name:localPreview.name, uri:localPreview.uri, takenAt:localPreview.taken}} onClose={() => setLocalPreview(null)}/>}
    {preview && <CloudPhotoPreview target={preview} api={api} onClose={() => setPreview(null)}/>}
  </View>;
}

const styles = StyleSheet.create({
  screen: {flex:1, paddingHorizontal:16, paddingTop:14, paddingBottom:12, gap:12},
  head: {flexDirection:'row', alignItems:'center', gap:8, paddingTop:2},
  backButton: {width:36, height:36, borderRadius:18, alignItems:'center', justifyContent:'center', borderWidth:1, borderColor:colors.glassBorder, backgroundColor:'rgba(255,255,255,0.72)'},
  title: {flex:1, textAlign:'center', fontSize:19, fontWeight:'600', color:colors.ink, letterSpacing:-0.3},
  scopeRow: {flexDirection:'row', alignItems:'center', gap:20, paddingHorizontal:2},
  scopeTab: {alignItems:'center', gap:5, paddingTop:2, minHeight:34},
  scopeText: {fontSize:16.5, fontWeight:'500', color:colors.ink3},
  scopeTextActive: {color:colors.ink, fontWeight:'600'},
  scopeUnderline: {width:18, height:2.5, borderRadius:2, backgroundColor:colors.accent},
  localBar: {flexDirection:'row', alignItems:'center', justifyContent:'space-between', gap:10, flexWrap:'wrap'},
  localStatus: {flex:1, minWidth:140},
  localStatusText: {color:colors.success, fontSize:13.5, fontWeight:'600'},
  placeholder: {color:colors.ink2, fontSize:13.5, paddingVertical:26, textAlign:'center'},
  gridList: {flex:1},
  gridContent: {gap:6, paddingBottom:8},
  gridCell: {width:'31.6%', aspectRatio:1, borderRadius:10, overflow:'hidden', backgroundColor:colors.inset},
  tile: {width:'100%', height:'100%', alignItems:'center', justifyContent:'center', backgroundColor:colors.inset},
  tileImage: {width:'100%', height:'100%'},
  playBadge: {position:'absolute', right:6, top:6, width:20, height:20, borderRadius:10, backgroundColor:'rgba(20,24,30,0.55)', alignItems:'center', justifyContent:'center'},
  duration: {position:'absolute', right:6, bottom:6, flexDirection:'row', alignItems:'center', gap:3, paddingHorizontal:6, paddingVertical:2, borderRadius:8, backgroundColor:'rgba(20,24,30,0.55)'},
  durationText: {color:'#FFFFFF', fontSize:10.5, fontVariant:['tabular-nums']},
  localFooter: {color:colors.ink3, fontSize:12, textAlign:'center', paddingTop:6},
  empty: {alignItems:'center', gap:10, paddingVertical:36},
  emptyTitle: {color:colors.ink2, fontSize:13.5, textAlign:'center'},
  emptyAction: {minHeight:40, justifyContent:'center', paddingHorizontal:16, borderRadius:12, borderWidth:1, borderColor:colors.glassBorder, backgroundColor:colors.glassStrong},
  emptyActionText: {color:colors.accent, fontSize:13.5, fontWeight:'600'},
  overlay: {flex:1, justifyContent:'flex-end', backgroundColor:'rgba(38,44,54,0.28)'},
  sheet: {backgroundColor:colors.window, paddingHorizontal:18, paddingTop:8, paddingBottom:30, gap:12, borderTopLeftRadius:24, borderTopRightRadius:24, borderWidth:1, borderColor:colors.glassBorder},
  sheetHandle: {width:38, height:4, borderRadius:2, backgroundColor:'rgba(60,66,78,0.18)', alignSelf:'center', marginVertical:4},
  sheetHead: {flexDirection:'row', alignItems:'center', gap:8},
  sheetTitle: {flex:1, fontSize:17, fontWeight:'600', color:colors.ink},
  closeButton: {minHeight:36, justifyContent:'center', paddingHorizontal:10},
  closeText: {color:colors.accent, fontSize:13.5, fontWeight:'500'},
  previewLoading: {minHeight:156, justifyContent:'center', alignItems:'center'},
  previewImage: {height:300, width:'100%', borderRadius:14},
  caption: {color:colors.ink2, fontSize:13, lineHeight:19},
  optionsSummary: {marginLeft:'auto', color:colors.ink3, fontSize:12},
  timelineGroup: {gap:8},
  timelineTitle: {fontSize:20, fontWeight:'600', color:colors.ink, letterSpacing:-0.4},
  gridRow: {flexDirection:'row', flexWrap:'wrap', gap:6},
});
