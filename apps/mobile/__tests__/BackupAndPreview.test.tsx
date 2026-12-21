import React from 'react';
import {AppState, NativeModules, PermissionsAndroid, Text} from 'react-native';
import {act, create} from 'react-test-renderer';
import type {ReactTestRenderer} from 'react-test-renderer';
import BackupScreen, {useBackup} from '../Backup';
import FilesScreen from '../Files';
import {DialogProvider} from '../ui/Dialog';

function Backup(props: React.ComponentProps<typeof BackupScreen>) {
  return <DialogProvider><BackupScreen {...props}/></DialogProvider>;
}

function Files(props: React.ComponentProps<typeof FilesScreen>) {
  return <DialogProvider><FilesScreen {...props}/></DialogProvider>;
}

jest.mock('../Telemetry', () => ({reportLog: jest.fn()}));
jest.mock('react-native/Libraries/BatchedBridge/NativeModules', () => ({
  __esModule: true,
  default: {
    ...jest.requireActual('react-native/jest/mocks/NativeModules').default,
    UnispaceBackup: {
      albums: jest.fn(),
      state: jest.fn(),
      start: jest.fn().mockResolvedValue(undefined),
    },
  },
}));

const session = {computer: {id: 'pc', name: 'Test PC', host: '10.0.2.2', port: 8787}, token: 'fixture', username: 'owner'};
const nativeBackup = NativeModules.UnispaceBackup;
const texts = (app: ReactTestRenderer) => app.root.findAllByType(Text).map(node => [node.props.children].flat().join('')).join(' ');
function press(app: ReactTestRenderer, label: string) {
  let node = app.root.findAllByType(Text).find(text => text.props.children === label)?.parent;
  while (node && typeof node.props.onPress !== 'function') node = node.parent;
  if (!node || node.props.disabled) throw new Error('Cannot press ' + label);
  node.props.onPress();
}

test('saves two specific albums from the default all-albums selection', async () => {
  const originalAppState = AppState.currentState;
  AppState.currentState = 'active';
  const permission = jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(true);
  nativeBackup.state.mockResolvedValue('{}');
  nativeBackup.albums.mockResolvedValue(JSON.stringify({partial: false, items: [
    {id: 'primary:1', name: '相机', count: 12},
    {id: 'primary:2', name: '截图', count: 7},
    {id: 'primary:3', name: '下载', count: 1},
  ]}));
  const api = jest.fn(async (path: string, _body?: object) => path === '/backup/tasks' ?
    {items: [], deviceId: 'phone', supportsMultiAlbum: true} : {id: 'new-task'});
  function Screen() {
    const model = useBackup(session, true, api as unknown as Parameters<typeof useBackup>[2]);
    return <Backup api={api as unknown as Parameters<typeof useBackup>[2]} model={model}
      online deviceName="Test Android" back={jest.fn()}/>;
  }
  let app!: ReactTestRenderer;
  try {
    await act(async () => { app = create(<Screen/>); });
    await act(async () => press(app, '开启相册备份'));
    expect(texts(app)).not.toMatch(/仅 Wi-Fi|仅充电时/);
    expect(texts(app)).toMatch(/启用备份 开.*包含视频原件 关/);
    await act(async () => press(app, '全部相簿'));
    expect(texts(app)).toContain('12 个文件');
    await act(async () => press(app, '下载'));
    await act(async () => press(app, '保存'));
    expect(texts(app)).toContain('已选择 2 个相簿');
    await act(async () => press(app, '全部时间'));
    await act(async () => press(app, '授权并开始备份'));
    expect(api).toHaveBeenCalledWith('/backup/tasks/new', expect.objectContaining({
      album: 'primary:1', albums: ['primary:1', 'primary:2'], newOnly: false, wifiOnly: false, chargingOnly: false,
    }));
  } finally {
    await act(async () => app?.unmount());
    permission.mockRestore();
    AppState.currentState = originalAppState;
  }
});

test('updates the scan status while the host task request is pending', async () => {
  const originalAppState = AppState.currentState;
  AppState.currentState = 'active';
  jest.useFakeTimers();
  nativeBackup.state.mockResolvedValue(JSON.stringify({status: 'scanning', phase: 'reading'}));
  const api = jest.fn(() => new Promise<never>(() => {}));
  function Screen() {
    const model = useBackup(session, true, api);
    return <Text>{model.local.status}</Text>;
  }
  let app!: ReactTestRenderer;
  try {
    await act(async () => { app = create(<Screen/>); });
    expect(texts(app)).toContain('scanning');
    nativeBackup.state.mockResolvedValue(JSON.stringify({status: 'error', phase: 'reading'}));
    await act(async () => { await jest.advanceTimersByTimeAsync(1800); });
    expect(texts(app)).toContain('error');
    expect(api).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => app?.unmount());
    AppState.currentState = originalAppState;
    jest.useRealTimers();
  }
});

test('closing the preview while it loads ignores a late response', async () => {
  let finish!: (value: unknown) => void;
  const response = new Promise(resolve => { finish = resolve; });
  const api = jest.fn(async (path: string) => path.startsWith('/fs/preview') ? response :
    path === '/mounts' ? [{id: 'personal', name: '我的空间', perm: 'rw'}] : {items: []});
  let app!: ReactTestRenderer;
  try {
    await act(async () => {
      app = create(<Files api={api as unknown as React.ComponentProps<typeof Files>['api']} hostName="Test PC"
        intent={{type: 'open', mountId: 'personal', path: 'docs/note.txt', name: 'note.txt', kind: 'doc', size: 12, mtime: 0, token: 1}}
        upload={jest.fn()} download={jest.fn()} showTransfers={jest.fn()}/>);
    });
    expect(texts(app)).toContain('正在读取预览…');
    await act(async () => press(app, '关闭'));
    await act(async () => finish({kind: 'text', content: 'late-preview-content'}));
    expect(texts(app)).not.toMatch(/late-preview-content|正在读取预览…/);
  } finally {
    await act(async () => app?.unmount());
  }
});
