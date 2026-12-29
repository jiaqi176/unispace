import Albums from './Albums';
import Backup, {pauseBackup, useBackup} from './Backup';
import HomeScreen from './Home';
import type {CategoryKind, HomeFileTarget} from './Home';
import Files from './Files';
import type {FilesIntent} from './Files';
import Transfers, {pickUploads, queueTransfer} from './Transfers';
import {UpdateBanner, useAppUpdate} from './Update';
import {reportError} from './Telemetry';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {AppState, NativeModules, ScrollView, StatusBar, StyleSheet, Text, TextInput, View} from 'react-native';
import {Pressable} from './ui/Controls';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import {Entrance, MotionModal, MotionProvider, useDelayedUnmount} from './ui/Motion';
import {CloudPhotoPreview} from './ui/PhotoPreview';
import {DialogProvider, useDialog} from './ui/Dialog';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {useStore} from 'zustand';
import {createStore} from 'zustand/vanilla';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import {Chevron, Mark, Notice, NoticeText, Tag, TabIcon, Tile, cardShadow, colors, glassShadow, typeScale, radii} from './Theme';

type Host = {id:string; name:string; host:string; port:number};
type Session = {computer:Host; token:string; username:string};
type PairResult = {token:string; username:string};
type ServerInfo = {serverId:string; name?:string; host?:string; port?:number; httpsEnabled?:boolean; httpsPort?:number; httpsFingerprint?:string|null; httpsUrl?:string; davEnabled?:boolean; smbEnabled?:boolean; version?:string; disks?:Array<{path?:string;total?:number;free?:number}>};
type NetInfo = {ssid?:string; localIp?:string; prefixLength?:number; wifi?:boolean};
type NetProbe = {reachable:boolean; latencyMs:number; error?:string; sameSubnet?:boolean; localIp?:string; ssid?:string};
type DiagData = {info?:ServerInfo; net?:NetInfo|null; probe?:NetProbe|null; trusted?:string|null; discovered?:Host[]; error?:string; trustError?:string};
export type Tab = 'home' | 'files' | 'transfers' | 'mine';
const tabOrder: Tab[] = ['home', 'files', 'transfers', 'mine'];
// 标签页切换的横向位移量：向前（右侧）进入的页面从右滑入，向后从左滑入，旧页同向滑出。
const slideOffset = 44;
const noop = () => Promise.resolve(undefined);
const noopStr = () => Promise.resolve('');
const lan = (NativeModules.UnispaceLan ?? {
  discover: () => Promise.resolve([]), resolveHost: noopStr, deviceName: noopStr, appVersion: noopStr, setDeviceName: noop,
  recall: () => Promise.resolve(null), remember: noop, forget: () => Promise.resolve(false),
}) as {
  discover():Promise<Host[]>; resolveHost(host:string):Promise<string>; deviceName():Promise<string>; appVersion?():Promise<string>;
  setDeviceName?(name:string):Promise<boolean>;
  recall():Promise<string|null>; remember(value:string):Promise<void>; forget():Promise<boolean>;
  networkInfo?():Promise<NetInfo>; diagnose?(host:string, port:number, timeoutMs:number):Promise<NetProbe>;
  trustCertificate?(serverId:string, host:string, port:number, fingerprint:string):Promise<string>;
  trustedCertificate?(serverId:string):Promise<string|null>;
};
const normalizePrint = (value?:string|null) => (value ?? '').replace(/:/g, '').trim().toUpperCase();

class RequestError extends Error {
  constructor(public code:string, message:string) { super(message); }
}

export function parseAddress(value:string) {
  const match = /^([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::(\d{1,5}))?$/i.exec(value.trim());
  if (!match) throw new Error('请输入电脑上显示的地址，例如 192.168.1.24:8787。');
  const port = match[2] ? Number(match[2]) : 8787;
  if (port < 1 || port > 65535) throw new Error('端口应为 1 到 65535。');
  return {host:match[1], port};
}

function localIp(value:string) {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) return false;
  const [a,b,...rest] = value.split('.').map(Number);
  return [a,b,...rest].every(n=>n>=0&&n<=255) && (a===10 || (a===172&&b>=16&&b<=31) || (a===192&&b===168));
}

