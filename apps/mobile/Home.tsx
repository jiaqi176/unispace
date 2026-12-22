import React, {useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, Text, View} from 'react-native';
import {useQuery} from '@tanstack/react-query';
import Animated, {useAnimatedStyle, useSharedValue, withTiming} from 'react-native-reanimated';
import {Pressable} from './ui/Controls';
import {Fade, easeOut, SelectionIndicator, useReducedMotion} from './ui/Motion';
import type {useBackup} from './Backup';
import {CategoryIcon, Chevron, Tag, TabIcon, Tile, cardShadow, colors, kindIcon} from './Theme';

export type CategoryKind = 'image' | 'video' | 'doc' | 'audio' | 'archive' | 'other';
export type RecentFile = {
  id: string;
  name: string;
  kind: string;
  size: number;
  mtime: number;
  relativePath?: string;
  mountId?: string;
  viewedAt?: number;
};
export type HomeFileTarget = {mountId: string; path: string; name: string; kind: string; size: number; mtime: number};

export const categories: Array<{kind: CategoryKind; label: string}> = [
  {kind: 'image', label: '相册'},
  {kind: 'video', label: '视频'},
  {kind: 'doc', label: '文档'},
  {kind: 'audio', label: '音频'},
  {kind: 'archive', label: '压缩包'},
  {kind: 'other', label: '其他'},
];

const kindLabels: Record<string, string> = {image: '相册', video: '视频', doc: '文档', audio: '音频', archive: '压缩包', other: '文件', dir: '文件夹'};
export const categoryLabel = (kind: CategoryKind) => categories.find(item => item.kind === kind)?.label ?? '文件';

const sizeLabel = (bytes: number) => bytes < 1024 ? `${bytes} B` : bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
const timeLabel = (stamp: number) => {
  if (!stamp) return '';
  const date = new Date(stamp);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
};

function metaFor(item: RecentFile, mode: 'viewed' | 'saved') {
  const path = item.relativePath ?? '';
  const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  const segments = parent ? parent.split('/') : [];
  const location = segments.length > 2 ? `…/${segments.slice(-2).join('/')}` : parent;
  const parts = [location || kindLabels[item.kind] || '文件'];
  if (item.kind !== 'dir' && item.size > 0) parts.push(sizeLabel(item.size));
  const stamp = mode === 'viewed' ? item.viewedAt ?? item.mtime : item.mtime;
  if (stamp) parts.push(timeLabel(stamp));
  return parts.join(' · ');
}

function EmptyArt() {
  return <View style={styles.emptyArt}>
    <View style={[styles.emptyPage, styles.emptyPageBack]}/>
    <View style={styles.emptyPage}>
      <View style={styles.emptyLine}/>
      <View style={[styles.emptyLine, styles.emptyLineShort]}/>
    </View>
  </View>;
}

