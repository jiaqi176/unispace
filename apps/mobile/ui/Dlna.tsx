import React, {useEffect, useRef, useState} from 'react';
import {ActivityIndicator, Modal, NativeModules, ScrollView, StyleSheet, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {Cast} from 'lucide-react-native';
import {Pressable} from './Controls';
import {colors} from '../Theme';

export type CastApi = <T>(path:string, body?:object) => Promise<T>;
type Target = {name:string; video?:boolean} & ({uri:string} | {mountId:string; path:string; api:CastApi});
type Device = {id:string; name:string; address:string};
type Link = {url:string; mime:string; id:string};
const dlna = NativeModules.UnispaceDlna as {
  discover:()=>Promise<string>;
  cast:(id:string, source:string, mime:string, name:string, local:boolean)=>Promise<boolean>;
  control:(action:'Play'|'Pause'|'Stop')=>Promise<boolean>;
} | undefined;

export function DlnaButton({target, dark}: {target:Target; dark?:boolean}) {
  const [open, setOpen] = useState(false);
  if (!dlna) return null;
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel="投屏" onPress={() => setOpen(true)} style={styles.button}>
      <Cast color={dark ? '#FFFFFF' : colors.ink} size={20}/>
      <Text style={[styles.buttonText, dark && styles.light]}>投屏</Text>
    </Pressable>
    {open && <DlnaPanel target={target} close={() => setOpen(false)}/>}
  </>;
}

function DlnaPanel({target, close}: {target:Target; close:()=>void}) {
  const [devices, setDevices] = useState<Device[]>([]);
  const [active, setActive] = useState<Device | null>(null);
  const [paused, setPaused] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const alive = useRef(true);
  const casting = useRef(false);
  const inFlight = useRef(false);
  const release = useRef<null | (()=>Promise<unknown>)>(null);
  const cleanup = async () => {
    try { if (casting.current) await dlna!.control('Stop'); }
    finally {
      casting.current = false;
      const revoke = release.current;
      release.current = null;
      await revoke?.().catch(() => undefined);
    }
  };
  useEffect(() => {
    alive.current = true;
    void discover();
    return () => {
      alive.current = false;
      if (!inFlight.current) void cleanup().catch(() => undefined);
    };
  // The sheet is mounted for one preview target.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run(label:string, action:()=>Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(label);
    setError('');
    try { await action(); }
    catch (e) { if (alive.current) setError(e instanceof Error ? e.message : '投屏操作失败，请重试。'); }
    finally {
      inFlight.current = false;
      if (alive.current) setBusy('');
      else await cleanup().catch(() => undefined);
    }
  }
  async function discover() {
    await run('正在搜索电视…', async () => {
      const found:Device[] = JSON.parse(await dlna!.discover());
      if (!alive.current) return;
      setDevices(found);
      if (!found.length) setError('没有找到电视。请确认手机和电视在同一局域网，并已开启电视的 DLNA 功能。');
    });
  }
  async function start(device:Device) {
    await run('正在连接电视…', async () => {
      try {
        if ('uri' in target) {
          await dlna!.cast(device.id, target.uri, '', target.name, true);
        } else {
          const {api, mountId, path} = target;
          const link = await api<Link>('/cast/media', {mountId, path, receiver:device.address});
          release.current = () => api('/cast/release', {id:link.id});
          if (!alive.current) return;
          await dlna!.cast(device.id, link.url, link.mime, target.name, false);
        }
        casting.current = true;
        if (alive.current) { setActive(device); setPaused(false); }
      } catch (error) {
        await cleanup();
        throw error;
      }
    });
  }
  const stop = () => run('正在停止投屏…', async () => {
    try { await cleanup(); } finally { if (alive.current) setActive(null); }
  });
  const toggle = () => run('正在控制电视…', async () => {
    await dlna!.control(paused ? 'Play' : 'Pause');
    if (alive.current) setPaused(!paused);
  });

  return <Modal transparent animationType="fade" onRequestClose={close}>
    <SafeAreaView style={styles.overlay}>
      <View style={styles.sheet} accessibilityViewIsModal>
        <View style={styles.row}>
          <Text accessibilityRole="header" style={styles.heading}>投屏到电视</Text>
          <Action label="关闭" onPress={close}/>
        </View>
        {busy !== '' && <View style={styles.feedback}><ActivityIndicator color={colors.accent}/><Text accessibilityLiveRegion="polite" style={styles.description}>{busy}</Text></View>}
        {error !== '' && <Text accessibilityLiveRegion="polite" style={styles.description}>{error}</Text>}
        {active ? <>
          <Text style={styles.description}>当前设备 {active.name}</Text>
          <View style={styles.row}>
            {target.video && <Action label={paused ? '播放' : '暂停'} disabled={Boolean(busy)} onPress={toggle}/>}
            <Action label="停止投屏" disabled={Boolean(busy)} onPress={stop}/>
          </View>
          <Text style={styles.description}>关闭此面板会停止投屏。</Text>
        </> : <>
          <ScrollView style={styles.devices} keyboardShouldPersistTaps="handled">
            {devices.map(device => <Action key={device.id} label={device.name} disabled={Boolean(busy)} onPress={() => start(device)}/>)}
          </ScrollView>
          <Action label="重新搜索" disabled={Boolean(busy)} onPress={discover}/>
        </>}
      </View>
    </SafeAreaView>
  </Modal>;
}

function Action({label, disabled, onPress}: {label:string; disabled?:boolean; onPress:()=>void}) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.button, styles.choice, disabled && styles.disabled]}>
    <Text style={styles.buttonText}>{label}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  overlay:{flex:1, justifyContent:'flex-end', paddingHorizontal:12, paddingBottom:10, backgroundColor:'rgba(27,33,41,0.35)'},
  sheet:{maxHeight:'85%', padding:18, gap:12, borderRadius:22, backgroundColor:colors.cardStrong},
  row:{flexDirection:'row', justifyContent:'space-between', alignItems:'center', gap:8},
  feedback:{flexDirection:'row', alignItems:'center', gap:8},
  heading:{flex:1, fontSize:18, fontWeight:'600', color:colors.ink},
  description:{fontSize:14, color:colors.ink2},
  devices:{flexGrow:0},
  button:{minHeight:44, alignItems:'center', justifyContent:'center', flexDirection:'row', gap:7, paddingHorizontal:12},
  choice:{backgroundColor:colors.content, marginVertical:3, borderRadius:12},
  buttonText:{color:colors.ink, fontSize:14, fontWeight:'600', flexShrink:1},
  light:{color:'#FFFFFF'},
  disabled:{opacity:0.5},
});