async function request<T>(host:Pick<Host,'host'|'port'>, path:string, options:RequestInit & {timeoutMs?:number} = {}):Promise<T> {
  if (!localIp(host.host) || !Number.isInteger(host.port) || host.port<1 || host.port>65535) throw new Error('请选择局域网内的电脑。');
  const {timeoutMs = 4000, ...init} = options;
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(),timeoutMs);
  try {
    const reply = await fetch(`http://${host.host}:${host.port}/api/v1${path}`,{...init,signal:controller.signal});
    if (reply.url && reply.url !== `http://${host.host}:${host.port}/api/v1${path}`) throw new Error("电脑地址已改变。");
    const body = await reply.json();
    if (!reply.ok) throw new RequestError(body.error?.code || '',body.error?.message || '电脑暂时无法处理此操作。');
    return body as T;
  } catch (error) {
    if (error instanceof Error && (error.name === 'AbortError' || /abort/i.test(error.message))) throw new RequestError('TIMEOUT','电脑响应超时，可能是电脑正忙或网络不畅，请稍后重试。');
    throw error;
  } finally { clearTimeout(timer); }
}
const post = (body:unknown):RequestInit => ({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
const delay = (milliseconds:number) => new Promise<void>(resolve=>setTimeout(resolve,milliseconds));
const say = (error:unknown) => error instanceof RequestError ? error.message : '无法连接电脑。请确认手机和电脑连的是同一个 Wi-Fi，并检查 UniSpace 服务状态。';

function Action({label, onPress, secondary, disabled}:{label:string;onPress:()=>void;secondary?:boolean;disabled?:boolean}) {
  return <Pressable accessibilityRole="button" accessibilityState={{disabled:!!disabled}} disabled={disabled} onPress={onPress} style={({pressed})=>[styles.action,secondary?styles.secondary:styles.primaryAction,(pressed||disabled)&&styles.dim]}><Text style={secondary?styles.secondaryText:styles.actionText}>{label}</Text></Pressable>;
}

type WorkspaceState = {
  session: Session | null;
  online: boolean;
  filesIntent: FilesIntent;
};
const makeWorkspace = () => createStore<WorkspaceState>(() => ({
  session: null, online: false, filesIntent: {type: 'browse', token: 0},
}));
type Navigation = {tab: Tab; backupOpen: boolean; albumOpen?: boolean; navigate: (tab: Tab, backupOpen?: boolean) => void; setBackupOpen: (open: boolean) => void; setAlbumOpen?: (open: boolean) => void};

export function Workspace({navigation}: {navigation?: Navigation}) {
  const showDialog = useDialog();
  const [store] = useState(makeWorkspace);
  const {session, online, filesIntent} = useStore(store);
  const setSession = useCallback((value: Session | null) => store.setState({session: value}), [store]);
  const setOnline = useCallback((value: boolean) => store.setState({online: value}), [store]);
  const setFilesIntent = (value: FilesIntent) => store.setState({filesIntent: value});
  const [hosts,setHosts] = useState<Host[]>([]);
  const [selected,setSelected] = useState<Host|null>(null);
  const [localTab,setLocalTab] = useState<Tab>('home');
  const [localBackupOpen,setLocalBackupOpen] = useState(false);
  const [localAlbumOpen,setLocalAlbumOpen] = useState(false);
  const {tab, backupOpen} = navigation ?? {tab: localTab, backupOpen: localBackupOpen};
  // 记录最近一次标签切换（新页 + 进入方向、旧页），旧页保留一帧用于退出动画。
  const [tabHistory, setTabHistory] = useState<{tab: Tab; side: number}[]>(() => [{tab, side: 0}]);
  useEffect(() => {
    setTabHistory(prev => {
      if (prev[0].tab === tab) return prev;
      const side = tabOrder.indexOf(tab) > tabOrder.indexOf(prev[0].tab) ? 1 : -1;
      return [{tab, side}, ...prev.slice(0, 1)];
    });
  }, [tab]);
  const tabExitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (tabHistory.length < 2) return;
    // 新页滑入、旧页滑出动画结束后，移除临时保留的旧页，避免其持续挂载与重复请求。
    tabExitTimer.current = setTimeout(() => {
      setTabHistory(h => (h.length > 1 ? [h[0]] : h));
    }, 240);
    return () => { if (tabExitTimer.current) clearTimeout(tabExitTimer.current); };
  }, [tabHistory]);
  const albumOpen = navigation?.albumOpen ?? localAlbumOpen;
  const setAlbumOpen = navigation?.setAlbumOpen ?? setLocalAlbumOpen;
  const routeNavigate = navigation?.navigate;
  const navigate = useCallback((next: Tab, open = false) => {
    if (routeNavigate) routeNavigate(next, open);
    else { setLocalTab(next); setLocalBackupOpen(open); }
  }, [routeNavigate]);
  const setBackupOpen = navigation?.setBackupOpen ?? setLocalBackupOpen;
  const [deviceName,setDeviceName] = useState('Android');
  const [appVersion,setAppVersion] = useState('');
  const [serverVersion,setServerVersion] = useState('');
  const [diagnostics,setDiagnostics] = useState(false);
  const [diagData,setDiagData] = useState<DiagData|null>(null);
  const [diagBusy,setDiagBusy] = useState(false);
  const [manual,setManual] = useState(false);
  const [address,setAddress] = useState('');
  const [code,setCode] = useState('');
  const [showCode,setShowCode] = useState(false);
  const [remaining,setRemaining] = useState<number|null>(null);
  const [searching,setSearching] = useState(true);
  const [busy,setBusy] = useState(false);
  const [pairProgress,setPairProgress] = useState('');
  const [savingPair,setSavingPair] = useState(false);
  const [message,setMessage] = useState('');
  const [nameOpen,setNameOpen] = useState(false);
  const [nameDraft,setNameDraft] = useState('');
  const [nameBusy,setNameBusy] = useState(false);
  const [homePhoto,setHomePhoto] = useState<{file:HomeFileTarget; session:Session} | null>(null);
  const [quickUploadBusy, setQuickUploadBusy] = useState(false);
  // 手动重连进行中的视觉状态：点击后立即给出「正在连接…」反馈，避免失败时错误提示突然出现。
  const [reconnecting, setReconnecting] = useState(false);
  const reconnectStarted = useRef(0);
  const quickUploadInFlight = useRef(false);
  const scanInFlight = useRef<Promise<Host[]>|null>(null);
  const activePair = useRef(0);
  const pairingInFlight = useRef(false);
  const remembered = useRef<Session|null>(null);
  const reconnectInFlight = useRef(false);
  const appUpdate = useAppUpdate();
  // 备份/相册整页覆盖层：关闭时先播退出动画再卸载，避免整页切换生硬硬切。
  const backupLayer = useDelayedUnmount(backupOpen);
  const albumLayer = useDelayedUnmount(albumOpen);

  const requirePairing = useCallback((target:Host) => {
    remembered.current = null;
    setSession(null);
    setOnline(false);
    navigate('home');
    setSelected(target);
    setMessage('电脑已撤销或更新这部手机的信任。请重新配对。');
    return lan.forget().catch(()=>undefined);
  },[navigate,setOnline,setSession]);

  const scan = useCallback(async () => {
    if (scanInFlight.current) return scanInFlight.current;
    setSearching(true);
    const task = lan.discover().then(list=>{ setHosts(list); return list; }).catch(()=>{setHosts([]); return [];}).finally(()=>{setSearching(false); scanInFlight.current=null;});
    scanInFlight.current = task;
    return task;
  },[]);

  const confirmCertificate = useCallback(async (info:ServerInfo, target:Host):Promise<boolean> => {
    if (!info.httpsEnabled || !info.httpsFingerprint) return true;
    const saved = await lan.trustedCertificate?.(target.id).catch(()=>null);
    if (saved && normalizePrint(saved) === normalizePrint(info.httpsFingerprint)) return true;
    const fingerprint = info.httpsFingerprint;
    const port = info.httpsPort ?? target.port + 2;
    return new Promise<boolean>(resolve => {
      showDialog(saved ? 'HTTPS 证书指纹已变化' : '确认电脑证书指纹',
        `请核对与电脑端「对外服务」显示的 SHA-256 指纹一致：\n\n${fingerprint}`,
        [
          {text:'取消', style:'cancel', onPress:()=>resolve(false)},
          {text:'确认信任', onPress:()=>{
            const verify = lan.trustCertificate ? lan.trustCertificate(target.id, target.host, port, fingerprint) : Promise.resolve('');
            verify.then(()=>resolve(true)).catch(error=>{setMessage(error instanceof Error ? error.message : '证书指纹校验失败。'); resolve(false);});
          }},
        ]);
    });
  },[showDialog]);

  const connect = useCallback(async (known:Session, target:Host, reconnect = false) => {
    try {
      const info = await request<ServerInfo>(target,'/system/info');
      if (info.serverId !== known.computer.id) throw new Error('电脑身份已更改。');
      if (!(await confirmCertificate(info,target))) { setOnline(false); setMessage('未确认电脑证书指纹。'); return false; }
      const account = await request<{username:string}>(target,reconnect ? '/auth/reconnect' : '/auth/me',{
        method: reconnect ? 'POST' : 'GET', headers:{Authorization:`Bearer ${known.token}`},
      });
      if (remembered.current?.token !== known.token) return false;
      const updated = {computer:target,token:known.token,username:account.username};
      remembered.current=updated;
      await lan.remember(JSON.stringify(updated));
      if (remembered.current !== updated) return false;
      setSession(updated); setSelected(null); setOnline(true); setMessage('');
      return true;
    } catch (error) {
      if (remembered.current?.token !== known.token) return false;
      if (error instanceof RequestError && ['TOKEN_REVOKED','UNAUTHORIZED'].includes(error.code)) {
        await requirePairing(target);
      } else {
        reportError(error, {screen: 'connect', metadata: {code: error instanceof RequestError ? error.code : 'CONNECT'}});
        setOnline(false); setMessage(say(error));
      }
      return false;
    }
    // setOnline/setSession 来自 useCallback([store])，store 由 useState 创建、引用稳定，加入依赖不改变行为。
  },[requirePairing,confirmCertificate,setOnline,setSession]);

  const resume = useCallback(async () => {
    const trusted = remembered.current;
    const nearby = scan();
    if (!trusted || reconnectInFlight.current) return;
    reconnectInFlight.current = true;
    try {
      if (await connect(trusted,trusted.computer)) return;
      const fresh = (await nearby).find(host=>host.id === trusted.computer.id && (host.host!==trusted.computer.host || host.port!==trusted.computer.port));
      if (fresh && remembered.current?.token===trusted.token) await connect(trusted,fresh);
    } finally { reconnectInFlight.current = false; }
  },[connect,scan]);

  useEffect(()=>{
    if (!session || online) return;
    const timer = setInterval(()=>{
      if (AppState.currentState === 'active') resume().catch(()=>undefined);
    },5000);
    return ()=>clearInterval(timer);
  },[session,online,resume]);

  useEffect(()=>{
    let mounted = true;
    lan.deviceName().then(value => {if (mounted) setDeviceName(value);}).catch(()=>undefined);
    lan.appVersion?.().then(value => {if (mounted && value) setAppVersion(value);}).catch(()=>undefined);
    lan.recall().then(saved=>{
      if (!mounted) return;
      if (saved) { const trusted = JSON.parse(saved) as Session; remembered.current=trusted; setSession(trusted); }
      resume().catch(()=>setMessage('无法恢复连接，请重试。'));
    }).catch(()=>{if (mounted) {setMessage('无法读取已保存的连接，请重新配对。'); scan();}});
    const subscription = AppState.addEventListener('change',state=>{if(state==='active') resume().catch(()=>setMessage('无法恢复连接，请重试。'));});
    // 清理时递增配对序号，取消仍在轮询的配对请求。
    // setSession 引用稳定（useCallback([store])），加入依赖不改变行为。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return ()=>{mounted=false;activePair.current++;subscription.remove();};
  },[resume,scan,setSession]);

  const choose = async (computer:Host) => {
    setCode(''); setShowCode(false); setMessage(''); setManual(false); setSelected(computer);
    if (remembered.current?.computer.id===computer.id) { setSelected(null); await connect(remembered.current,computer,true); }
  };
  const findManual = async () => {
    setBusy(true); setMessage('');
    try {
      const parsed = parseAddress(address);
      const host = await lan.resolveHost(parsed.host);
      const info = await request<ServerInfo>({host,port:parsed.port},'/system/info');
      if (!info.serverId || !info.name) throw new Error('电脑未准备好。');
      if (!(await confirmCertificate(info,{id:info.serverId,name:info.name,host,port:parsed.port}))) { setMessage('未确认电脑证书指纹。'); return; }
      await choose({id:info.serverId,name:info.name,host,port:parsed.port});
    } catch(error) {
      reportError(error, {screen: 'manual-connect'});
      setMessage(error instanceof RequestError ? error.message : error instanceof Error && error.message.startsWith('请输入') ? error.message : say(error));
    }
    finally {setBusy(false);}
  };
  const pair = async (withCode:boolean) => {
    if (!selected || busy || pairingInFlight.current) return;
    if (withCode && !/^\d{6}$/.test(code)) { setMessage('请输入六位配对码。'); return; }
    const target = selected;
    const operation = ++activePair.current;
    pairingInFlight.current = true;
    setMessage(''); setBusy(true);
    setPairProgress(withCode ? '正在验证配对码…' : '正在发送授权请求…');
    try {
      const info = await request<ServerInfo>(target,'/system/info');
      if (operation !== activePair.current) return;
      if (info.serverId !== target.id) throw new RequestError('HOST_CHANGED','电脑身份已更改，请返回重新查找。');
      if (!(await confirmCertificate(info,target))) throw new RequestError('CERT_CANCELLED','未确认电脑证书指纹。');
      if (operation !== activePair.current) return;
      const details = {serverId:target.id,deviceName:await lan.deviceName(),platform:'android'};
      if (operation !== activePair.current) return;
      let result:PairResult|undefined;
      if (withCode) {
        result=await request<PairResult>(target,'/auth/pair',post({...details,code}));
      } else {
        const {requestId,expiresInSeconds} = await request<{requestId:string; expiresInSeconds?:number}>(target,'/auth/pair/request',post(details));
        const until = Date.now()+(expiresInSeconds ?? 15)*1000;
        while (operation===activePair.current && Date.now() < until+500) {
          setRemaining(Math.max(0,Math.ceil((until-Date.now())/1000)));
          const reply=await request<PairResult&{status:string; reason?:string}>(target,`/auth/pair/request/${encodeURIComponent(requestId)}`);
          if (operation !== activePair.current) return;
          if (reply.status==='approved') {result=reply;break;}
          if (reply.status==='denied') {
            const outcome = reply.reason==='declined' ? '电脑已拒绝连接。请确认后重试，或输入配对码。'
              : reply.reason==='expired' ? '授权等待超时。请重新请求，或输入配对码。'
              : reply.reason==='unavailable' ? '授权请求已失效。请重新请求，或输入配对码。'
              : '请求被拒绝或已超时。请重新请求，或输入配对码。';
            throw new RequestError('PAIR_ENDED',outcome);
          }
          await delay(600);
        }
        if (operation !== activePair.current) return;
        if (!result) throw new RequestError('PAIR_ENDED','授权等待超时。请重新请求，或输入配对码。');
      }
      if (operation!==activePair.current) return;
      const trusted={computer:target,token:result.token,username:result.username};
      setSavingPair(true); setRemaining(null); setPairProgress('正在保存设备信任…');
      try { await lan.remember(JSON.stringify(trusted)); }
      catch { throw new RequestError('PAIR_SAVE_FAILED','无法在手机上保存连接。请重试。'); }
      if (operation!==activePair.current) return;
      remembered.current=trusted; setSession(trusted); setOnline(true); setSelected(null); setCode(''); navigate('home'); setMessage('');
    } catch(error) {
      if (operation===activePair.current) {
        const errorCode = error instanceof RequestError ? error.code : 'PAIR_FAILED';
        if (!['PAIR_ENDED','INVALID_CODE','CERT_CANCELLED','BUSY'].includes(errorCode)) {
          reportError(error, {screen: 'pair', metadata: {withCode, code: errorCode}});
        }
        setMessage(say(error));
      }
    }
    finally {if(operation===activePair.current){pairingInFlight.current=false;setBusy(false);setRemaining(null);setPairProgress('');setSavingPair(false);}}
  };
  const reconnectTrusted = async () => {
    const trusted = remembered.current;
    if (!trusted || reconnectInFlight.current) return;
    reconnectInFlight.current = true;
    const attempt = ++reconnectStarted.current;
    setReconnecting(true);
    try { await connect(trusted, trusted.computer, true); }
    finally {
      reconnectInFlight.current = false;
      // 本次手动重连结束才清除状态，避免后台自动重连影响界面反馈。
      if (reconnectStarted.current === attempt) setReconnecting(false);
    }
  };

  const openDiagnostics = async () => {
    if (!session) return;
    setDiagnostics(true); setDiagBusy(true); setDiagData(null);
    const target = session.computer;
    try {
      const netPromise:Promise<NetInfo|null> = lan.networkInfo ? lan.networkInfo().catch(()=>null) : Promise.resolve(null);
      const probePromise:Promise<NetProbe|null> = lan.diagnose
        ? lan.diagnose(target.host, target.port, 1800).catch(error => ({reachable:false, latencyMs:0, error:error instanceof Error ? error.message : '端口探测失败。'}))
        : Promise.resolve(null);
      const discoverPromise = lan.discover().catch(()=>[] as Host[]);
      const infoPromise = request<ServerInfo>(target,'/system/info').catch(() => undefined);
      const [net, probe, discovered, info] = await Promise.all([netPromise, probePromise, discoverPromise, infoPromise]);
      const trusted = info?.httpsFingerprint && lan.trustedCertificate
        ? await lan.trustedCertificate(session.computer.id).catch(()=>null)
        : null;
      setDiagData({net, probe, discovered, info, trusted});
    } catch (error) {
      setDiagData({error: say(error)});
    } finally { setDiagBusy(false); }
  };

  const trustDiagnosticCertificate = async () => {
    const info = diagData?.info;
    if (!session || !info?.httpsFingerprint) return;
    const fingerprint = info.httpsFingerprint;
    showDialog('确认电脑证书指纹', `请核对与电脑端「对外服务」显示的 SHA-256 指纹一致：\n\n${fingerprint}`, [
      {text:'取消', style:'cancel'},
      {text:'确认信任', onPress:()=>{
        const port = info.httpsPort ?? session.computer.port + 2;
        const task = lan.trustCertificate ? lan.trustCertificate(session.computer.id, session.computer.host, port, fingerprint) : Promise.resolve('');
        task.then(saved => setDiagData(current => current ? {...current, trusted: saved || normalizePrint(fingerprint), trustError: undefined} : current))
          .catch(error => setDiagData(current => current ? {...current, trustError: error instanceof Error ? error.message : '证书指纹校验失败。'} : current));
      }},
    ]);
  };

  useEffect(()=>{
    if (!session || !online) return;
    let pending = false;
    let failures = 0;
    const timer = setInterval(async ()=>{
      if (AppState.currentState !== 'active' || pending || remembered.current?.token !== session.token) return;
      pending = true;
      try {
        const url = session.computer;
        await request(url,'/auth/me',{headers:{Authorization:`Bearer ${session.token}`}});
        failures = 0;
      } catch (error) {
        if (remembered.current?.token !== session.token) return;
        if (error instanceof RequestError && ['TOKEN_REVOKED','UNAUTHORIZED'].includes(error.code)) {
          await requirePairing(session.computer);
          return;
        }
        failures += 1;
        if (failures >= 2) {
          setMessage(say(error));
          setOnline(false);
        }
      } finally { pending = false; }
    },5000);
    return ()=>clearInterval(timer);
    // setOnline 引用稳定（useCallback([store])），加入依赖不改变行为。
  },[session,online,requirePairing,setOnline]);

  const filesApi = useCallback(<T,>(path:string, body?:object, method?:string):Promise<T> => {
    if (!session) return Promise.reject(new Error('请先连接电脑。'));
    return request<T>(session.computer,path,{
      ...(method ? {method} : body ? post(body) : {}),
      headers:{...(body ? {'Content-Type':'application/json'} : {}),Authorization:`Bearer ${session.token}`},
      timeoutMs: 30000,
    });
  },[session]);

  useEffect(()=>{
    if (!session || !online) return;
    let active = true;
    request<ServerInfo>(session.computer,'/system/info').then(info=>{if (active) setServerVersion(info.version || '');}).catch(()=>undefined);
    return ()=>{active = false;};
  },[session,online]);

  const mediaSource = useCallback((mountId:string, path:string) => {
    if (!session || !localIp(session.computer.host) || !Number.isInteger(session.computer.port) || session.computer.port < 1 || session.computer.port > 65535) {
      return {uri:'', headers:{}} as {uri:string; headers:Record<string,string>};
    }
    return {uri:`http://${session.computer.host}:${session.computer.port}/api/v1/fs/media?mountId=${encodeURIComponent(mountId)}&path=${encodeURIComponent(path)}`, headers:{Authorization:`Bearer ${session.token}`}};
  }, [session]);

  const backup = useBackup(session, online, filesApi);

  const forget = async () => {
    const trusted=remembered.current;
    remembered.current=null;
    if (trusted) await pauseBackup(trusted)?.catch(()=>undefined);
    navigate('home');
    if (trusted && online) await request(trusted.computer,'/auth/logout',{method:'POST',headers:{Authorization:`Bearer ${trusted.token}`}}).catch(()=>undefined);
    await lan.forget(); setOnline(false);setSession(null);setSelected(null);setMessage('');
    scan();
  };
  const confirmForget = () => showDialog('解除此手机的配对？', '解除后需要重新在电脑上确认才能访问家庭云盘，电脑上的文件不会删除。', [
    {text: '取消', style: 'cancel'},
    {text: '解除配对', style: 'destructive', onPress: () => forget().catch(() => setMessage('无法解除配对，请重试。'))},
  ]);
  const saveDeviceName = async () => {
    const name = nameDraft.trim();
    if (!name || name.length > 32 || nameBusy) return;
    setNameBusy(true);
    try {
      await lan.setDeviceName?.(name);
      setDeviceName(name);
      // 已连接时同步到电脑：更新设备列表显示名与相册备份任务里的设备名。
      if (session && online) {
        await filesApi('/auth/device-name', {name}, 'PATCH').catch(() => undefined);
      }
      setNameOpen(false);
    } finally {
      setNameBusy(false);
    }
  };
  const back = () => {
    if (savingPair) return;
    activePair.current++;
    pairingInFlight.current=false;
    setRemaining(null);setPairProgress('');setBusy(false);setSelected(null);setMessage('');setShowCode(false);
  };

  if (session && !selected) {
    const openTab = (next: Tab) => navigate(next);
    const openQuickUpload = () => {
      if (!store.getState().online || quickUploadInFlight.current) return;
      const upload = (images: boolean) => {
        const current = store.getState();
        if (!current.online || current.session?.token !== session.token || quickUploadInFlight.current) return;
        quickUploadInFlight.current = true;
        setQuickUploadBusy(true);
        void pickUploads(session, 'personal', '', images).then(count => {
          if (count && store.getState().session?.token === session.token) openTab('transfers');
        }).catch(() => {
          if (store.getState().session?.token === session.token) showDialog('无法上传', '请检查电脑连接后重试。');
        }).finally(() => {
          quickUploadInFlight.current = false;
          setQuickUploadBusy(false);
        });
      };
      showDialog('快捷上传', '所选文件将上传到「我的空间」根目录。若要上传到其他文件夹，请在文件页打开目标文件夹。', [
        {text:'取消', style:'cancel'},
        {text:'选择文件', onPress:()=>upload(false)},
        {text:'选择照片', onPress:()=>upload(true)},
      ]);
    };
    const openAllFiles = () => {
      setFilesIntent({type: 'browse', token: Date.now()});
      openTab('files');
    };
    const openCategory = (kind: CategoryKind) => {
      if (kind === 'image') { setAlbumOpen(true); return; }
      setFilesIntent({type: 'category', kind, token: Date.now()});
      openTab('files');
    };
    const openFile = (file: HomeFileTarget) => {
      if (file.kind === 'image') { setHomePhoto({file, session}); return; }
      setFilesIntent({type: 'open', ...file, token: Date.now()});
      openTab('files');
    };
    const openBackup = () => setBackupOpen(true);
    const tabs = [['home', '首页'], ['files', '文件'], ['transfers', '传输'], ['mine', '我的']] as const;
    const updateBanner = appUpdate.available ? <UpdateBanner
      update={appUpdate.available}
      busy={appUpdate.busy}
      progress={appUpdate.progress}
      onUpdate={()=>{appUpdate.install().catch(()=>undefined);}}
      onDismiss={()=>{appUpdate.dismiss().catch(()=>undefined);}}
    /> : null;
    // 上一标签页（切换动画期间保留一帧，用于滑出）。
    const previousTab = tabHistory[1]?.tab ?? null;
    const renderTabContent = (page: Tab) => (
      page === 'home' ? <HomeScreen api={filesApi} connectionId={session.computer.id} hostName={session.computer.name} hostAddress={`${session.computer.host}:${session.computer.port}`} online={online} backup={backup}
        reconnect={reconnectTrusted} reconnecting={reconnecting} openFiles={openAllFiles} openCategory={openCategory} openFile={openFile} openBackup={openBackup}
        updateBanner={updateBanner}/>
      : page === 'files' ? <View style={styles.offlineScreen}>
          <View style={styles.phoneHead}><View><Text style={styles.phoneTitle}>文件</Text><Text style={styles.phoneSub}>{session.computer.name} · 离线</Text></View></View>
          <View style={styles.emptyCard}><Mark icon={'server'}/><Text style={styles.heroTitle}>电脑暂时离线</Text><Text style={styles.copy}>重新连接后即可继续浏览家庭空间。</Text><Action label={reconnecting ? '正在连接…' : '重新连接'} disabled={reconnecting} onPress={reconnectTrusted}/></View>
        </View>
      : page === 'transfers' ? <Transfers session={session}/>
      : <ScrollView contentContainerStyle={styles.screen}>
          <View style={styles.phoneHead}><View><Text style={styles.phoneTitle}>我的</Text><Text style={styles.phoneSub}>{session.username} · 家庭云盘</Text></View><Tag label={online ? '在线' : '离线'} dot tone={online ? 'info' : 'neutral'}/></View>
          {message !== '' ? <Notice tone={online?'info':'warn'}><NoticeText tone={online?'info':'warn'}>{message}</NoticeText></Notice> : null}
          <Pressable accessibilityRole={online ? undefined : 'button'} accessibilityState={{disabled: !online && reconnecting}} onPress={online ? undefined : reconnectTrusted} style={({pressed})=>[styles.hostCard, !online&&pressed&&styles.rowPressed]}>
            <View style={styles.hostCardHead}>
              <Tile icon={'monitor'}/>
              <View style={styles.hostCardCopy}><Text style={styles.hostName}>{session.computer.name}</Text><Text style={styles.copy}>{reconnecting ? '正在连接…' : online ? '已连接' : '电脑离线'} · {session.username}</Text></View>
              <Tag label={online ? '在线' : '离线'} dot tone={online ? 'info' : 'neutral'}/>
            </View>
            <View style={styles.hostAddress}><Text style={styles.rowLabel}>局域网地址</Text><Text style={styles.mono}>{session.computer.host}:{session.computer.port}</Text></View>
          </Pressable>
          <View style={styles.panel}>
            {nameOpen ? <View style={styles.rowMain}>
              <Text style={styles.fieldLabel}>设备名称</Text>
              <TextInput accessibilityLabel="设备名称" value={nameDraft} onChangeText={setNameDraft} maxLength={32} autoCorrect={false} editable={!nameBusy} style={styles.input}/>
              <Text style={styles.copy}>手机在电脑上的显示名称，最长 32 个字符。{online ? '保存后电脑的设备列表与相册备份会同步更新。' : '保存后，连接电脑时会同步到电脑。'}</Text>
              <View style={[styles.row, {justifyContent:'space-between'}]}>
                <Action label="取消" secondary disabled={nameBusy} onPress={()=>setNameOpen(false)}/>
                <Action label={nameBusy ? '保存中…' : '保存'} disabled={nameBusy || !nameDraft.trim()} onPress={saveDeviceName}/>
              </View>
            </View> : <Pressable accessibilityRole="button" onPress={()=>{setNameDraft(deviceName); setNameOpen(true);}} style={({pressed})=>[styles.row, pressed&&styles.rowPressed]}>
              <View style={styles.rowMain}><Text style={styles.rowLabel}>设备名称</Text><Text style={styles.copy}>{deviceName} · 手机在电脑上的显示名</Text></View>
              <Chevron/>
            </Pressable>}
          </View>
          <View style={styles.panel}>
            <Pressable accessibilityRole="button" onPress={openBackup} style={({pressed})=>[styles.row, pressed&&styles.rowPressed]}>
              <View style={styles.rowMain}><Text style={styles.rowLabel}>备份设置</Text><Text style={styles.copy}>相册、备份位置与条件</Text></View>
              <Chevron/>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={()=>{openDiagnostics().catch(()=>undefined);}} style={({pressed})=>[styles.row, styles.rowDivider, pressed&&styles.rowPressed]}>
              <View style={styles.rowMain}><Text style={styles.rowLabel}>连接诊断</Text><Text style={styles.copy}>{online ? 'Wi-Fi、网段、端口与证书指纹' : '等待电脑重新上线'}</Text></View>
              <Tag label={online ? '正常' : '等待'} dot tone={online ? 'success' : 'warn'}/>
              <Chevron/>
            </Pressable>
          </View>
          {updateBanner}
          <View style={styles.panel}>
            <View style={styles.row}>
              <View style={styles.rowMain}><Text style={styles.rowLabel}>关于 UniSpace</Text><Text style={styles.copy}>{`手机端 v${appVersion || '0.1.0'}${serverVersion ? ` · 电脑端 v${serverVersion}` : ''}`}</Text></View>
              <Tag label="局域网" tone="neutral"/>
            </View>
            <View style={[styles.row, styles.rowDivider]}>
              <View style={styles.rowMain}><Text style={styles.rowLabel}>数据留在自己家</Text><Text style={styles.copy}>文件和备份只保存在你的电脑，不经过云端，局域网内不限速访问。</Text></View>
            </View>
          </View>
          <Pressable accessibilityRole="button" onPress={confirmForget} style={({pressed})=>[styles.dangerButton, pressed&&styles.dim]}>
            <Text style={styles.dangerText}>解除此手机的配对</Text>
          </Pressable>
        </ScrollView>
    );
    return <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.ambient}/>
      {homePhoto?.session === session && tab === 'home' && !backupOpen && !albumOpen &&
        <CloudPhotoPreview target={homePhoto.file} api={filesApi} mediaSource={mediaSource} onClose={() => setHomePhoto(null)}
          download={() => queueTransfer(session, {...homePhoto.file, direction:'download'})} onDownloaded={() => openTab('transfers')}/>}
      <View style={styles.workspaceBody}>
        {backupLayer.mounted && <Entrance variant="panel" visible={backupLayer.visible} exit={!backupLayer.visible}
          pointerEvents={backupLayer.visible ? 'auto' : 'none'} style={[styles.workspaceBody, styles.layer]}>
          <Backup api={filesApi} model={backup} online={online} deviceName={deviceName} back={()=>setBackupOpen(false)}/>
        </Entrance>}
        {albumLayer.mounted && <Entrance variant="panel" visible={albumLayer.visible} exit={!albumLayer.visible}
          pointerEvents={albumLayer.visible ? 'auto' : 'none'} style={[styles.workspaceBody, styles.layer]}>
          <Albums api={filesApi} mediaSource={mediaSource} model={backup} online={online}
            download={(mountId,path,name,size)=>queueTransfer(session,{direction:'download',mountId,path,name,size})}
            onDownloaded={()=>{setAlbumOpen(false);openTab('transfers');}} openBackup={()=>{setAlbumOpen(false);setBackupOpen(true);}} back={()=>setAlbumOpen(false)}/>
        </Entrance>}
        <Entrance variant="tab" visible={!backupOpen && !albumOpen && tab === 'files' && online}
          style={[styles.workspaceBody, (backupOpen || albumOpen || tab !== 'files' || !online) && styles.hidden]}>
          <Files key={session.token} api={filesApi} hostName={session.computer.name} intent={filesIntent} online={online}
            mediaSource={mediaSource}
            previewEnabled={!backupOpen && !albumOpen && tab === 'files'} active={!backupOpen && !albumOpen && tab === 'files' && online}
            upload={(mountId,path,images)=>pickUploads(session,mountId,path,images)}
            download={(mountId,path,name,size)=>queueTransfer(session,{direction:'download',mountId,path,name,size})}
            showTransfers={()=>openTab('transfers')}/>
        </Entrance>
        {!backupOpen && !albumOpen && (tab !== 'files' || !online) &&
          <View style={styles.workspaceBody}>
            {previousTab ? <Entrance variant="slide" visible exit slideFrom={-tabHistory[0].side * slideOffset} style={[styles.workspaceBody, {pointerEvents: 'none'}]}>
              {renderTabContent(previousTab)}
            </Entrance> : null}
            <Entrance key={tab} variant="slide" visible slideFrom={tabHistory[0].side * slideOffset} style={styles.workspaceBody}>
              {renderTabContent(tab)}
            </Entrance>
          </View>}
      </View>
      {!backupOpen && !albumOpen && <MotionModal visible={diagnostics} transparent onRequestClose={()=>setDiagnostics(false)}>
        <View style={styles.diagOverlay}><Entrance variant="sheet" visible={diagnostics} style={styles.diagMotion} accessibilityViewIsModal><ScrollView contentContainerStyle={styles.diagSheet}>
          <View style={styles.diagHead}>
            <Text accessibilityRole="header" style={styles.diagTitle}>连接诊断</Text>
            <Pressable accessibilityRole="button" onPress={()=>setDiagnostics(false)} style={styles.diagClose}><Text style={styles.diagCloseText}>关闭</Text></Pressable>
          </View>
          {diagBusy && <Text style={styles.copy}>正在检查网络与电脑服务…</Text>}
          {diagData?.error ? <Notice tone="warn"><NoticeText tone="warn">{diagData.error}</NoticeText></Notice> : null}
          {diagData?.net ? <View style={styles.panel}>
            <Text style={styles.diagSection}>当前网络</Text>
            <View style={styles.row}><View style={styles.rowMain}><Text style={styles.rowLabel}>Wi-Fi 名称</Text><Text style={styles.copy}>{diagData.net.ssid || '未授权读取或非 Wi-Fi 连接'}</Text></View></View>
            <View style={[styles.row, styles.rowDivider]}><View style={styles.rowMain}><Text style={styles.rowLabel}>本机 IP</Text><Text style={styles.mono}>{diagData.net.localIp || '未知'}{diagData.net.prefixLength ? ` /${diagData.net.prefixLength}` : ''}</Text></View></View>
            <View style={[styles.row, styles.rowDivider]}><View style={styles.rowMain}><Text style={styles.rowLabel}>与电脑同网段</Text><Text style={styles.copy}>{diagData.probe?.sameSubnet ? '是' : '否或无法判断'}</Text></View><Tag label={diagData.probe?.sameSubnet ? '同网段' : '需检查'} dot tone={diagData.probe?.sameSubnet ? 'success' : 'warn'}/></View>
            <View style={[styles.row, styles.rowDivider]}><View style={styles.rowMain}><Text style={styles.rowLabel}>端口连通性</Text><Text style={styles.copy}>{diagData.probe?.reachable ? `可连接 ${session.computer.host}:${session.computer.port} · ${diagData.probe.latencyMs} ms` : diagData.probe?.error || '无法连接'}</Text></View><Tag label={diagData.probe?.reachable ? '正常' : '失败'} dot tone={diagData.probe?.reachable ? 'success' : 'warn'}/></View>
            <View style={[styles.row, styles.rowDivider]}><View style={styles.rowMain}><Text style={styles.rowLabel}>mDNS / UDP 发现</Text><Text style={styles.copy}>{diagData.discovered ? `发现 ${diagData.discovered.length} 台电脑${diagData.discovered.some(item=>item.id===session.computer.id) ? '，包含当前电脑' : ''}` : '未执行'}</Text></View></View>
          </View> : null}
          {diagData?.info ? <View style={styles.panel}>
            <Text style={styles.diagSection}>电脑与 HTTPS 证书</Text>
            <View style={styles.row}><View style={styles.rowMain}><Text style={styles.rowLabel}>电脑名称</Text><Text style={styles.copy}>{diagData.info.name || session.computer.name} · v{diagData.info.version || '—'}</Text></View></View>
            <View style={[styles.row, styles.rowDivider]}><View style={styles.rowMain}><Text style={styles.rowLabel}>HTTPS 服务</Text><Text style={styles.copy}>{diagData.info.httpsEnabled ? `已开启 · 端口 ${diagData.info.httpsPort ?? session.computer.port + 2}` : '未开启（局域网 HTTP）'}</Text></View><Tag label={diagData.info.httpsEnabled ? 'HTTPS' : 'HTTP'} dot tone={diagData.info.httpsEnabled ? 'success' : 'neutral'}/></View>
            {diagData.info.httpsFingerprint ? <View style={[styles.row, styles.rowDivider]}><View style={styles.rowMain}><Text style={styles.rowLabel}>证书指纹（SHA-256）</Text><Text style={styles.diagFingerprint}>{diagData.info.httpsFingerprint}</Text></View></View> : null}
            {diagData.info.httpsFingerprint ? <View style={[styles.row, styles.rowDivider]}><View style={styles.rowMain}><Text style={styles.rowLabel}>指纹信任状态</Text><Text style={styles.copy}>{normalizePrint(diagData.trusted) === normalizePrint(diagData.info.httpsFingerprint) ? '已确认并固定此指纹' : diagData.trusted ? '指纹已变化，请重新确认' : '尚未确认'}</Text></View>{normalizePrint(diagData.trusted) === normalizePrint(diagData.info.httpsFingerprint) ? <Tag label="已信任" dot/> : <Action label="核对并信任" onPress={trustDiagnosticCertificate}/>}</View> : null}
            {diagData.trustError ? <View style={styles.diagNotice}><Notice tone="warn"><NoticeText tone="warn">{diagData.trustError}</NoticeText></Notice></View> : null}
          </View> : null}
        </ScrollView></Entrance></View>
      </MotionModal>}
      {!backupOpen && !albumOpen && <View style={styles.tabWrap}>
        <View style={styles.tabBar} accessibilityRole="tablist">
          {tabs.map(([key,label])=>{
            const active = tab===key;
            return <React.Fragment key={key}>
              {key === 'transfers' && <View style={styles.tabCenter}>
                <Pressable accessibilityRole="button" accessibilityLabel="快捷上传"
                  accessibilityHint={online ? '选择文件或照片，上传到我的空间' : '连接电脑后可用'}
                  accessibilityState={{disabled:!online || quickUploadBusy, busy:quickUploadBusy}} disabled={!online || quickUploadBusy}
                  onPress={openQuickUpload} style={({pressed})=>[styles.tabFab, (pressed || !online || quickUploadBusy) && styles.dim]}>
                  <Text accessible={false} style={styles.tabPlus}>+</Text>
                </Pressable>
              </View>}
              <Pressable accessibilityRole="tab" accessibilityState={{selected:active}} onPress={()=>openTab(key)} style={styles.tab}>
                <TabIcon name={key} size={22} color={active?colors.accent:colors.ink3}/>
                <Text style={[styles.tabText, active&&styles.activeTabText]}>{label}</Text>
              </Pressable>
            </React.Fragment>;
          })}
        </View>
      </View>}
    </SafeAreaView>;
  }

  return <SafeAreaView style={styles.safe}><StatusBar barStyle="dark-content" backgroundColor={colors.ambient}/>
    <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
      <Text style={styles.brand}>UniSpace</Text>
      <Text accessibilityRole="header" style={styles.title}>{selected ? '连接电脑' : session && online ? '家庭云盘' : '附近的电脑'}</Text>
      <View style={styles.heroPanel}>
        <View style={styles.heroTop}>
          <Mark icon={'server'}/>
          <View style={styles.heroCopy}>
            <Text style={styles.heroTitle}>{selected?.name || session?.computer.name || '你的家庭云盘'}</Text>
            <Text style={styles.heroSub}>{selected ? `${selected.host}:${selected.port}` : session && online ? `已连接 · ${session.username}` : '手机和电脑连接同一个 Wi-Fi 即可使用。'}</Text>
          </View>
        </View>
      </View>
      {appUpdate.available ? <UpdateBanner
        update={appUpdate.available}
        busy={appUpdate.busy}
        progress={appUpdate.progress}
        onUpdate={()=>{appUpdate.install().catch(()=>undefined);}}
        onDismiss={()=>{appUpdate.dismiss().catch(()=>undefined);}}
      /> : null}
      {message!=='' && <Notice tone="warn"><NoticeText tone="warn">{message}</NoticeText></Notice>}
      {selected ? <View style={styles.group}>
        {remaining!==null ? <Notice><NoticeText>请在 Windows 上允许连接。剩余 {remaining} 秒。</NoticeText></Notice>
          : pairProgress !== '' && <Notice><NoticeText>{pairProgress}</NoticeText></Notice>}
        {showCode && <View style={styles.panel}>
          <Text style={styles.fieldLabel}>六位配对码</Text>
          <TextInput accessibilityLabel="六位配对码" value={code} onChangeText={setCode} editable={!busy} keyboardType="number-pad" maxLength={6} style={styles.input}/>
          <Action label="使用配对码连接" disabled={busy} onPress={()=>pair(true)}/>
        </View>}
        <Action label="请求电脑授权" disabled={busy} onPress={()=>pair(false)}/>
        {!showCode && <Action label="输入配对码" secondary disabled={busy} onPress={()=>setShowCode(true)}/>}
        <Action label={busy?'取消并返回':'返回附近的电脑'} secondary disabled={savingPair} onPress={back}/>
      </View> : session && online ? <View style={styles.group}>
        <View style={styles.panel}>
          <View style={styles.row}><View style={styles.rowMain}><Text style={styles.rowLabel}>这部手机已受信任</Text><Text style={styles.copy}>之后打开 UniSpace 会自动连接。</Text></View><Tag label="已信任" dot/></View>
          <Pressable accessibilityRole="button" onPress={()=>{setSelected(null);navigate('home', true);}} style={({pressed})=>[styles.row, styles.rowDivider, pressed&&styles.rowPressed]}><View style={styles.rowMain}><Text style={styles.rowLabel}>相册备份</Text><Text style={styles.copy}>管理备份目标与条件</Text></View><Chevron/></Pressable>
          <Pressable accessibilityRole="button" onPress={()=>{setSelected(null);setFilesIntent({type:'browse',token:Date.now()});navigate('files');}} style={({pressed})=>[styles.row, styles.rowDivider, pressed&&styles.rowPressed]}><View style={styles.rowMain}><Text style={styles.rowLabel}>浏览家庭空间</Text><Text style={styles.copy}>查看个人与共享文件</Text></View><Chevron/></Pressable>
          <Pressable accessibilityRole="button" onPress={()=>{setSelected(null);navigate('transfers');}} style={({pressed})=>[styles.row, styles.rowDivider, pressed&&styles.rowPressed]}><View style={styles.rowMain}><Text style={styles.rowLabel}>传输中心</Text><Text style={styles.copy}>查看上传、下载与失败重试</Text></View><Chevron/></Pressable>
        </View>
        <Action label="解除此手机的配对" secondary onPress={confirmForget}/>
      </View> : <View style={styles.group}>
        {session && <Pressable accessibilityRole="button" accessibilityState={{disabled: reconnecting}} disabled={reconnecting} style={({pressed})=>[styles.hostRow, pressed&&styles.rowPressed]} onPress={reconnectTrusted}><Tile icon={'monitor'}/><View style={styles.rowMain}><Text style={styles.rowLabel}>{session.computer.name}</Text><Text style={styles.copy}>{reconnecting ? '正在连接…' : '已信任 · 离线，点按连接'}</Text></View><Chevron/></Pressable>}
        {hosts.filter(host=>host.id!==session?.computer.id).map(host=><Pressable accessibilityRole="button" key={host.id} onPress={()=>choose(host)} style={({pressed})=>[styles.hostRow, pressed&&styles.rowPressed]}><Tile icon={'monitor'}/><View style={styles.rowMain}><Text style={styles.rowLabel}>{host.name}</Text><Text style={styles.copy}>{host.host}:{host.port} · 可配对</Text></View><Chevron/></Pressable>)}
        {searching ? <View style={styles.searchState}><Text style={styles.copy}>正在查找家庭网络中的电脑…</Text></View> : <Action label="重新查找" secondary onPress={()=>resume()}/>}
        {manual ? <View style={styles.panel}>
          <Text style={styles.fieldLabel}>电脑地址</Text>
          <TextInput accessibilityLabel="电脑地址" autoCapitalize="none" autoCorrect={false} autoComplete="off" value={address} onChangeText={setAddress} style={styles.input} placeholder="192.168.1.24:8787"/>
          <Action label="查找电脑" disabled={busy} onPress={findManual}/>
        </View> : <Action label="手动连接" secondary onPress={()=>setManual(true)}/>}
      </View>}
    </ScrollView></SafeAreaView>;
}

