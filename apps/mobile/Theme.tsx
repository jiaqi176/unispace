import React from 'react';
import {Image, StyleSheet, Text, View} from 'react-native';

export const colors = {
  ambient: '#ECEEF1',
  window: '#F0F1F3',
  content: '#F2F2F4',
  card: '#F8F8FA',
  cardStrong: '#FFFFFF',
  inset: '#ECEDEF',
  ink: '#25272B',
  ink2: '#60646B',
  ink3: '#82868E',
  ink4: '#9599A1',
  line: 'rgba(30, 35, 45, 0.08)',
  lineStrong: 'rgba(30, 35, 45, 0.14)',
  glassBorder: 'rgba(255, 255, 255, 0.86)',
  accent: '#62748A',
  accentStrong: '#52647A',
  accentSoft: '#E1E6EC',
  focus: '#71859B',
  success: '#5D7F72',
  warning: '#987A52',
  warningBg: 'rgba(246, 237, 225, 0.92)',
  warningInk: '#886841',
  danger: '#A45F59',
  dangerBg: 'rgba(245, 233, 231, 0.9)',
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
  return <View accessibilityLiveRegion="polite" style={[styles.notice, tone === 'warn' && styles.noticeWarn]}>{children}</View>;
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

export function Chevron({color = colors.ink4, size = 20}: {color?: string; size?: number}) {
  return <Text style={{color, fontSize: size, lineHeight: size, fontWeight: '400'}}>›</Text>;
}

export function TabIcon({name, color, size = 20}: {name: 'home' | 'files' | 'backup' | 'transfers' | 'mine'; color: string; size?: number}) {
  if (name === 'home') {
    return (
      <View style={[styles.iconBox, {width: size, height: size}]}>
        <View style={{width: size * 0.46, height: size * 0.46, borderLeftWidth: 1.5, borderTopWidth: 1.5, borderColor: color, transform: [{rotate: '45deg'}], marginTop: size * 0.14}}/>
        <View style={{width: size * 0.64, height: size * 0.42, borderWidth: 1.5, borderTopWidth: 0, borderColor: color, marginTop: -size * 0.31, alignItems: 'center', justifyContent: 'flex-end', borderBottomLeftRadius: 2, borderBottomRightRadius: 2}}>
          <View style={{width: size * 0.16, height: size * 0.22, backgroundColor: color, borderTopLeftRadius: 1.5, borderTopRightRadius: 1.5}}/>
        </View>
      </View>
    );
  }
  if (name === 'transfers') {
    return <View style={[styles.iconBox, {width: size, height: size}]}><Text style={{color, fontSize: size - 2, lineHeight: size, fontWeight: '500'}}>⇅</Text></View>;
  }
  if (name === 'backup') {
    return (
      <View style={[styles.iconBox, {width: size, height: size}]}>
        <View style={{width: size, height: size, borderWidth: 1.5, borderColor: color, borderRadius: 4, alignItems: 'center', justifyContent: 'center'}}>
          <View style={{width: size * 0.34, height: size * 0.34, borderWidth: 1.5, borderColor: color, borderRadius: size * 0.17}}/>
        </View>
      </View>
    );
  }
  if (name === 'mine') {
    return (
      <View style={[styles.iconBox, {width: size, height: size}]}>
        <View style={{width: size * 0.36, height: size * 0.36, borderWidth: 1.5, borderColor: color, borderRadius: size * 0.18, marginBottom: 2}}/>
        <View style={{width: size * 0.72, height: size * 0.34, borderWidth: 1.5, borderColor: color, borderBottomWidth: 0, borderTopLeftRadius: size * 0.36, borderTopRightRadius: size * 0.36}}/>
      </View>
    );
  }
  return (
    <View style={[styles.iconBox, {width: size, height: size}]}>
      <View style={{width: size, height: size * 0.8, borderWidth: 1.5, borderColor: color, borderRadius: 3.5, alignItems: 'center', justifyContent: 'center'}}>
        <View style={{width: size * 0.42, height: 1.5, borderRadius: 1, backgroundColor: color}}/>
      </View>
    </View>
  );
}

export function Mark({glyph}: {glyph: string}) {
  return <View style={styles.mark}><Text style={styles.markGlyph}>{glyph}</Text></View>;
}

export function Tile({glyph}: {glyph: string}) {
  return <View style={styles.tile}><Text style={styles.tileGlyph}>{glyph}</Text></View>;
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
