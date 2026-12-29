import React, {useEffect, useRef, useState} from 'react';
import {ActivityIndicator, StatusBar, StyleSheet, Text, View} from 'react-native';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import {AnimatedIcon} from './animated-icon';
import {Pressable} from './Controls';
import {DlnaButton, type CastApi} from './Dlna';
import {Gesture, GestureDetector} from 'react-native-gesture-handler';
import {scheduleOnRN} from 'react-native-worklets';
import Animated, {useAnimatedStyle, useSharedValue, withTiming} from 'react-native-reanimated';
import {Entrance, MotionModal, easeOut, useReducedMotion} from './Motion';
import type {MediaSource} from './VideoPreview';

type Photo = {name:string; takenAt?:number | null; uri:string; headers?:Record<string,string>; location?:string};
type PhotoNavigation = {previous?:()=>void; next?:()=>void; position:string};
type PhotoState = {status:'loading'} | {status:'error'; message:string} | {status:'ready'; photo:Photo};
type DownloadAction = () => Promise<unknown>;

export type CloudPhotoTarget = {name:string; mountId:string; path:string};
export function CloudPhotoPreview({target, api, onClose, download, onDownloaded, navigation, mediaSource}: {
  target:CloudPhotoTarget;
  api:CastApi;
  onClose:() => void;
  download?:DownloadAction;
  onDownloaded?:() => void;
  navigation?:PhotoNavigation;
  mediaSource?:MediaSource;
}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<PhotoState>({status:'loading'});
  const [decodeError, setDecodeError] = useState(false);
  const {name, mountId, path} = target;

  useEffect(() => {
    let current = true;
    const query = '?mountId=' + encodeURIComponent(mountId) + '&path=' + encodeURIComponent(path);
    const source = mediaSource?.(mountId, path);
    if (source) {
      setState({status:'ready', photo:{name, ...source}});
      void api<{takenAt?:number|null; latitude?:number|null; longitude?:number|null}>('/fs/meta' + query).then(exif => {
        if (!current) return;
        const location = exif.latitude != null && exif.longitude != null
          ? exif.latitude.toFixed(5) + ', ' + exif.longitude.toFixed(5) : undefined;
        setState({status:'ready', photo:{name, ...source, takenAt:exif.takenAt, location}});
      }).catch(() => undefined);
      return () => { current = false; };
    }
    const url = '/fs/preview' + query;
    api<{kind:string; content?:string; exif?:{takenAt?:number | null; latitude?:number | null; longitude?:number | null}}>(url).then(result => {
      if (!current) return;
      if (result.kind === 'image' && result.content) {
        const {exif} = result;
        const location = exif?.latitude != null && exif.longitude != null
          ? exif.latitude.toFixed(5) + ', ' + exif.longitude.toFixed(5) : undefined;
        setState({status:'ready', photo:{name, uri:result.content, takenAt:exif?.takenAt, location}});
      } else if (result.kind === 'large') {
        setState({status:'error', message:'图片较大，已省略预览，可下载后查看。'});
      } else {
        setState({status:'error', message:'这张图片无法预览。'});
      }
    }).catch(error => {
      if (current) setState({status:'error', message:error instanceof Error ? error.message : '无法加载图片，请重试。'});
    });
    return () => { current = false; };
  }, [api, attempt, mediaSource, mountId, name, path]);

  const retry = () => {
    setDecodeError(false);
    setState({status:'loading'});
    setAttempt(value => value + 1);
  };
  return <PhotoPreview key={attempt} name={name} navigation={navigation} state={decodeError ? {status:'error', message:'无法显示这张图片。'} : state}
    cast={<DlnaButton dark target={{...target, api}}/>}
    onClose={onClose} onRetry={retry} onImageError={() => setDecodeError(true)} download={download} onDownloaded={onDownloaded}/>;
}

export function LocalPhotoPreview({photo, onClose}: {photo:Photo; onClose:() => void}) {
  const [failed, setFailed] = useState(false);
  return <PhotoPreview name={photo.name} onClose={onClose}
    cast={<DlnaButton dark target={photo}/>}
    state={failed ? {status:'error', message:'无法读取本机图片，请检查相册权限。'} : {status:'ready', photo}}
    onRetry={() => setFailed(false)} onImageError={() => setFailed(true)}/>;
}

