import React from 'react';
import {Entrance} from './ui/Motion';
import {StyleSheet, Text, View} from 'react-native';
import {AnimatedIcon, type AnimatedIconName} from './ui/animated-icon';

// 设计令牌 · 柔和亲和（玻璃 v3）
// 蓝色 #3B72E6 为唯一强调锚点（CTA + 状态 + 图标），石板灰只做结构。
export const colors = {
  ambient: '#F5F7FA',
  window: '#EEF2F7',
  content: '#F5F7FA',
  card: '#FFFFFF',
  cardStrong: '#FFFFFF',
  inset: '#EEF2F7',
  ink: '#1F2937',
  ink2: '#334155',
  ink3: '#64748B',
  ink4: '#64748B',
  decoration: '#94A3B8',
  line: '#E5E7EB',
  lineStrong: '#CBD5E1',
  glassBorder: '#E5E7EB',
  glass: 'rgba(255, 255, 255, 0.60)',
  glassStrong: 'rgba(255, 255, 255, 0.82)',
  accent: '#3B72E6',
  accentStrong: '#2F65D6',
  accentSoft: 'rgba(59, 114, 230, 0.12)',
  accentLine: 'rgba(59, 114, 230, 0.30)',
  accentTrack: '#DBEAFE',
  cta: '#3B72E6',
  data: '#3B72E6',
  focus: '#3B72E6',
  success: '#22A06B',
  successDeep: '#1F7A5C',
  successSoft: '#E7F6EF',
  warning: '#987A52',
  warningBg: '#F4EDE4',
  warningInk: '#805A35',
  danger: '#E05A4E',
  dangerBg: '#FBEAE8',
};

export const radii = {control: 12, panel: 18, dialog: 20, pill: 9999};

export const typeScale = StyleSheet.create({
  title: {fontSize: 28, lineHeight: 32, fontWeight: '700', letterSpacing: -0.7, color: colors.ink},
});

export const cardShadow = {
  shadowColor: '#7887A0',
  shadowOffset: {width: 0, height: 10},
  shadowOpacity: 0.09,
  shadowRadius: 22,
  elevation: 1,
};

export const glassShadow = {
  shadowColor: '#6E7D9B',
  shadowOffset: {width: 0, height: 14},
  shadowOpacity: 0.11,
  shadowRadius: 40,
  elevation: 4,
};

export function Notice({children, tone = 'info'}: {children: React.ReactNode; tone?: 'info' | 'warn'}) {
  return <Entrance variant="feedback" accessibilityLiveRegion="polite" style={[styles.notice, tone === 'warn' && styles.noticeWarn]}>{children}</Entrance>;
}

export function NoticeText({children, tone = 'info'}: {children: React.ReactNode; tone?: 'info' | 'warn'}) {
  return <Text style={[styles.noticeText, tone === 'warn' && styles.noticeTextWarn]}>{children}</Text>;
}

export function Tag({label, dot = false, tone = 'neutral'}: {label: string; dot?: boolean; tone?: 'neutral' | 'info' | 'success' | 'warn'}) {
  const toneStyles = tone === 'warn' ? styles.tagWarn : tone === 'info' ? styles.tagInfo : tone === 'success' ? styles.tagSuccess : styles.tagNeutral;
  const dotStyle = tone === 'warn' ? styles.tagDotWarn : tone === 'info' ? styles.tagDotInfo : tone === 'success' ? styles.tagDotSuccess : styles.tagDotNeutral;
  const textStyle = tone === 'warn' ? styles.tagTextWarn : tone === 'info' ? styles.tagTextInfo : tone === 'success' ? styles.tagTextSuccess : styles.tagTextNeutral;
  return (
    <View style={[styles.tag, toneStyles]}>
      {dot && <View style={[styles.tagDot, dotStyle]}/>}
      <Text style={[styles.tagText, textStyle]}>{label}</Text>
    </View>
  );
}