export default function Home({api, connectionId, hostName, online, backup, reconnect, openFiles, openCategory, openFile, openBackup, updateBanner}: {
  connectionId: string;
  api: <T,>(path: string, body?: object) => Promise<T>;
  hostName: string;
  online: boolean;
  backup: ReturnType<typeof useBackup>;
  reconnect: () => void;
  openFiles: () => void;
  openCategory: (kind: CategoryKind) => void;
  openFile: (file: HomeFileTarget) => void;
  openBackup: () => void;
  updateBanner?: React.ReactNode;
}) {
  const [mode, setMode] = useState<'viewed' | 'saved'>('viewed');
  const [refreshing, setRefreshing] = useState(false);
  const recentQuery = useQuery({
    queryKey: ['home-recent', connectionId],
    enabled: online,
    gcTime: 0,
    queryFn: async () => {
      const [views, recent, info] = await Promise.all([
        api<{items?: RecentFile[]}>('/fs/recent-views?limit=6'),
        api<{items?: RecentFile[]}>('/fs/recent?mountId=personal&limit=6'),
        api<{disks?: Array<{free?: number; total?: number}>}>('/system/info').catch((): {disks?: Array<{free?: number; total?: number}>} => ({disks: []})),
      ]);
      const disk = Array.isArray(info?.disks) ? info.disks.find(item => (item?.total ?? 0) > 0) : undefined;
      return {
        viewed: Array.isArray(views?.items) ? views.items : [],
        saved: Array.isArray(recent?.items) ? recent.items : [],
        diskLow: disk && disk.total && disk.free !== undefined && disk.free / disk.total < 0.1 ? {free: disk.free, total: disk.total} : null,
      };
    },
  });
  const {viewed = [], saved = [], diskLow = null} = online && !recentQuery.isError ? recentQuery.data ?? {} : {};
  const errorMessage = recentQuery.error?.message ?? '';
  const error = online && recentQuery.isError
    ? /[\u4e00-\u9fa5]/.test(errorMessage) ? errorMessage : '暂时无法读取最近记录，请检查连接后重试。'
    : '';
  const load = () => { if (online) return recentQuery.refetch(); };
  const refresh = () => {
    backup.refresh().catch(() => undefined);
    if (online) {
      setRefreshing(true);
      recentQuery.refetch().finally(() => setRefreshing(false));
    }
  };

  const own = backup.own;
  const totals = own.reduce((sum, item) => ({done: sum.done + item.done, pending: sum.pending + item.pending, failed: sum.failed + item.failed}), {done: 0, pending: 0, failed: 0});
  const total = totals.done + totals.pending + totals.failed;
  const percent = total ? Math.round(totals.done / total * 100) : 0;
  let tagLabel = '未设置';
  let tagTone: 'default' | 'neutral' | 'warn' = 'neutral';
  let tagDot = false;
  let summary = '';
  if (!online) {
    tagLabel = '离线'; tagTone = 'warn'; tagDot = true;
    summary = '电脑离线，重新连接后可继续备份';
  } else if (backup.active) {
    tagLabel = backup.local.status === 'scanning' ? '检查中' : '备份中'; tagTone = 'default'; tagDot = true;
    const phase = backup.local.status === 'scanning' ? '正在检查相册' : backup.local.message || '正在备份';
    summary = total > 0 ? `${phase} · 已备份 ${totals.done}/${total}` : phase;
  } else if (backup.local.status === 'error') {
    tagLabel = '需处理'; tagTone = 'warn'; tagDot = true;
    summary = backup.local.message || '上次备份中断，点击查看';
  } else if (own.length === 0) {
    summary = '尚未设置相册备份，点击开始配置';
  } else if (own.some(item => item.config.enabled)) {
    tagLabel = '已开启'; tagTone = 'default'; tagDot = true;
    summary = `已备份 ${totals.done} 项 · 待备份 ${totals.pending} 项${totals.failed ? ` · 待重试 ${totals.failed}` : ''}`;
  } else {
    tagLabel = '已暂停'; tagTone = 'neutral';
    summary = '备份任务已关闭自动备份，点击管理';
  }

  const current = mode === 'viewed' ? viewed : saved;
  const emptyTitle = mode === 'viewed' ? '暂无最近查看' : '暂无最近保存';
  const emptyCopy = mode === 'viewed' ? '在文件里打开图片或文档后，会显示在这里。' : '上传或备份到个人空间的文件，会显示在这里。';
  const emptyAction = mode === 'viewed' || own.length > 0 ? '浏览文件' : '去设置备份';
  const emptyPress = mode === 'viewed' || own.length > 0 ? openFiles : openBackup;

  // 备份进度：从 0 平滑增长到当前百分比，与传输中心一致的动效。
  const progressValue = useSharedValue(0);
  const reduce = useReducedMotion();
  useEffect(() => {
    progressValue.set(reduce ? percent : withTiming(percent, {duration: 400, easing: easeOut}));
  }, [percent, progressValue, reduce]);
  const progressFill = useAnimatedStyle(() => ({transformOrigin: 'left center', transform: [{scaleX: progressValue.get() / 100}]}));

  return <ScrollView contentContainerStyle={styles.screen} refreshControl={
    <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} colors={[colors.accent]} progressBackgroundColor={colors.cardStrong}/>
  }>
    <Fade style={styles.head}>
      <Text accessibilityRole="header" style={styles.title}>家庭云盘</Text>
    </Fade>
    <Fade delay={30}>
      <View style={styles.hostCard}>
        <Tag label={online ? '已连接' : '离线'} dot tone={online ? 'default' : 'warn'}/>
        <Text style={styles.hostTitle}>{hostName}</Text>
        {!online && <View style={styles.offlineRow}>
          <View style={styles.offlineCopy}>
            <Text style={styles.cardTitle}>电脑暂时离线</Text>
            <Text style={styles.copy}>重新连接后即可查看最近记录和文件分类。</Text>
          </View>
          <Pressable accessibilityRole="button" onPress={reconnect} style={({pressed}) => [styles.smallButton, pressed && styles.pressed]}>
            <Text style={styles.smallButtonText}>重新连接</Text>
          </Pressable>
        </View>}
      </View>
    </Fade>
    {online && diskLow && <Fade delay={60}><View style={styles.diskWarnCard} accessibilityRole="alert">
      <View style={styles.offlineCopy}>
        <Text style={styles.cardTitle}>电脑存储空间不足</Text>
        <Text style={styles.copy}>{`可用空间不足 10%，仅剩 ${sizeLabel(diskLow.free)}。请清理电脑磁盘或联系管理员调整数据目录。`}</Text>
      </View>
    </View></Fade>}
    {updateBanner}

    <Fade delay={60}>
      <View style={styles.section}>
        <View style={styles.sectionHead}>
          <Text style={styles.sectionTitle}>文件分类</Text>
          <Pressable accessibilityRole="button" onPress={openFiles} style={styles.link}>
            <Text style={styles.linkText}>全部文件</Text><Chevron size={16}/>
          </Pressable>
        </View>
        <View style={styles.categoryCard}>
          {categories.map((item, index) =>
            <Pressable key={item.kind} accessibilityRole="button" accessibilityLabel={item.label} disabled={!online && item.kind !== 'image'}
              onPress={() => openCategory(item.kind)} style={({pressed}) => [styles.category, (pressed || (!online && item.kind !== 'image')) && styles.dim]}>
              <Fade delay={80 + index * 30} duration={200}>
                <View style={styles.categoryIcon}><CategoryIcon kind={item.kind} size={22}/></View>
              </Fade>
              <Text style={styles.categoryLabel}>{item.label}</Text>
            </Pressable>)}
        </View>
      </View>
    </Fade>

    <Fade delay={90}>
      <Pressable accessibilityRole="button" accessibilityLabel="相册备份" onPress={openBackup} style={({pressed}) => [styles.backupCard, pressed && styles.pressed]}>
        <View style={styles.backupTop}>
          <View style={styles.backupIcon}><TabIcon name="backup" color={colors.accent} size={20}/></View>
          <View style={styles.backupCopy}>
            <View style={styles.backupTitleRow}>
              <Text style={styles.cardTitle}>相册备份</Text>
              <Tag label={tagLabel} dot={tagDot} tone={tagTone}/>
            </View>
            <Text numberOfLines={2} style={styles.copy}>{summary}</Text>
          </View>
          <Chevron/>
        </View>
        {own.length > 0 && total > 0 && <View style={styles.progressRow}>
          <View style={styles.track} accessibilityRole="progressbar" accessibilityLabel="相册备份进度" accessibilityValue={{min: 0, max: 100, now: percent}}>
            <Animated.View style={[styles.fill, progressFill]}/>
          </View>
          <Text style={styles.percent}>{percent}%</Text>
        </View>}
      </Pressable>
    </Fade>

    <Fade delay={120}>
      <View style={styles.recentCard}>
        <View style={styles.recentHead}>
          <View style={styles.tabs} accessibilityRole="tablist">
            {(['viewed', 'saved'] as const).map(key => {
              const active = mode === key;
              return <Pressable key={key} accessibilityRole="tab" accessibilityState={{selected: active}} onPress={() => setMode(key)} style={styles.recentTab}>
                <Text style={[styles.recentTabText, active && styles.recentTabActive]}>{key === 'viewed' ? '最近查看' : '最近保存'}</Text>
                <SelectionIndicator selected={active} style={styles.recentUnderline}/>
              </Pressable>;
            })}
          </View>
          <Pressable accessibilityRole="button" onPress={openFiles} style={styles.link}>
            <Text style={styles.linkText}>全部</Text><Chevron size={16}/>
          </Pressable>
        </View>

        {!online ? <View style={styles.stateBox}>
          <EmptyArt/>
          <Text style={styles.emptyTitle}>电脑离线</Text>
          <Text style={styles.emptyCopy}>重新连接后可查看{mode === 'viewed' ? '最近查看' : '最近保存'}。</Text>
        </View> : recentQuery.isPending ? <View style={styles.stateBox}>
          <Text style={styles.copy}>正在读取…</Text>
        </View> : error ? <View style={styles.stateBox}>
          <Text style={styles.emptyTitle}>暂时无法读取</Text>
          <Text style={styles.emptyCopy}>{error}</Text>
          <Pressable accessibilityRole="button" onPress={() => load()} style={({pressed}) => [styles.smallButton, pressed && styles.pressed]}>
            <Text style={styles.smallButtonText}>重试</Text>
          </Pressable>
        </View> : current.length === 0 ? <View style={styles.stateBox}>
          <EmptyArt/>
          <Text style={styles.emptyTitle}>{emptyTitle}</Text>
          <Text style={styles.emptyCopy}>{emptyCopy}</Text>
          <Pressable accessibilityRole="button" onPress={emptyPress} style={({pressed}) => [styles.smallButton, pressed && styles.pressed]}>
            <Text style={styles.smallButtonText}>{emptyAction}</Text>
          </Pressable>
        </View> : <View style={styles.recentList}>
          {current.map((item, index) => {
            const mountId = item.mountId ?? 'personal';
            const path = item.relativePath ?? item.name;
            return <Fade key={`${mountId}:${path}`} delay={Math.min(index, 6) * 30} duration={180}>
              <Pressable accessibilityRole="button"
                onPress={() => openFile({mountId, path, name: item.name, kind: item.kind, size: item.size, mtime: item.mtime})}
                style={({pressed}) => [styles.recentRow, index > 0 && styles.recentDivider, pressed && styles.pressed]}>
                <Tile icon={kindIcon(item.kind)}/>
                <View style={styles.recentCopy}>
                  <Text numberOfLines={1} style={styles.recentName}>{item.name}</Text>
                  <Text numberOfLines={1} style={styles.recentMeta}>{metaFor(item, mode)}</Text>
                </View>
                <Chevron size={18}/>
              </Pressable>
            </Fade>;
          })}
        </View>}
      </View>
    </Fade>
  </ScrollView>;
}

