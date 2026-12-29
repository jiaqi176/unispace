import React, {useEffect, useRef, useState} from 'react';
import {ActivityIndicator, StatusBar, StyleSheet, Text, View} from 'react-native';
import {useEvent} from 'expo';
import {useVideoPlayer, VideoView, type VideoSource} from 'expo-video';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import {AnimatedIcon} from './animated-icon';
import {Pressable} from './Controls';
import {MotionModal} from './Motion';

export type MediaSource = (mountId:string, path:string) => {uri:string; headers:Record<string,string>};

function Playback({source, name, offline, retry}: {source:VideoSource; name:string; offline:boolean; retry:()=>void}) {
  const player = useVideoPlayer(source, value => { value.staysActiveInBackground = false; });
  const {status} = useEvent(player, 'statusChange', {status:player.status});
  const failed = offline || status === 'error';
  useEffect(() => { if (offline) player.pause(); }, [offline, player]);
  return <View style={styles.stage}>
    <VideoView player={player} accessibilityLabel={name} style={styles.video} nativeControls
      contentFit="contain" fullscreenOptions={{enable:true}} allowsPictureInPicture={false}/>
    {status === 'loading' && !failed && <View style={styles.feedback} pointerEvents="none" accessibilityLiveRegion="polite">
      <ActivityIndicator color="#FFFFFF"/><Text style={styles.label}>正在加载视频…</Text>
    </View>}
    {failed && <View style={styles.feedback} accessibilityLiveRegion="polite">
      <Text style={styles.label}>{offline ? '电脑已断开连接，请恢复连接后重试。' : '无法播放此视频。请检查连接，或下载后用其他播放器打开。'}</Text>
      <Pressable accessibilityRole="button" style={styles.action} onPress={retry}><Text style={styles.label}>重试播放</Text></Pressable>
    </View>}
  </View>;
}

export function VideoPreview({source, name, onClose, cast, download, onDownloaded, offline = false}: {
  source:VideoSource; name:string; onClose:()=>void; cast?:React.ReactNode;
  download?:()=>Promise<unknown>; onDownloaded?:()=>void; offline?:boolean;
}) {
  const [attempt, setAttempt] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  useEffect(() => () => { request.current += 1; }, []);
  const close = () => { request.current += 1; onClose(); };
  const save = async () => {
    if (!download || downloading) return;
    const id = ++request.current;
    setDownloading(true); setError('');
    try {
      await download();
      if (request.current === id) { close(); onDownloaded?.(); }
    } catch (failure) {
      if (request.current !== id) return;
      setError(failure instanceof Error ? failure.message : '下载失败，请重试。');
      setDownloading(false);
    }
  };
  return <MotionModal presentationStyle="fullScreen" statusBarTranslucent navigationBarTranslucent onRequestClose={close}>
    <SafeAreaProvider style={styles.black}>
      <SafeAreaView style={styles.black} accessibilityViewIsModal>
        <StatusBar barStyle="light-content"/>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="关闭" onPress={close} style={styles.action}>
            <AnimatedIcon name="chevronLeft" color="#FFFFFF" size={26}/>
          </Pressable>
          <Text accessibilityRole="header" numberOfLines={2} style={styles.title}>{name}</Text>
          <View style={styles.spacer}/>
        </View>
        <Playback key={attempt} source={source} name={name} offline={offline} retry={() => setAttempt(value => value + 1)}/>
        <View style={styles.footer}>
          {cast}
          {download && <Pressable accessibilityRole="button" disabled={downloading || offline} accessibilityState={{disabled:downloading || offline}} onPress={save} style={styles.action}>
            <Text style={styles.label}>{downloading ? '正在添加下载…' : '下载文件'}</Text>
          </Pressable>}
        </View>
        {error !== '' && <Text accessibilityLiveRegion="polite" style={[styles.label, styles.error]}>{error}</Text>}
      </SafeAreaView>
    </SafeAreaProvider>
  </MotionModal>;
}

const styles = StyleSheet.create({
  black:{flex:1, backgroundColor:'#000000'},
  header:{minHeight:56, paddingHorizontal:8, flexDirection:'row', alignItems:'center'},
  title:{flex:1, color:'#FFFFFF', fontSize:18, textAlign:'center', fontWeight:'600'},
  spacer:{width:48},
  stage:{flex:1, alignItems:'center', justifyContent:'center'},
  video:{width:'100%', height:'100%'},
  feedback:{position:'absolute', maxWidth:340, marginHorizontal:16, backgroundColor:'#232428', borderRadius:16, alignItems:'center', padding:12, gap:8},
  label:{color:'#FFFFFF', textAlign:'center', fontSize:14},
  action:{minHeight:48, minWidth:48, paddingHorizontal:8, justifyContent:'center', alignItems:'center'},
  footer:{flexDirection:'row', flexWrap:'wrap', justifyContent:'center', alignItems:'center', paddingHorizontal:12, gap:12},
  error:{color:'#FFB5AF', padding:8},
});