// 箭头：作为「进入下一层」的指引，跟随所在行的按下反馈播放。
export function Chevron({color = colors.ink4, size = 20}: {color?: string; size?: number}) {
  return <AnimatedIcon name="chevronRight" color={color} size={size}/>;
}

// 文件类型 → 动态图标名。列表行与卡片按类型显示，按下时播放一次。
export const kindIcon = (kind: string): AnimatedIconName => {
  if (kind === 'dir') return 'folder';
  if (kind === 'image') return 'image';
  if (kind === 'video') return 'video';
  if (kind === 'doc') return 'fileText';
  if (kind === 'audio') return 'music';
  if (kind === 'archive') return 'archive';
  return 'file';
};

const tabIcons: Record<'home' | 'files' | 'backup' | 'transfers' | 'mine', AnimatedIconName> = {
  home: 'home', files: 'folder', backup: 'image', transfers: 'download', mine: 'monitor',
};

// 底部标签图标：切换标签时由外层 Pressable 触发按下播放。
export function TabIcon({name, color, size = 20}: {name: 'home' | 'files' | 'backup' | 'transfers' | 'mine'; color: string; size?: number}) {
  return <AnimatedIcon name={tabIcons[name]} color={color} size={size}/>;
}

export function CategoryIcon({kind, size = 22, color = colors.accentStrong}: {kind: string; size?: number; color?: string}) {
  return <AnimatedIcon name={kindIcon(kind)} color={color} size={size}/>;
}

// 容器图标：Mark/Tile 是带边框的方形底座，内部图标随按下播放。
export function Mark({icon}: {icon?: AnimatedIconName}) {
  return <View style={styles.mark}>{icon ? <AnimatedIcon name={icon} color={colors.accent} size={22}/> : null}</View>;
}

export function Tile({icon}: {icon?: AnimatedIconName}) {
  return <View style={styles.tile}>{icon ? <AnimatedIcon name={icon} color={colors.accent} size={18}/> : null}</View>;
}

const styles = StyleSheet.create({
  notice: {padding: 14, borderRadius: radii.panel, backgroundColor: colors.inset},
  noticeWarn: {backgroundColor: colors.warningBg, borderColor: 'rgba(255,255,255,0.72)'},
  noticeText: {color: '#3C4148', fontSize: 13.5, lineHeight: 20},
  noticeTextWarn: {color: colors.warningInk},
  tag: {flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, borderWidth: 1},
  tagNeutral: {backgroundColor: colors.glass, borderColor: colors.glassBorder},
  tagInfo: {backgroundColor: colors.accentSoft, borderColor: colors.accentLine},
  tagSuccess: {backgroundColor: colors.successSoft, borderColor: '#C9EBDC'},
  tagWarn: {backgroundColor: colors.warningBg, borderColor: 'rgba(255,255,255,0.72)'},
  tagDot: {width: 6, height: 6, borderRadius: 3},
  tagDotNeutral: {backgroundColor: colors.ink3},
  tagDotInfo: {backgroundColor: colors.accent},
  tagDotSuccess: {backgroundColor: colors.success},
  tagDotWarn: {backgroundColor: colors.warning},
  tagText: {fontSize: 12, fontWeight: '600'},
  tagTextNeutral: {color: colors.ink3},
  tagTextInfo: {color: colors.accent},
  tagTextSuccess: {color: colors.successDeep},
  tagTextWarn: {color: colors.warningInk},
  iconBox: {alignItems: 'center', justifyContent: 'center'},
  mark: {width: 44, height: 44, borderRadius: 14, borderWidth: 1, borderColor: colors.accentLine, backgroundColor: colors.accentSoft, alignItems: 'center', justifyContent: 'center'},
  markGlyph: {fontSize: 20, color: colors.accent, fontWeight: '500'},
  tile: {width: 36, height: 36, borderRadius: 11, borderWidth: 1, borderColor: colors.accentLine, backgroundColor: colors.accentSoft, alignItems: 'center', justifyContent: 'center'},
  tileGlyph: {fontSize: 16, color: colors.accent, fontWeight: '500'},
});
