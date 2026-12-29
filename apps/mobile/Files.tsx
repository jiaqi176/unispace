import React, {useCallback, useEffect, useRef, useState} from 'react';
import {AppState, BackHandler, FlatList, Image, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {Pressable} from './ui/Controls';
import {Entrance, Fade, MotionModal} from './ui/Motion';
import {useDialog} from './ui/Dialog';
import {CloudPhotoPreview} from './ui/PhotoPreview';
import {DlnaButton} from './ui/Dlna';
import {VideoPreview, type MediaSource} from './ui/VideoPreview';
import {Chevron, Notice, NoticeText, Tile, cardShadow, colors, kindIcon, radii, typeScale} from './Theme';
import {AnimatedIcon} from './ui/animated-icon';
import {categoryLabel} from './Home';
import type {CategoryKind} from './Home';

type Mount = {id:string; name:string; perm:'ro'|'rw'; available?:boolean};
type Entry = {id:string; name:string; kind:string; size:number; mtime:number; relativePath?:string; hasThumb?:boolean};
export type FilesIntent =
  | {type:'browse'; token:number}
  | {type:'category'; kind:CategoryKind; token:number}
  | {type:'open'; mountId:string; path:string; name:string; kind:string; size:number; mtime:number; token:number};
type Trash = {id:string; path:string};
type Api = <T>(path:string, body?:object)=>Promise<T>;
const join = (parent:string, name:string) => parent ? `${parent}/${name}` : name;
const keyOf = (item:Entry) => item.relativePath ?? item.id;
type Preview = {kind:string; content?:string; poster?:string|null; exif?:{takenAt?:number|null;latitude?:number|null;longitude?:number|null}};
type PreviewTarget = {item:Entry; mountId:string; path:string};
type PreviewSheet = PreviewTarget & ({status:'photo' | 'video'} | {status:'loading'} | {status:'ready'; result:Preview} | {status:'error'; message:string});

function EntryArt({api, mountId, item, path, grid}:{api:Api; mountId:string; item:Entry; path:string; grid:boolean}) {
  const [uri, setUri] = useState('');
  useEffect(() => {
    if (!grid || !item.hasThumb || !mountId) { setUri(''); return; }
    let active = true;
    api<{kind:string; content?:string}>(`/fs/thumbnail?mountId=${encodeURIComponent(mountId)}&path=${encodeURIComponent(path)}`)
      .then(result => { if (active && result.kind === 'image' && result.content) setUri(result.content); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [api, grid, item.hasThumb, mountId, path]);
  return uri ? <Fade style={[styles.thumb, grid && styles.gridThumb]} duration={200}>
    <Image accessibilityLabel={item.name} resizeMode="cover" style={[styles.thumb, grid && styles.gridThumb]} source={{uri}}/>
  </Fade> : <Tile icon={kindIcon(item.kind)}/>;
}

const sizeLabel = (bytes:number) => bytes < 1024 ? `${bytes} B` : bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
const captionFor = (item:Entry) => {
  const meta = item.kind === 'dir' ? '文件夹' : sizeLabel(item.size);
  if (item.relativePath === undefined) return meta;
  const parent = item.relativePath.includes('/') ? item.relativePath.slice(0, item.relativePath.lastIndexOf('/')) : '';
  return parent ? `${parent} · ${meta}` : meta;
};

function Button({label, icon, accessibilityLabel, onPress, disabled=false, primary=false, quiet=false, danger=false}:{
  label:string; icon?:React.ReactNode; accessibilityLabel?:string; onPress:()=>void; disabled?:boolean; primary?:boolean; quiet?:boolean; danger?:boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{disabled}} disabled={disabled}
    onPress={onPress} style={({pressed})=>[styles.button, primary&&styles.primaryButton, quiet&&styles.quietButton, danger&&styles.dangerButton, (pressed || disabled) && styles.muted]}>
    {icon}{label !== '' && <Text style={[styles.action, primary&&styles.primaryAction, quiet&&styles.quietAction, danger&&styles.dangerAction]}>{label}</Text>}
  </Pressable>;
}

export default function Files({api,mediaSource,upload,download,showTransfers,hostName,intent,active=true,online=true,previewEnabled=active}:{
  active?:boolean;
  online?:boolean;
  previewEnabled?:boolean;
  mediaSource?:MediaSource;
  api:Api;
  hostName:string;
  intent?:FilesIntent;
  upload:(mountId:string,path:string,images:boolean)=>Promise<number>;
  download:(mountId:string,path:string,name:string,size:number)=>Promise<string>;
  showTransfers:()=>void;
}) {
  const showDialog = useDialog();
  const [mounts,setMounts] = useState<Mount[]>([]);
  const [mountId,setMountId] = useState<string|null>(null);
  const mount = mounts.find(space=>space.id===mountId);
  const activeMountId = mount?.id;
  const [mountRevision,refreshMounts] = useState(0);
  const [loadedRevision,setLoadedRevision] = useState(-1);
  const [mountError,setMountError] = useState('');
  const [search,setSearch] = useState('');
  const [truncated,setTruncated] = useState(false);
  const [path,setPath] = useState('');
  const [items,setItems] = useState<Entry[]>([]);
  const [total,setTotal] = useState(0);
  const [page,setPage] = useState(1);
  const [revision,refresh] = useState(0);
  const [busy,setBusy] = useState(false);
  const [loading,setLoading] = useState(false);
  const [listError,setListError] = useState('');
  const [refreshing,setRefreshing] = useState(false);
  // 页面级提示：成功类反馈（如「已移到回收站」）停留数秒后自动消失；错误类一直保留。
  const [message,setMessageState] = useState('');
  const messageTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setMessage = (text: string, transient = false) => {
    if (messageTimer.current) { clearTimeout(messageTimer.current); messageTimer.current = null; }
    setMessageState(text);
    if (transient && text !== '') {
      messageTimer.current = setTimeout(() => { setMessageState(''); messageTimer.current = null; }, 4000);
    }
  };
  useEffect(() => () => { if (messageTimer.current) clearTimeout(messageTimer.current); }, []);
  const [edit,setEdit] = useState<{name:string; originalPath?:string}|null>(null);
  const [details,setDetails] = useState<{item:Entry; mountId:string; path:string}|null>(null);
  const [picker,setPicker] = useState<'spaces'|'upload'|null>(null);
  const [trash,setTrash] = useState<Trash[]|null>(null);
  const [undo,setUndo] = useState<string[]>([]);
  const [sort,setSort] = useState('mtime');
  const [preview,setPreview] = useState<PreviewSheet|null>(null);
  const [category,setCategory] = useState<CategoryKind|null>(null);
  const [grid,setGrid] = useState(false);
  const [selecting,setSelecting] = useState(false);
  const [selected,setSelected] = useState<string[]>([]);
  const lastIntent = useRef(-1);
  const previewSeq = useRef(0);

  useEffect(()=>{
    if (!intent || lastIntent.current === intent.token) return;
    lastIntent.current = intent.token;
    setSearch(''); setEdit(null); setDetails(null); setPicker(null); setTrash(null); setMessage(''); setTruncated(false); setItems([]); setTotal(0); setPage(1); setSelected([]); setSelecting(false); refresh(value=>value+1); cancelPreview();
    if (intent.type === 'browse') {
      setCategory(null); setPath('');
    } else if (intent.type === 'category') {
      setCategory(intent.kind); setPath('');
    } else {
      const parent = intent.path.includes('/') ? intent.path.slice(0, intent.path.lastIndexOf('/')) : '';
      setMountId(intent.mountId); setCategory(null); setPath(parent);
      const item:Entry = {id:intent.name, name:intent.name, kind:intent.kind, size:intent.size, mtime:intent.mtime, relativePath:intent.path};
      openPreview(item, intent.mountId, intent.path);
    }
    // 只在外部导航意图变化时响应一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[intent]);

  useEffect(()=>{
    if (!active) return;
    let current = true;
    api<Mount[]>('/mounts').then(result=>{
      if (!current) return;
      setMounts(Array.isArray(result) ? result : []);
      if (!mountId && loadedRevision === -1 && result.length) {
        setMountId((result.find(space=>space.id==='personal') ?? result[0]).id);
      }
      setMountError('');
      setLoadedRevision(mountRevision);
      if (mountId && !result.some(space=>space.id===mountId)) {
        setMountId(null); setPath(''); setSearch(''); setEdit(null); setItems([]); setTotal(0); setPage(1);
        setMessage('此空间已移除或取消授权。');
      }
    }).catch(error=>{
      if (!current) return;
      setMountError(error.message);
      setLoadedRevision(mountRevision);
    }).finally(()=>{if (current) setRefreshing(false);});
    return ()=>{current=false;};
  },[api,mountId,mountRevision,loadedRevision,active]);

  useEffect(()=>{
    const subscription = AppState.addEventListener('change',state=>{
      if (active && state==='active') refreshMounts(number=>number+1);
    });
    return ()=>subscription.remove();
  },[active]);

  useEffect(()=>{
    if (previewEnabled) return;
    previewSeq.current += 1;
    setPreview(null);
  },[previewEnabled]);

  useEffect(()=>{
    if (!active || !activeMountId || trash !== null) { setLoading(false); return; }
    let current = true;
    const needle = search.trim();
    const id = encodeURIComponent(activeMountId);
    const url = needle
      ? `/fs/search?mountId=${id}&q=${encodeURIComponent(needle)}${category ? `&kind=${category}` : ''}`
      : category
        ? `/fs/recent?mountId=${id}&kind=${category}&limit=200`
        : `/fs/list?mountId=${id}&path=${encodeURIComponent(path)}&page=${page}&sort=${sort}&order=${sort==='name'?'asc':'desc'}`;
    setLoading(true);
    setListError('');
    const timer = setTimeout(()=>{
      api<{items:Entry[];total?:number;truncated?:boolean}>(url).then(result=>{
        if (!current) return;
        setItems(previous=>page===1 || needle ? result.items : Array.from(new Map([...previous,...result.items].map(item=>[keyOf(item),item])).values()));
        setListError('');
        setTotal(result.total ?? result.items.length);
        setTruncated(Boolean(result.truncated));
      }).catch(error=>{
        if (!current) return;
        setListError(error instanceof Error ? error.message : '无法读取文件列表，请检查连接后重试。');
        if (error.code==='FORBIDDEN') refreshMounts(number=>number+1);
      }).finally(()=>{if(current){setLoading(false);setRefreshing(false);}});
    },needle ? 300 : 0);
    return ()=>{current=false; clearTimeout(timer);};
  },[api,active,activeMountId,category,path,page,revision,search,sort,trash]);
  const navigate = useCallback((next:string) => {
    setPath(next); setSearch(''); setTruncated(false); setItems([]); setTotal(0); setPage(1); setEdit(null); setMessage(''); setSelected([]); setSelecting(false);
    setDetails(null);
  }, []);
  useEffect(()=>{
    if (!active) return;
    if (!activeMountId || loadedRevision!==mountRevision || mountError) return;
    const back = () => {
      if (preview !== null) { cancelPreview(); return true; }
      if (details !== null) { setDetails(null); return true; }
      if (picker !== null) { setPicker(null); return true; }
      if (edit !== null) { setEdit(null); return true; }
      if (selecting) { setSelecting(false); setSelected([]); return true; }
      if (search.trim()) { setSearch(''); setItems([]); setTotal(0); setPage(1); setMessage(''); return true; }
      if (trash !== null) { setTrash(null); return true; }
      if (category !== null) { setCategory(null); setItems([]); setTotal(0); setPage(1); setMessage(''); return true; }
      if (path) { const parts=path.split('/'); navigate(parts.slice(0,-1).join('/')); return true; }
      return false;
    };
    const subscription=BackHandler.addEventListener('hardwareBackPress',back);
    return ()=>subscription.remove();
  },[active,activeMountId,category,details,edit,loadedRevision,mountError,mountRevision,navigate,path,picker,preview,search,selecting,trash]);
  useEffect(()=>{
    if (!undo.length || busy) return;
    const timer = setTimeout(()=>setUndo([]),5000);
    return ()=>clearTimeout(timer);
  },[undo,busy]);

  function reload() { setPage(1); refresh(number=>number+1); }
  function refreshSpaces() { setMountError(''); refreshMounts(number=>number+1); }

  function openPreview(entry:Entry, targetMountId:string, entryPath:string) {
    const seq = ++previewSeq.current;
    const target = {item:entry, mountId:targetMountId, path:entryPath};
    setMessage('');
    if (entry.kind === 'image') { setPreview({...target,status:'photo'}); return; }
    if (entry.kind === 'video' && mediaSource) { setPreview({...target,status:'video'}); return; }
    setPreview({...target,status:'loading'});
    api<Preview>(`/fs/preview?mountId=${encodeURIComponent(targetMountId)}&path=${encodeURIComponent(entryPath)}`).then(result=>{
      if (previewSeq.current !== seq) return;
      setPreview({...target,status:'ready',result});
    }).catch(error=>{
      if (previewSeq.current !== seq) return;
      setPreview({...target,status:'error',message:error instanceof Error ? error.message : '无法加载预览，请重试。'});
    });
  }

  const photoNavigation = (() => {
    if (preview?.status !== 'photo' || preview.mountId !== activeMountId) return undefined;
    const photos = items.filter(item => item.kind === 'image');
    const entryPath = (item:Entry) => item.relativePath ?? join(path,item.name);
    const index = photos.findIndex(item => entryPath(item) === preview.path);
    if (index < 0 || photos.length < 2) return undefined;
    const move = (item:Entry | undefined) => item && (() => openPreview(item, preview.mountId, entryPath(item)));
    return {position:`${index + 1} / ${photos.length}`, previous:move(photos[index - 1]), next:move(photos[index + 1])};
  })();

  function cancelPreview() {
    previewSeq.current += 1;
    setPreview(null);
  }

  async function act(operation:()=>Promise<void>) {
    if (busy) return;
    setBusy(true); setMessage('');
    try { await operation(); }
    catch (error) { setMessage(error instanceof Error ? error.message : '操作失败，请重试。'); }
    finally { setBusy(false); }
  }

  const restore = (id:string) => act(async ()=>{
    const item = await api<{name:string}>('/trash/restore',{id});
    setUndo(previous=>previous.filter(value=>value!==id));
    setTrash(previous=>previous?.filter(entry=>entry.id!==id) ?? null);
    reload(); setMessage(`已恢复「${item.name}」`, true);
  });
  const removeSelected = () => {
    if (!mount || !selected.length) return;
    act(async()=>{const result=await api<{ids:string[]}>('/fs/delete',{mountId:mount.id,paths:items.filter(item=>selected.includes(keyOf(item))).map(item=>item.relativePath??join(path,item.name))});setUndo(result.ids);setSelected([]);reload();setMessage('已移到回收站', true);});
  };

  // 撤销不走 act()：act 进入时先清空 message，会把紧随其后的「已恢复」提示冲掉；
  // 这里独立处理忙碌状态与错误提示，成功后直接给出恢复结果。
  const undoRemoval = async () => {
    if (busy) return;
    setBusy(true);
    try {
      for (const id of [...undo].reverse()) {
        await api('/trash/restore',{id});
        setUndo(previous=>previous.filter(value=>value!==id));
        setTrash(previous=>previous?.filter(entry=>entry.id!==id) ?? null);
      }
      setMessage('已恢复所选项目', true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '恢复失败，请重试。');
    } finally {
      setBusy(false);
      reload();
    }
  };

  const save = () => act(async ()=>{
    if (!mount || !edit || !edit.name.trim()) return;
    if (edit.originalPath) {
      await api('/fs/rename',{mountId:mount.id,path:edit.originalPath,newName:edit.name.trim()});
    } else {
      await api('/fs/mkdir',{mountId:mount.id,path,name:edit.name.trim()});
    }
    setEdit(null); reload();
  });

  const canEditDetails = mount?.perm === 'rw' && mount.id === details?.mountId;

  const trail = mount ? [mount.name, ...(path ? path.split('/') : [])] : [];
  const header = <View style={styles.group}>
    <View style={styles.phoneHead}>
      <View style={styles.entryCopy}>
        <Text accessibilityRole="header" style={styles.heading}>{trash === null ? (category ? categoryLabel(category) : '文件') : '回收站'}</Text>
        <Text style={styles.caption}>{hostName} · 已连接</Text>
      </View>
      {trash===null && <Button label="回收站" quiet onPress={()=>act(async()=>setTrash(await api<Trash[]>('/trash/list')))}/>}
    </View>
    {message !== '' && <Notice><NoticeText>{message}</NoticeText></Notice>}
    {trash === null && listError !== '' && <Notice tone="warn">
      <NoticeText tone="warn">{listError}</NoticeText>
      <Button label="重试读取文件" quiet onPress={()=>refresh(value=>value+1)}/>
    </Notice>}
    {undo.length>0 && <Fade duration={160}><View style={styles.undoBar}>
      <Text style={styles.undoText}>已移除 {undo.length} 项</Text>
      <Button label="撤销移除" primary disabled={busy} onPress={undoRemoval}/>
    </View></Fade>}
    {trash !== null ? <View style={styles.panel}>
      <View style={styles.actions}>
        <Button label="返回文件" onPress={()=>setTrash(null)}/>
        <Button label="清空回收站" quiet disabled={busy || !trash.length} onPress={()=>showDialog('清空回收站？','清空后其中的文件无法恢复。',[
          {text:'取消',style:'cancel'},
          {text:'清空',style:'destructive',onPress:()=>act(async()=>{await api('/trash/empty',{});setTrash([]);reload();setMessage('已清空回收站', true);})},
        ])}/>
      </View>
    </View> : <>
      {mount ? <>
        <View style={styles.fileToolbar}>
          <View style={styles.toolbarRow}>
            <Button label={mount.name + ' ▾'} onPress={()=>setPicker('spaces')}/>
            <TextInput accessibilityLabel="搜索当前空间" placeholder="搜索当前空间" placeholderTextColor={colors.ink4} value={search}
              onChangeText={value=>{setSearch(value); setSelected([]); setItems([]); setTotal(0); setPage(1); setTruncated(false); setEdit(null); setMessage('');}}
              maxLength={128} autoCorrect={false} style={styles.input}/>
          </View>
          {mount.perm === 'rw' && !search.trim() && !category && <View style={styles.actions}>
            <Button label="新建文件夹" disabled={busy} onPress={()=>setEdit({name:''})}/>
            <Button label="上传文件" primary disabled={busy} onPress={()=>setPicker('upload')}/>
          </View>}
        </View>
        <View style={styles.crumbs}>
          {trail.map((name,index)=><Pressable key={index} accessibilityRole="button"
            style={styles.crumb} onPress={()=>navigate(trail.slice(1,index+1).join('/'))}>
            <Text style={[styles.crumbText, index===trail.length-1&&styles.crumbCurrent]}>{name}</Text>
            {index < trail.length-1 && <Chevron size={16}/>}
          </Pressable>)}
        </View>
        <View style={styles.controlsRow}>
          {!category && <Button label={sort === 'mtime' ? '修改时间' : '名称顺序'} quiet onPress={()=>{setSort(sort==='mtime'?'name':'mtime');reload();}}/>}
          <Button label={grid?'列表视图':'网格视图'} quiet onPress={()=>setGrid(value=>!value)}/>
          <Button label={selecting?'退出多选':'多选'} quiet onPress={()=>{setSelecting(value=>!value);setSelected([]);}}/>
        </View>
        {category && !search.trim() && <View style={styles.filterNote}>
          <Text style={styles.permissionText}>{categoryLabel(category)} · 来自「{mount.name}」</Text>
          <Button label="查看全部" quiet onPress={()=>{setCategory(null);setItems([]);setTotal(0);setPage(1);setTruncated(false);setSelected([]);}}/>
        </View>}
        {mount.perm==='ro' && <View style={styles.permissionNote}><Text style={styles.permissionText}>只读空间 · 可浏览和下载</Text></View>}
        {truncated && search.trim() !== '' && <Text style={styles.caption}>仅显示部分结果，请缩小搜索范围。</Text>}
        {selecting&&<Fade duration={160}><View style={styles.selectionBar}>
          <Text style={styles.selectionText}>已选 {selected.length} 项</Text>
          <View style={styles.actions}>
            <Button label="全选" quiet onPress={()=>setSelected(items.map(keyOf))}/>
            {mount.perm==='rw'&&<Button label="移到回收站" disabled={!selected.length||busy} onPress={removeSelected}/>}
            <Button label="下载所选" primary disabled={!selected.some(id=>items.some(item=>keyOf(item)===id&&item.kind!=='dir'))||busy} onPress={()=>act(async()=>{for(const item of items.filter(entry=>selected.includes(keyOf(entry))&&entry.kind!=='dir'))await download(mount.id,item.relativePath??join(path,item.name),item.name,item.size);showTransfers();setSelected([]);})}/>
          </View>
        </View></Fade>}
      </> : loadedRevision !== mountRevision ? <View style={styles.panel}><Text style={styles.caption}>正在读取空间…</Text></View> : mountError ?
        <View style={styles.panel}><Text accessibilityLiveRegion="polite" style={styles.caption}>{mountError}</Text><View style={styles.actions}><Button label="重试" primary onPress={refreshSpaces}/></View></View> : <View style={styles.panel}>
          {mounts.map(value=><Button key={value.id} label={`${value.name}${value.perm === 'ro' ? ' · 只读' : ''}`}
            quiet onPress={()=>{setMountId(value.id); navigate('');}}/>)}
        </View>}
      {edit && <Fade duration={160}><View style={styles.panel}>
        <TextInput accessibilityLabel={edit.originalPath ? '新名称' : '文件夹名称'} autoFocus value={edit.name}
          onChangeText={name=>setEdit({...edit,name})} style={styles.input} />
        <View style={styles.actions}><Button label="保存" primary disabled={busy || !edit.name.trim()} onPress={save}/>
          <Button label="取消" quiet onPress={()=>setEdit(null)}/></View>
      </View></Fade>}
    </>}
  </View>;

  const data: Array<Entry | Trash> = trash ?? (mount ? items : []);
  const columns = grid && trash === null ? 2 : 1;
  return <><FlatList<Entry | Trash> key={columns} numColumns={columns} columnWrapperStyle={columns===2 ? styles.columns : undefined}
    data={data} keyExtractor={item=>'path' in item ? item.id : keyOf(item)} ListHeaderComponent={header}
    style={styles.list} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"
    onRefresh={trash === null ? (mount ? ()=>{setRefreshing(true);refreshSpaces();reload();} : ()=>{setRefreshing(true);refreshSpaces();}) : ()=>{setRefreshing(true);act(async ()=>setTrash(await api<Trash[]>('/trash/list'))).finally(()=>setRefreshing(false));}} refreshing={refreshing}
    onEndReached={()=>{if (trash===null && mount && !category && !search.trim() && !loading && items.length > 0 && items.length < total) setPage(number=>number+1);}}
    ListEmptyComponent={!listError && (mount || trash !== null) ? <Fade><View style={styles.empty}><Text style={styles.emptyTitle}>{loading ? '正在读取…' : trash !== null ? '回收站为空' : search.trim() ? '未找到匹配的文件' : category ? '此分类下暂无文件' : '此文件夹为空'}</Text></View></Fade> : null}
    renderItem={({item})=>{
      if ('path' in item) return <View style={styles.row}>
        <Tile icon={'trashV2'}/>
        <View style={styles.entryCopy}><Text numberOfLines={2} style={styles.label}>{item.path}</Text><Text style={styles.caption}>回收站</Text></View>
        <Button label="恢复" disabled={busy} onPress={()=>restore(item.id)}/>
      </View>;
      const entryPath = item.relativePath ?? join(path,item.name);
      return <View style={[styles.row,grid&&styles.gridRow,selected.includes(keyOf(item))&&styles.selectedRow]}>
          <Pressable accessibilityRole="button" style={[styles.entry,grid&&styles.gridEntry]} onPress={()=>{
            if (item.kind==='dir') {navigate(entryPath);return;}
            if (mount) openPreview(item, mount.id, entryPath);
          }}>
            <EntryArt api={api} mountId={mount?.id ?? ''} item={item} path={entryPath} grid={grid}/>
            <View style={styles.entryCopy}>
              <Text numberOfLines={2} style={styles.label}>{item.name}</Text>
              <Text style={styles.caption} numberOfLines={2}>
                {captionFor(item)}
              </Text>
            </View>
          </Pressable>
          {selecting&&<Button label={selected.includes(keyOf(item))?'已选':'选择'} quiet onPress={()=>setSelected(value=>value.includes(keyOf(item))?value.filter(id=>id!==keyOf(item)):[...value,keyOf(item)])}/>}
          {!grid && !selecting && item.kind!=='dir' && mount && <Button label="下载" quiet disabled={busy} onPress={()=>act(async ()=>{
            await download(mount.id,item.relativePath ?? join(path,item.name),item.name,item.size);
            showTransfers();
          })}/>}
          {mount && <View style={grid ? styles.gridMenu : undefined}>
            <Button label="" accessibilityLabel={`${item.name}的详情`} icon={<AnimatedIcon name="moreHorizontal" size={16} color={colors.ink2}/>} quiet
              onPress={()=>setDetails({item,mountId:mount.id,path:entryPath})}/>
          </View>}
      </View>;
    }}/>
    <MotionModal visible={active && details!==null} transparent onRequestClose={()=>setDetails(null)}>
      {details && <View style={styles.overlay}><Entrance variant="sheet" style={styles.sheet} accessibilityViewIsModal>
        <View style={styles.sheetHandle}/>
        <View style={styles.titleRow}>
          <Text accessibilityRole="header" style={styles.sheetTitle}>{details.item.kind==='dir' ? '文件夹详情' : '文件详情'}</Text>
          <Button label="关闭" quiet onPress={()=>setDetails(null)}/>
        </View>
        <ScrollView style={styles.detailsBody}>
          <View style={styles.row}>
            <Tile icon={kindIcon(details.item.kind)}/>
            <View style={styles.entryCopy}>
              <Text style={styles.label} selectable>{details.item.name}</Text>
              <Text style={styles.caption}>
                {details.item.kind==='dir' ? '文件夹' : `${details.item.size.toLocaleString()} 字节`}{!canEditDetails && ' · 只读'}
              </Text>
            </View>
          </View>
        </ScrollView>
        {canEditDetails && <View style={styles.actions}>
          <Button label="重命名" disabled={busy} onPress={()=>{
            setDetails(null);
            setEdit({name:details.item.name,originalPath:details.path});
          }}/>
          <Button label="移到回收站" danger disabled={busy} onPress={()=>act(async ()=>{
            setDetails(null);
            const result = await api<{ids:string[]}>('/fs/delete',{mountId:details.mountId,paths:[details.path]});
            setUndo(result.ids); reload(); setMessage('已移到回收站', true);
          })}/>
        </View>}
      </Entrance></View>}
    </MotionModal>
    <MotionModal visible={active && picker!==null} transparent onRequestClose={()=>setPicker(null)}>
      <View style={styles.overlay}><Entrance variant="sheet" style={styles.sheet} accessibilityViewIsModal>
        <View style={styles.sheetHandle}/>
        <View style={styles.titleRow}>
          <Text accessibilityRole="header" style={styles.sheetTitle}>{picker==='spaces' ? '选择空间' : '上传文件'}</Text>
          <Button label="关闭" quiet onPress={()=>setPicker(null)}/>
        </View>
        {picker==='spaces' && <ScrollView style={styles.previewText} contentContainerStyle={styles.group}>
          {mounts.map(space=><Button key={space.id} label={space.name + (space.perm==='ro'?' · 只读':'')}
            onPress={()=>{setPicker(null);setMountId(space.id);navigate('');}}/>)}
        </ScrollView>}
        {picker==='upload' && mount?.perm==='rw' && [false,true].map(images=><Button key={String(images)} primary={images}
          label={images?'选择照片':'选择文件'} onPress={()=>{setPicker(null);act(async()=>{
            if (await upload(mount.id,path,images)) showTransfers();
          });}}/>)}
      </Entrance></View>
    </MotionModal>
    {active && preview?.status === 'photo' && <CloudPhotoPreview
      key={`${preview.mountId}:${preview.path}`} mediaSource={mediaSource} navigation={photoNavigation}
      target={{name:preview.item.name, mountId:preview.mountId, path:preview.path}} api={api} onClose={cancelPreview}
      download={()=>download(preview.mountId,preview.path,preview.item.name,preview.item.size)} onDownloaded={showTransfers}/>}
    {previewEnabled && mediaSource && preview?.status === 'video' && <VideoPreview
      key={`${preview.mountId}:${preview.path}`} name={preview.item.name} source={mediaSource(preview.mountId, preview.path)} offline={!online}
      onClose={cancelPreview} cast={online && <DlnaButton dark target={{name:preview.item.name, video:true, mountId:preview.mountId, path:preview.path, api}}/>}
      download={()=>download(preview.mountId,preview.path,preview.item.name,preview.item.size)} onDownloaded={showTransfers}/>}
    <MotionModal visible={active && preview!==null && preview.status!=='photo' && preview.status!=='video'} transparent onRequestClose={cancelPreview}>
      {preview && preview.status!=='photo' && preview.status!=='video' && <View style={styles.overlay}><Entrance variant="sheet" style={styles.sheet} accessibilityViewIsModal>
        <View style={styles.sheetHandle}/>
        <View style={styles.titleRow}><Text accessibilityRole="header" numberOfLines={2} style={styles.sheetTitle}>{preview.item.name}</Text><Button label="关闭" quiet onPress={cancelPreview}/></View>
        {preview.status==='loading' && <View style={styles.previewLoading}>
          <Text accessibilityLiveRegion="polite" style={styles.caption}>正在读取预览…</Text>
        </View>}
        {preview.status==='error' && <>
          <Notice tone="warn"><NoticeText tone="warn">{preview.message}</NoticeText></Notice>
          <Button label="重试预览" onPress={()=>openPreview(preview.item,preview.mountId,preview.path)}/>
        </>}
        {preview.status==='ready' && <>
        {preview.result.kind==='image' && <Image accessibilityLabel={preview.item.name} resizeMode="contain" style={styles.previewImage} source={{uri:preview.result.content}}/>}
        {preview.result.kind==='video' && <>
          {preview.result.poster && <Image accessibilityLabel={preview.item.name} resizeMode="contain" style={styles.previewImage} source={{uri:preview.result.poster}}/>}
          <Text style={styles.caption}>{preview.result.poster ? '视频封面' : '无法生成视频封面，可下载后播放。'}</Text>
        </>}
        {preview.result.kind==='text' && <ScrollView style={styles.previewText}><Text selectable style={styles.caption}>{preview.result.content}</Text></ScrollView>}
        {preview.result.exif && (preview.result.exif.takenAt || preview.result.exif.latitude != null) && <Text style={styles.caption}>
          {[preview.result.exif.takenAt ? `拍摄时间 ${new Date(preview.result.exif.takenAt).toLocaleString('zh-CN')}` : '', preview.result.exif.latitude != null && preview.result.exif.longitude != null ? `位置 ${preview.result.exif.latitude.toFixed(5)}, ${preview.result.exif.longitude.toFixed(5)}` : ''].filter(Boolean).join(' · ')}
        </Text>}
        {['large','unsupported'].includes(preview.result.kind) && <Text style={styles.caption}>此文件可下载后打开。</Text>}
        </>}
        {preview.item.kind === 'video' && <DlnaButton target={{name:preview.item.name, video:true, mountId:preview.mountId, path:preview.path, api}}/>}
        <Button label="下载文件" primary disabled={busy || preview.status==='loading'} onPress={()=>act(async()=>{
          await download(preview.mountId,preview.path,preview.item.name,preview.item.size);
          cancelPreview();showTransfers();
        })}/>
      </Entrance></View>}
    </MotionModal>
  </>;
}

const styles=StyleSheet.create({
  list:{flex:1},
  content:{paddingHorizontal:18,paddingTop:24,paddingBottom:26,gap:4},
  group:{gap:12,marginBottom:12},
  phoneHead:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:10,paddingTop:4,marginBottom:4},
  titleRow:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8},
  heading:{...typeScale.title,fontSize:34,lineHeight:38,letterSpacing:-1},
  caption:{color:colors.ink2,fontSize:13,lineHeight:19},
  panel:{padding:14,gap:10,borderRadius:radii.panel,borderWidth:StyleSheet.hairlineWidth,borderColor:colors.glassBorder,backgroundColor:colors.card,...cardShadow},
  fileToolbar:{padding:12,gap:10,borderRadius:radii.panel,borderWidth:StyleSheet.hairlineWidth,borderColor:colors.glassBorder,backgroundColor:colors.card,...cardShadow},
  toolbarRow:{flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:8},
  controlsRow:{flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:4,paddingHorizontal:4,paddingVertical:2,borderRadius:radii.control,backgroundColor:colors.inset},
  crumbs:{flexDirection:'row',alignItems:'center',flexWrap:'wrap',paddingHorizontal:2,gap:2},
  crumb:{flexDirection:'row',alignItems:'center',gap:2,minHeight:34},
  crumbText:{color:colors.accent,fontSize:13,fontWeight:'500'},
  crumbCurrent:{color:colors.ink},
  permissionNote:{paddingHorizontal:12,paddingVertical:9,borderRadius:12,borderWidth:1,borderColor:colors.glassBorder,backgroundColor:'rgba(255,255,255,0.46)'},
  filterNote:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8,paddingLeft:12,paddingRight:4,paddingVertical:3,borderRadius:12,borderWidth:1,borderColor:colors.glassBorder,backgroundColor:'rgba(255,255,255,0.46)'},
  permissionText:{color:colors.ink2,fontSize:12.5},
  actions:{flexDirection:'row',flexWrap:'wrap',gap:8},
  undoBar:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:10,padding:10,paddingLeft:14,borderRadius:16,borderWidth:1,borderColor:colors.glassBorder,backgroundColor:colors.card,...cardShadow},
  undoText:{color:colors.ink,fontSize:13.5,fontWeight:'500'},
  selectionBar:{gap:8,padding:12,borderRadius:18,borderWidth:1,borderColor:colors.glassBorder,backgroundColor:colors.card,...cardShadow},
  selectionText:{color:colors.ink,fontSize:13.5,fontWeight:'500'},
  row:{flexDirection:'row',alignItems:'center',gap:8,minHeight:60,paddingHorizontal:12,paddingVertical:8,borderRadius:8,backgroundColor:colors.card},
  gridRow:{flex:1,maxWidth:'50%',minHeight:140,flexDirection:'column',alignItems:'stretch',justifyContent:'space-between',padding:14,borderRadius:radii.panel,borderWidth:StyleSheet.hairlineWidth,borderColor:colors.glassBorder,...cardShadow},
  gridMenu:{position:'absolute',top:6,right:6},
  selectedRow:{borderColor:colors.accent,borderWidth:1,backgroundColor:colors.inset},
  entry:{flexDirection:'row',alignItems:'center',gap:10,flex:1,minWidth:0,minHeight:46},
  gridEntry:{flexDirection:'column',alignItems:'flex-start',gap:10},
  entryCopy:{flex:1,minWidth:0,gap:3},
  label:{color:colors.ink,fontSize:15,fontWeight:'500'},
  button:{minHeight:42,flexDirection:'row',justifyContent:'center',alignItems:'center',gap:6,borderRadius:12,paddingHorizontal:12,borderWidth:1,borderColor:colors.glassBorder,backgroundColor:'rgba(255,255,255,0.56)'},
  primaryButton:{backgroundColor:colors.cta,borderColor:colors.cta,shadowColor:colors.ink,shadowOpacity:.14,shadowRadius:8,shadowOffset:{width:0,height:3},elevation:2},
  quietButton:{backgroundColor:'transparent',borderColor:'transparent'},
  dangerButton:{backgroundColor:colors.dangerBg},
  muted:{opacity:.5},
  action:{color:colors.ink,fontSize:14.5,fontWeight:'500'},
  primaryAction:{color:'#FFFFFF',fontWeight:'600'},
  quietAction:{color:colors.accent},
  dangerAction:{color:colors.danger},
  input:{flex:1,minWidth:0,minHeight:44,borderWidth:1,borderRadius:12,borderColor:colors.line,backgroundColor:'rgba(255,255,255,0.78)',paddingHorizontal:12,color:colors.ink,fontSize:14.5},
  empty:{alignItems:'center',paddingVertical:32,paddingHorizontal:16},
  emptyTitle:{color:colors.ink3,fontSize:13},
  columns:{gap:8},
  overlay:{flex:1,justifyContent:'flex-end',backgroundColor:'rgba(38,44,54,0.28)'},
  sheet:{backgroundColor:colors.window,paddingHorizontal:18,paddingTop:8,paddingBottom:30,gap:12,borderTopLeftRadius:24,borderTopRightRadius:24,borderWidth:1,borderColor:colors.glassBorder},
  sheetHandle:{width:38,height:4,borderRadius:2,backgroundColor:'rgba(60,66,78,0.18)',alignSelf:'center',marginVertical:4},
  sheetTitle:{fontSize:18,fontWeight:'600',color:colors.ink,flex:1},
  detailsBody:{maxHeight:200},
  previewLoading:{minHeight:156,justifyContent:'center',alignItems:'center'},
  previewImage:{height:260,width:'100%',borderRadius:14},
  thumb:{width:46,height:46,borderRadius:12,backgroundColor:'rgba(255,255,255,0.5)'},
  gridThumb:{width:'100%',height:112,borderRadius:14},
  previewText:{maxHeight:320},
});