function PhotoPreview({name, state, onClose, onRetry, onImageError, download, onDownloaded, cast, navigation}: {
  name:string; state:PhotoState; onClose:() => void; onRetry:() => void; onImageError:() => void;
  download?:DownloadAction; onDownloaded?:() => void; cast?:React.ReactNode; navigation?:PhotoNavigation;
}) {
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  const [decoded, setDecoded] = useState(false);
  const downloadRequest = useRef(0);
  useEffect(() => () => { downloadRequest.current += 1; }, []);

  const close = () => {
    downloadRequest.current += 1;
    onClose();
  };
  const save = async () => {
    if (!download || downloading) return;
    const request = ++downloadRequest.current;
    setDownloading(true);
    setDownloadError('');
    try {
      await download();
      if (downloadRequest.current !== request) return;
      close();
      onDownloaded?.();
    } catch (error) {
      if (downloadRequest.current === request) {
        setDownloadError(error instanceof Error ? error.message : '下载失败，请重试。');
        setDownloading(false);
      }
    }
  };
  const photo = state.status === 'ready' ? state.photo : undefined;
  const date = photo?.takenAt && photo.takenAt > 0 ? new Date(photo.takenAt) : undefined;
  const showDate = date && Number.isFinite(date.getTime());
  const pad = (value:number) => String(value).padStart(2, '0');

  return <MotionModal presentationStyle="fullScreen" statusBarTranslucent navigationBarTranslucent onRequestClose={close}>
    <SafeAreaProvider style={styles.black}>
      <SafeAreaView style={styles.black} accessibilityViewIsModal>
        <StatusBar barStyle="light-content"/>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="关闭" onPress={close} style={styles.close}>
            <AnimatedIcon name="chevronLeft" color="#FFFFFF" size={28}/>
          </Pressable>
          <View style={styles.title}>
            <Text accessibilityRole="header" numberOfLines={2} style={styles.heading}>
              {showDate ? [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('/') : name}
            </Text>
            {showDate && <Text style={styles.time}>{pad(date.getHours()) + ':' + pad(date.getMinutes())}</Text>}
          </View>
          <View style={styles.headerSpacer}/>
        </View>
        <View style={styles.stage}>
          {photo && <ZoomablePhoto key={photo.uri} uri={photo.uri} headers={photo.headers} name={name} navigation={navigation}
            onLoad={() => setDecoded(true)} onError={() => {setDecoded(false); onImageError();}}/>}
          {(state.status === 'loading' || (photo && !decoded)) && <View style={[styles.feedback, styles.loading]} pointerEvents="none" accessibilityLiveRegion="polite">
            <ActivityIndicator color="#FFFFFF"/>
            <Text style={styles.caption}>正在读取预览…</Text>
          </View>}
          {state.status === 'error' && <Entrance variant="feedback" style={styles.feedback} accessibilityLiveRegion="polite">
            <Text style={styles.caption}>{state.message}</Text>
            <Pressable accessibilityRole="button" onPress={onRetry} style={styles.retry}>
              <Text style={styles.actionText}>重试预览</Text>
            </Pressable>
          </Entrance>}
        </View>
        <View style={styles.footer}>
          {navigation && <View style={styles.nav}>
            <Pressable accessibilityRole="button" accessibilityState={{disabled:!navigation.previous}} disabled={!navigation.previous} onPress={navigation.previous} style={[styles.retry, !navigation.previous && styles.dim]}><Text style={styles.actionText}>上一张</Text></Pressable>
            <Text style={styles.caption} accessibilityLiveRegion="polite">{navigation.position}</Text>
            <Pressable accessibilityRole="button" accessibilityState={{disabled:!navigation.next}} disabled={!navigation.next} onPress={navigation.next} style={[styles.retry, !navigation.next && styles.dim]}><Text style={styles.actionText}>下一张</Text></Pressable>
          </View>}
          {cast}
          {download && photo?.location && <Text style={styles.caption}>位置 {photo.location}</Text>}
          {downloadError !== '' && <Text accessibilityLiveRegion="polite" style={styles.error}>{downloadError}</Text>}
          {download && <Pressable accessibilityRole="button" accessibilityLabel="下载文件" disabled={downloading || state.status === 'loading'}
            style={({pressed}) => [styles.action, (pressed || downloading || state.status === 'loading') && styles.dim]} onPress={save}>
            {downloading ? <ActivityIndicator color="#FFFFFF"/> : <AnimatedIcon name="download" color="#FFFFFF" size={23}/>}
            <Text style={styles.actionText}>{downloading ? '正在下载…' : '下载文件'}</Text>
          </Pressable>}
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  </MotionModal>;
}

function ZoomablePhoto({uri, headers, name, navigation, onLoad, onError}: {uri: string; headers?:Record<string,string>; name: string; navigation?:PhotoNavigation; onLoad: () => void; onError: () => void}) {
  const reduce = useReducedMotion();
  const scale = useSharedValue(1);
  const start = useSharedValue(1);
  const canSwipe = useSharedValue(false);
  const next = navigation?.next;
  const previous = navigation?.previous;
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const width = useSharedValue(0);
  const height = useSharedValue(0);
  const imageWidth = useSharedValue(0);
  const imageHeight = useSharedValue(0);
  const pinchX = useSharedValue(0);
  const pinchY = useSharedValue(0);
  const clamp = (offset: number, viewport: number, image: number, fit: number, factor: number) => {
    'worklet';
    const limit = Math.max(0, (image * fit * factor - viewport) / 2);
    return Math.max(-limit, Math.min(limit, offset));
  };
  const move = (nextX: number, nextY: number, factor: number) => {
    'worklet';
    const w = width.get(), h = height.get(), iw = imageWidth.get(), ih = imageHeight.get();
    const fit = iw > 0 && ih > 0 ? Math.min(1, w / iw, h / ih) : 0;
    x.set(clamp(nextX, w, iw, fit, factor));
    y.set(clamp(nextY, h, ih, fit, factor));
  };
  const zoom = Gesture.Simultaneous(
    Gesture.Pinch().onStart(event => {
      start.set(scale.get());
      pinchX.set((event.focalX - width.get() / 2 - x.get()) / start.get());
      pinchY.set((event.focalY - height.get() / 2 - y.get()) / start.get());
    }).onUpdate(event => {
      const factor = Math.min(3, Math.max(1, start.get() * event.scale));
      scale.set(factor);
      move(event.focalX - width.get() / 2 - pinchX.get() * factor,
        event.focalY - height.get() / 2 - pinchY.get() * factor, factor);
    }),
    Gesture.Pan().maxPointers(1).onChange(event => {
      if (event.numberOfPointers === 1 && scale.get() > 1) {
        move(x.get() + event.changeX, y.get() + event.changeY, scale.get());
      } else if (Math.abs(event.translationY) > 32) {
        canSwipe.set(false);
      }
    }).onStart(() => { canSwipe.set(scale.get() === 1); }).onEnd((event, success) => {
      if (!success || !canSwipe.get() || scale.get() !== 1 || Math.abs(event.translationX) < 60) return;
      if (Math.abs(event.translationX) < Math.abs(event.translationY) * 1.5) return;
      const switchPhoto = event.translationX < 0 ? next : previous;
      if (switchPhoto) scheduleOnRN(switchPhoto);
    }),
    Gesture.Tap().numberOfTaps(2).onEnd((_event, success) => {
      if (!success) return;
      const target = scale.get() > 1 ? 1 : 2;
      const timing = {duration: 180, easing: easeOut};
      scale.set(reduce ? target : withTiming(target, timing));
      x.set(reduce ? 0 : withTiming(0, timing));
      y.set(reduce ? 0 : withTiming(0, timing));
    }),
  );
  const motionStyle = useAnimatedStyle(() => ({transform: [{translateX: x.get()}, {translateY: y.get()}, {scale: scale.get()}]}));
  return <GestureDetector gesture={zoom}>
    <Animated.View style={[styles.image, styles.imageViewport]} onLayout={({nativeEvent: {layout}}) => {
      width.set(layout.width);
      height.set(layout.height);
      x.set(0);
      y.set(0);
    }} accessibilityActions={[{name: 'activate', label: '切换图片缩放'}]}
      onAccessibilityAction={event => {
        if (event.nativeEvent.actionName !== 'activate') return;
        scale.set(scale.get() > 1 ? 1 : 2);
        x.set(0);
        y.set(0);
      }} accessible accessibilityRole="image" accessibilityLabel={name}>
      <Animated.Image resizeMode="center" style={[styles.image, motionStyle]} source={{uri, headers}} accessible={false}
        onLoad={event => {
          imageWidth.set(event.nativeEvent.source.width);
          imageHeight.set(event.nativeEvent.source.height);
          onLoad();
        }} onError={onError}/>
    </Animated.View>
  </GestureDetector>;
}

const styles = StyleSheet.create({
  black:{flex:1, backgroundColor:'#000000'},
  header:{minHeight:72, paddingHorizontal:12, flexDirection:'row', alignItems:'center', gap:8},
  close:{width:48, height:48, alignItems:'center', justifyContent:'center'},
  headerSpacer:{width:48},
  title:{flex:1, alignItems:'center'},
  heading:{color:'#FFFFFF', fontSize:20, fontWeight:'600', textAlign:'center', fontVariant:['tabular-nums']},
  time:{color:'#DDDFE3', fontSize:14, fontVariant:['tabular-nums']},
  stage:{flex:1, alignItems:'center', justifyContent:'center'},
  image:{width:'100%', height:'100%'},
  imageViewport:{overflow:'hidden'},
  feedback:{maxWidth:340, paddingHorizontal:24, alignItems:'center', gap:12},
  loading:{position:'absolute'},
  caption:{color:'#DDDFE3', fontSize:14, textAlign:'center'},
  retry:{minHeight:44, paddingHorizontal:18, justifyContent:'center', borderRadius:22, backgroundColor:'#232428'},
  footer:{minHeight:72, paddingHorizontal:16, paddingVertical:8, alignItems:'center', justifyContent:'center'},
  nav:{flexDirection:'row', alignItems:'center', justifyContent:'center', gap:12},
  action:{minHeight:52, minWidth:96, paddingHorizontal:12, alignItems:'center', justifyContent:'center', gap:4},
  actionText:{color:'#FFFFFF', fontSize:13},
  error:{color:'#FFB5AF', fontSize:13, textAlign:'center'},
  dim:{opacity:0.55},
});