const styles = StyleSheet.create({
  screen: {width: '100%', maxWidth: 760, alignSelf: 'center', paddingHorizontal: 16, paddingTop: 18, paddingBottom: 28, gap: 14},
  head: {paddingTop: 4, paddingHorizontal: 2},
  title: {fontSize: 28, fontWeight: '600', color: colors.ink, letterSpacing: -0.6},
  hostCard: {gap: 8, padding: 16, borderRadius: 22, borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: colors.card, ...cardShadow},
  hostTitle: {fontSize: 22, fontWeight: '600', color: colors.ink, letterSpacing: -0.4},
  offlineRow: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10},
  copy: {color: colors.ink2, fontSize: 13.5, lineHeight: 20},
  cardTitle: {fontSize: 15.5, fontWeight: '600', color: colors.ink},
  pressed: {opacity: 0.72},
  dim: {opacity: 0.5},
  diskWarnCard: {flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: colors.warningBg},
  offlineCopy: {flex: 1, minWidth: 140, gap: 3},
  smallButton: {minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.glassStrong},
  smallButtonText: {color: colors.accent, fontSize: 13.5, fontWeight: '600'},
  section: {gap: 8},
  sectionHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 2},
  sectionTitle: {color: colors.ink, fontSize: 16, fontWeight: '600', letterSpacing: -0.2},
  link: {flexDirection: 'row', alignItems: 'center', gap: 1, minHeight: 32, paddingLeft: 8},
  linkText: {color: colors.ink3, fontSize: 12.5, fontWeight: '500'},
  categoryCard: {flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 12, paddingHorizontal: 8, paddingVertical: 14, borderRadius: 20, borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: colors.card, ...cardShadow},
  category: {flexBasis: '16%', flexGrow: 1, alignItems: 'center', gap: 7, paddingVertical: 2},
  categoryIcon: {width: 46, height: 46, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accentSoft},
  categoryLabel: {color: colors.ink, fontSize: 12.5, fontWeight: '500'},
  backupCard: {gap: 12, padding: 16, borderRadius: 20, borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: colors.card, ...cardShadow},
  backupTop: {flexDirection: 'row', alignItems: 'center', gap: 12},
  backupIcon: {width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: 'rgba(255,255,255,0.72)'},
  backupCopy: {flex: 1, minWidth: 0, gap: 4},
  backupTitleRow: {flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8},
  progressRow: {flexDirection: 'row', alignItems: 'center', gap: 10},
  track: {flex: 1, height: 5, borderRadius: 99, backgroundColor: '#DFE0E4', overflow: 'hidden'},
  fill: {height: 5, borderRadius: 99, backgroundColor: '#8D9CB0'},
  percent: {minWidth: 36, textAlign: 'right', fontSize: 12, color: colors.ink3, fontVariant: ['tabular-nums']},
  recentCard: {paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10, borderRadius: 20, borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: colors.card, ...cardShadow},
  recentHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8},
  tabs: {flexDirection: 'row', alignItems: 'center', gap: 18},
  recentTab: {alignItems: 'center', gap: 5, paddingTop: 2, minHeight: 34},
  recentTabText: {fontSize: 16.5, fontWeight: '500', color: colors.ink3},
  recentTabActive: {color: colors.ink, fontWeight: '600'},
  recentUnderline: {width: 18, height: 2.5, borderRadius: 2, backgroundColor: colors.accent},
  recentList: {marginTop: 6},
  recentRow: {flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: 62, paddingVertical: 9},
  recentDivider: {borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line},
  recentCopy: {flex: 1, minWidth: 0, gap: 3},
  recentName: {color: colors.ink, fontSize: 14.5, fontWeight: '500'},
  recentMeta: {color: colors.ink3, fontSize: 12, fontVariant: ['tabular-nums']},
  stateBox: {alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 26, paddingHorizontal: 12},
  emptyTitle: {color: colors.ink, fontSize: 14.5, fontWeight: '600'},
  emptyCopy: {color: colors.ink3, fontSize: 12.5, lineHeight: 19, textAlign: 'center'},
  emptyArt: {width: 68, height: 58, alignItems: 'center', justifyContent: 'center', marginBottom: 2},
  emptyPage: {width: 38, height: 46, borderRadius: 10, borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: colors.cardStrong, alignItems: 'center', justifyContent: 'center', gap: 6, shadowColor: '#2D3748', shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: {width: 0, height: 3}, elevation: 1},
  emptyPageBack: {position: 'absolute', left: 11, top: 6, opacity: 0.55, transform: [{rotate: '-8deg'}]},
  emptyLine: {width: 20, height: 2.5, borderRadius: 2, backgroundColor: 'rgba(130,134,142,0.42)'},
  emptyLineShort: {width: 13},
});