export function AppProviders({children}: {children: React.ReactNode}) {
  const [queryClient] = useState(() => new QueryClient({defaultOptions: {queries: {retry: false}}}));
  return <GestureHandlerRootView style={styles.root}><QueryClientProvider client={queryClient}><MotionProvider><DialogProvider>{children}</DialogProvider></MotionProvider></QueryClientProvider></GestureHandlerRootView>;
}

export default function App() { return <SafeAreaProvider><AppProviders><Workspace/></AppProviders></SafeAreaProvider>; }

const styles=StyleSheet.create({
  root:{flex:1},
  safe:{flex:1,backgroundColor:colors.ambient},
  workspaceBody:{flex:1},
  screen:{paddingHorizontal:18,paddingTop:18,paddingBottom:26,gap:14},
  brand:{color:colors.accent,fontSize:13,fontWeight:'600',letterSpacing:.2},
  title:{...typeScale.title,marginTop:-8},
  phoneHead:{flexDirection:'row',alignItems:'flex-start',justifyContent:'space-between',gap:12,paddingTop:4,marginBottom:2},
  phoneTitle:typeScale.title,
  phoneSub:{marginTop:4,color:colors.ink2,fontSize:12.5},
  hidden:{display:'none'},
  // 整页覆盖层：绝对定位铺满工作区，退出动画期间下层标签页同步显现。
  // 背景与根容器一致，避免覆盖层透明露出下层内容。
  layer:{position:'absolute',top:0,left:0,right:0,bottom:0,backgroundColor:colors.ambient},
  offlineScreen:{flex:1,paddingHorizontal:18,paddingTop:18},
  emptyCard:{marginTop:28,alignItems:'center',gap:12,padding:24,borderRadius:22,borderWidth:1,borderColor:colors.glassBorder,backgroundColor:colors.card,...cardShadow},
  heroPanel:{gap:10,padding:16,borderRadius:radii.panel,borderWidth:1,borderColor:colors.glassBorder,backgroundColor:colors.card,...cardShadow},
  heroTop:{flexDirection:'row',alignItems:'center',gap:12},
  heroCopy:{flex:1,minWidth:0,gap:3},
  heroTitle:{fontSize:20,fontWeight:'600',color:colors.ink,letterSpacing:-.3},
  heroSub:{color:colors.ink2,fontSize:12.5,lineHeight:19},
  heroHint:{color:colors.ink3,fontSize:12.5,lineHeight:19},
  copy:{color:colors.ink2,fontSize:13.5,lineHeight:21},
  group:{gap:10},
  panel:{borderRadius:20,borderWidth:1,borderColor:colors.glassBorder,backgroundColor:colors.card,paddingHorizontal:16,...cardShadow},
  hostRow:{flexDirection:'row',alignItems:'center',gap:12,minHeight:64,paddingHorizontal:14,paddingVertical:10,borderRadius:18,borderWidth:1,borderColor:colors.glassBorder,backgroundColor:colors.card,...cardShadow},
  row:{flexDirection:'row',alignItems:'center',gap:12,minHeight:60,paddingVertical:10},
  rowDivider:{borderTopWidth:StyleSheet.hairlineWidth,borderTopColor:colors.line},
  rowPressed:{opacity:.72},
  rowMain:{flex:1,minWidth:0,gap:3},
  rowLabel:{color:colors.ink,fontSize:15,fontWeight:'500'},
  action:{minHeight:48,alignItems:'center',justifyContent:'center',paddingHorizontal:16,borderRadius:13},
  primaryAction:{backgroundColor:colors.cta,shadowColor:colors.accent,shadowOpacity:.3,shadowRadius:12,shadowOffset:{width:0,height:5},elevation:3},
  actionText:{color:'#FFFFFF',fontSize:15,fontWeight:'600'},
  secondary:{backgroundColor:colors.card,borderWidth:1,borderColor:colors.glassBorder,...cardShadow},
  secondaryText:{color:colors.ink,fontSize:15,fontWeight:'500'},
  dim:{opacity:.55},
  fieldLabel:{fontSize:13,color:colors.ink2,fontWeight:'500',marginBottom:6},
  input:{minHeight:46,backgroundColor:'rgba(255,255,255,0.78)',borderWidth:1,borderColor:colors.lineStrong,borderRadius:12,paddingHorizontal:12,color:colors.ink,marginBottom:10,fontSize:16},
  searchState:{paddingVertical:10,paddingHorizontal:4},
  hostCard:{padding:16,gap:14,borderRadius:20,borderWidth:1,borderColor:colors.glassBorder,backgroundColor:colors.card,...cardShadow},
  hostCardHead:{flexDirection:'row',alignItems:'center',gap:12},
  hostCardCopy:{flex:1,minWidth:0,gap:3},
  hostName:{fontSize:17,fontWeight:'600',color:colors.ink,letterSpacing:-.2},
  hostAddress:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:12,paddingTop:12,borderTopWidth:StyleSheet.hairlineWidth,borderTopColor:colors.line},
  mono:{color:colors.ink,fontSize:13.5,fontVariant:['tabular-nums']},
  dangerButton:{minHeight:48,alignItems:'center',justifyContent:'center',borderRadius:13,borderWidth:1,borderColor:'rgba(164,95,89,0.22)',backgroundColor:'rgba(245,233,231,0.72)'},
  dangerText:{color:colors.danger,fontSize:15,fontWeight:'600'},
  onlineDot:{width:10,height:10,borderRadius:5,backgroundColor:colors.success,marginTop:10},
  offlineDot:{backgroundColor:colors.warning},
  tabWrap:{paddingHorizontal:18,paddingTop:8,paddingBottom:10,alignItems:'center'},
  tabBar:{width:'100%',maxWidth:348,minHeight:60,flexDirection:'row',alignItems:'center',paddingHorizontal:4,paddingVertical:4,borderRadius:radii.pill,borderWidth:1,borderColor:colors.glassBorder,backgroundColor:colors.glassStrong,...glassShadow},
  tab:{flex:1,flexBasis:0,minWidth:0,minHeight:44,alignItems:'center',justifyContent:'center',gap:2,paddingVertical:2},
  tabCenter:{flex:1,flexBasis:0,minWidth:0,alignItems:'center'},
  tabFab:{width:48,height:48,borderRadius:radii.pill,marginTop:-16,backgroundColor:colors.cta,alignItems:'center',justifyContent:'center',shadowColor:colors.accent,shadowOpacity:.32,shadowRadius:12,shadowOffset:{width:0,height:6},elevation:5},
  tabPlus:{fontSize:26,lineHeight:30,color:'#fff',includeFontPadding:false},
  tabText:{fontSize:11,fontWeight:'500',color:colors.ink3},
  diagMotion:{maxHeight:'100%'},
  diagOverlay:{flex:1,justifyContent:'flex-end',backgroundColor:'rgba(38,44,54,0.28)'},
  diagSheet:{backgroundColor:colors.window,paddingHorizontal:18,paddingTop:14,paddingBottom:30,gap:12,borderTopLeftRadius:24,borderTopRightRadius:24,borderWidth:1,borderColor:colors.glassBorder},
  diagHead:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8},
  diagTitle:{fontSize:20,fontWeight:'600',color:colors.ink},
  diagClose:{minHeight:36,justifyContent:'center',paddingHorizontal:10},
  diagCloseText:{color:colors.accent,fontSize:14,fontWeight:'500'},
  diagSection:{fontSize:13,color:colors.ink3,fontWeight:'600',paddingTop:8,paddingBottom:2},
  diagFingerprint:{color:colors.ink2,fontSize:11.5,lineHeight:18,fontVariant:['tabular-nums']},
  diagNotice:{marginTop:4,marginBottom:14},
  activeTabText:{color:colors.accentStrong,fontWeight:'600'},
});
