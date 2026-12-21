import React, {useCallback, useEffect} from 'react';
import {BackHandler} from 'react-native';
import {useLocalSearchParams, useRouter} from 'expo-router';
import {Workspace, type Tab} from '../App';

export default function WorkspaceRoute() {
  const {tab: selected, panel} = useLocalSearchParams<{tab?: string; panel?: string}>();
  const router = useRouter();
  const tab = selected === 'files' || selected === 'transfers' || selected === 'mine' ? selected : 'home';
  const navigate = useCallback((next: Tab, open = false) => router.setParams({tab: next, panel: open ? 'backup' : ''}), [router]);
  const setBackupOpen = useCallback((open: boolean) => router.setParams({panel: open ? 'backup' : ''}), [router]);
  const setAlbumOpen = useCallback((open: boolean) => router.setParams({panel: open ? 'album' : ''}), [router]);
  useEffect(() => {
    if (panel !== 'backup' && panel !== 'album') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (panel === 'backup') setBackupOpen(false);
      else setAlbumOpen(false);
      return true;
    });
    return () => subscription.remove();
  }, [panel, setAlbumOpen, setBackupOpen]);
  return <Workspace navigation={{tab, backupOpen: panel === 'backup', albumOpen: panel === 'album', navigate, setBackupOpen, setAlbumOpen}}/>;
}
