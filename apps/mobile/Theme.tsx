import React from 'react';
import {Entrance} from './ui/Motion';
import {Image, StyleSheet, Text, View} from 'react-native';
import {AnimatedIcon, type AnimatedIconName} from './ui/animated-icon';

export const colors = {
  ambient: '#EDF0F3',
  window: '#F4F5F7',
  content: '#F2F4F6',
  card: '#F8F9FB',
  cardStrong: '#FFFFFF',
  inset: '#E8EBEF',
  ink: '#25282D',
  ink2: '#5B626C',
  ink3: '#656D77',
  ink4: '#6B737E',
  line: 'rgba(40, 50, 65, 0.10)',
  lineStrong: 'rgba(40, 50, 65, 0.16)',
  glassBorder: 'rgba(255, 255, 255, 0.78)',
  glass: 'rgba(251, 252, 253, 0.71)',
  glassStrong: 'rgba(249, 250, 252, 0.93)',
  accent: '#596B80',
  accentStrong: '#4C5A6B',
  accentSoft: '#E0E5EC',
  focus: '#596E87',
  success: '#618274',
  warning: '#987A52',
  warningBg: '#F4EDE4',
  warningInk: '#805A35',
  danger: '#8E423E',
  dangerBg: '#F5E9E7',
};

export const cardShadow = {
  shadowColor: '#2D3748',
  shadowOffset: {width: 0, height: 8},
  shadowOpacity: 0.07,
  shadowRadius: 18,
  elevation: 2,
};

export const glassShadow = {
  shadowColor: '#2D3748',
  shadowOffset: {width: 0, height: 14},
  shadowOpacity: 0.12,
  shadowRadius: 26,
  elevation: 5,
};

// 冷雾环境：左上柔白、右下低饱和蓝灰，使用平滑渐变背景替代旧版壁纸。
export function Ambient() {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Image source={require('./assets/fog.png')} resizeMode="cover" style={styles.ambientImage}/>
    </View>
  );
}

export function Notice({children, tone = 'info'}: {children: React.ReactNode; tone?: 'info' | 'warn'}) {
  return <Entrance variant="feedback" accessibilityLiveRegion="polite" style={[styles.notice, tone === 'warn' && styles.noticeWarn]}>{children}</Entrance>;
}

export function NoticeText({children, tone = 'info'}: {children: React.ReactNode; tone?: 'info' | 'warn'}) {
  return <Text style={[styles.noticeText, tone === 'warn' && styles.noticeTextWarn]}>{children}</Text>;
}

export function Tag({label, dot = false, tone = 'default'}: {label: string; dot?: boolean; tone?: 'default' | 'neutral' | 'warn'}) {
  return (
    <View style={[styles.tag, tone === 'neutral' && styles.tagNeutral, tone === 'warn' && styles.tagWarn]}>
      {dot && <View style={[styles.tagDot, tone === 'warn' && styles.tagDotWarn]}/>}
      <Text style={[styles.tagText, tone === 'warn' && styles.tagTextWarn]}>{label}</Text>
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
  ambientImage: {width: '100%', height: '100%'},
  notice: {padding: 14, borderRadius: 16, borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: 'rgba(246,248,250,0.82)'},
  noticeWarn: {backgroundColor: colors.warningBg, borderColor: 'rgba(255,255,255,0.72)'},
  noticeText: {color: '#3C4148', fontSize: 13.5, lineHeight: 20},
  noticeTextWarn: {color: colors.warningInk},
  tag: {flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: 'rgba(255,255,255,0.62)'},
  tagNeutral: {backgroundColor: 'rgba(255,255,255,0.4)'},
  tagWarn: {backgroundColor: 'rgba(246,237,225,0.82)', borderColor: 'rgba(255,255,255,0.72)'},
  tagDot: {width: 6, height: 6, borderRadius: 3, backgroundColor: colors.success},
  tagDotWarn: {backgroundColor: colors.warning},
  tagText: {color: colors.ink2, fontSize: 12, fontWeight: '500'},
  tagTextWarn: {color: colors.warningInk},
  iconBox: {alignItems: 'center', justifyContent: 'center'},
  mark: {width: 44, height: 44, borderRadius: 13, borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: 'rgba(255,255,255,0.78)', alignItems: 'center', justifyContent: 'center'},
  markGlyph: {fontSize: 20, color: colors.accent, fontWeight: '500'},
  tile: {width: 36, height: 36, borderRadius: 11, borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: 'rgba(255,255,255,0.66)', alignItems: 'center', justifyContent: 'center'},
  tileGlyph: {fontSize: 16, color: colors.accent, fontWeight: '500'},
});
