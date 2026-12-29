import React, {useCallback, useEffect, useRef, useState} from 'react';
import {AppState, DeviceEventEmitter, NativeModules, StyleSheet, Text, View} from 'react-native';
import {Pressable} from './ui/Controls';
import {useDialog} from './ui/Dialog';
import {Fade} from './ui/Motion';
import {cardShadow, colors} from './Theme';
import {AnimatedIcon} from './ui/animated-icon';

export type AvailableUpdate = {
  version: string;
  versionCode: number;
  url: string;
  notes?: string;
};

type VersionInfo = {versionName: string; versionCode: number};

const MANIFEST_URL = 'https://github.com/jiaqi176/unispace/releases/download/android-latest/android-latest.json';
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

const updateNative = NativeModules.UnispaceUpdate as {
  versionInfo(): Promise<VersionInfo>;
  dismissedVersionCode(): Promise<number>;
  dismiss(versionCode: number): Promise<boolean>;
  canInstallPackages(): Promise<boolean>;
  openInstallPermissionSettings(): Promise<void>;
  downloadAndInstall(url: string): Promise<void>;
} | undefined;

async function readManifest(): Promise<AvailableUpdate | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const reply = await fetch(MANIFEST_URL, {
      headers: {Accept: 'application/json', 'Cache-Control': 'no-cache'},
      signal: controller.signal,
    });
    if (!reply.ok) return null;
    const body = await reply.json() as Partial<AvailableUpdate>;
    const version = typeof body.version === 'string' ? body.version.trim() : '';
    const versionCode = typeof body.versionCode === 'number' ? body.versionCode : Number(body.versionCode);
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    if (!version || !Number.isFinite(versionCode) || versionCode < 1 || !/^https:\/\//i.test(url)) return null;
    const notes = typeof body.notes === 'string' ? body.notes.trim() : undefined;
    return {version, versionCode: Math.floor(versionCode), url, notes: notes || undefined};
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function checkForUpdate(): Promise<AvailableUpdate | null> {
  if (!updateNative?.versionInfo) return null;
  try {
    const [current, dismissed, remote] = await Promise.all([
      updateNative.versionInfo(),
      updateNative.dismissedVersionCode(),
      readManifest(),
    ]);
    if (!remote || remote.versionCode <= current.versionCode) return null;
    if (remote.versionCode <= dismissed) return null;
    return remote;
  } catch {
    return null;
  }
}

export function useAppUpdate() {
  const showDialog = useDialog();
  const [available, setAvailable] = useState<AvailableUpdate | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const lastCheck = useRef(0);
  const mounted = useRef(true);

  const refresh = useCallback(async (force = false) => {
    if (!updateNative?.versionInfo) return;
    const now = Date.now();
    if (!force && now - lastCheck.current < CHECK_INTERVAL_MS) return;
    lastCheck.current = now;
    const next = await checkForUpdate();
    if (mounted.current) setAvailable(next);
  }, []);

  useEffect(() => {
    mounted.current = true;
    refresh(true).catch(() => undefined);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') refresh().catch(() => undefined);
    });
    return () => {
      mounted.current = false;
      subscription.remove();
    };
  }, [refresh]);

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('unispaceUpdateProgress', (value: number) => {
      if (mounted.current && typeof value === 'number') setProgress(value);
    });
    return () => sub.remove();
  }, []);

  const dismiss = useCallback(async () => {
    if (!available || !updateNative) {
      setAvailable(null);
      return;
    }
    await updateNative.dismiss(available.versionCode).catch(() => undefined);
    setAvailable(null);
  }, [available]);

  const install = useCallback(async () => {
    if (!available || !updateNative || busy) return;
    setBusy(true);
    setProgress(0);
    try {
      const allowed = await updateNative.canInstallPackages();
      if (!allowed) {
        showDialog('需要安装权限', '请允许 UniSpace 安装更新，然后返回应用再点「更新」。', [
          {text: '取消', style: 'cancel'},
          {text: '去设置', onPress: () => { updateNative.openInstallPermissionSettings().catch(() => undefined); }},
        ]);
        return;
      }
      await updateNative.downloadAndInstall(available.url);
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String((error as {code?: string}).code) : '';
      if (code === 'INSTALL_PERMISSION') {
        showDialog('需要安装权限', '请允许 UniSpace 安装更新，然后返回应用再点「更新」。', [
          {text: '取消', style: 'cancel'},
          {text: '去设置', onPress: () => { updateNative.openInstallPermissionSettings().catch(() => undefined); }},
        ]);
      } else {
        const message = error instanceof Error && error.message ? error.message : '下载或安装更新失败，请稍后重试。';
        showDialog('更新失败', message);
      }
    } finally {
      if (mounted.current) {
        setBusy(false);
        setProgress(null);
      }
    }
  }, [available, busy, showDialog]);

  return {available, busy, progress, dismiss, install, refresh};
}

export function UpdateBanner({
  update,
  busy,
  progress,
  onUpdate,
  onDismiss,
}: {
  update: AvailableUpdate;
  busy?: boolean;
  progress?: number | null;
  onUpdate: () => void;
  onDismiss: () => void;
}) {
  const action = busy
    ? (progress != null ? `下载 ${progress}%` : '下载中…')
    : '更新';
  return (
    <Fade>
    <View accessibilityRole="summary" style={styles.banner}>
      <View style={styles.icon}><AnimatedIcon name="upload" size={16} color={colors.accent}/></View>
      <Text numberOfLines={1} style={styles.copy}>{`UniSpace ${update.version} 已可用`}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{disabled: !!busy}}
        disabled={!!busy}
        onPress={onUpdate}
        style={({pressed}) => [styles.action, (pressed || busy) && styles.dim]}>
        <Text style={styles.actionText}>{action}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="关闭更新提示"
        disabled={!!busy}
        onPress={onDismiss}
        hitSlop={8}
        style={({pressed}) => [styles.close, (pressed || busy) && styles.dim]}>
        <Text style={styles.closeText}>×</Text>
      </Pressable>
    </View>
    </Fade>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.glassBorder,
    backgroundColor: colors.card,
    ...cardShadow,
  },
  icon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentSoft,
  },
  copy: {flex: 1, minWidth: 0, color: colors.ink, fontSize: 14, fontWeight: '500'},
  action: {
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: colors.inset,
  },
  actionText: {color: colors.accentStrong, fontSize: 13.5, fontWeight: '600'},
  close: {width: 28, height: 28, alignItems: 'center', justifyContent: 'center'},
  closeText: {color: colors.ink4, fontSize: 22, lineHeight: 24, fontWeight: '400'},
  dim: {opacity: 0.55},
});
