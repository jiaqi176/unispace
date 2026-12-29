import React from 'react';
import {BackHandler, NativeModules, PermissionsAndroid, Text} from 'react-native';
import {act, create} from 'react-test-renderer';
import type {ReactTestRenderer} from 'react-test-renderer';
import AlbumsScreen from '../Albums';
import {DialogProvider} from '../ui/Dialog';

jest.mock('../Telemetry', () => ({reportLog: jest.fn()}));

jest.mock('react-native/Libraries/BatchedBridge/NativeModules', () => ({
  __esModule: true,
  default: {
    ...jest.requireActual('react-native/jest/mocks/NativeModules').default,
    UnispaceBackup: {
      assets: jest.fn(),
      assetCover: jest.fn().mockResolvedValue(null),
    },
  },
}));

const nativeBackup = NativeModules.UnispaceBackup as {assets: jest.Mock; assetCover: jest.Mock};

function Albums(props: React.ComponentProps<typeof AlbumsScreen>) {
  return <DialogProvider><AlbumsScreen {...props}/></DialogProvider>;
}

const texts = (app: ReactTestRenderer) => app.root.findAllByType(Text).map(node => [node.props.children].flat().join('')).join(' ');
function press(app: ReactTestRenderer, label: string) {
  let node = app.root.findAllByType(Text).find(text => text.props.children === label)?.parent;
  while (node && typeof node.props.onPress !== 'function') node = node.parent;
  if (!node || node.props.disabled) throw new Error('Cannot press ' + label);
  node.props.onPress();
}

const props = {online: true, openBackup: jest.fn(), back: jest.fn(), mediaSource: jest.fn((_mount: string, path: string) => ({uri:'http://192.168.1.2/' + encodeURIComponent(path), headers:{}})), download: jest.fn(), onDownloaded: jest.fn()};
const model = {local: {}, own: [] as Array<{config: {enabled: boolean}}>};

afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

test('cloud album can group by year and request a different sort and type', async () => {
  jest.useFakeTimers();
  const now = Date.now();
  const api = jest.fn(async (path: string) => {
    if (path.startsWith('/fs/album')) return {total: 2, items: [
      {id: 'a', name: 'a.jpg', kind: 'image', size: 100, mtime: now, relativePath: '相册/a.jpg', hasThumb: false},
      {id: 'b', name: 'b.jpg', kind: 'image', size: 100, mtime: now - 86400000, relativePath: '相册/b.jpg', hasThumb: false},
    ]};
    throw new Error('unexpected ' + path);
  });
  let app!: ReactTestRenderer;
  try {
    await act(async () => { app = create(<Albums {...props} api={api as React.ComponentProps<typeof AlbumsScreen>['api']} model={model}/>); });
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(texts(app)).toContain('云端');
    expect(texts(app)).toContain('本机');
    const year = new Date(now).getFullYear();
    await act(async () => app.root.findAll(node => node.props.accessibilityLabel === '浏览设置' && typeof node.props.onPress === 'function')[0].props.onPress());
    await act(async () => press(app, '年'));
    await act(async () => press(app, '按创建时间'));
    await act(async () => press(app, '正序'));
    await act(async () => press(app, '仅图片'));
    await act(async () => app.root.findAll(node => node.props.accessibilityLabel === '关闭浏览设置' && typeof node.props.onPress === 'function')[0].props.onPress());
    expect(texts(app)).toContain(year + '年');
    expect(api).toHaveBeenLastCalledWith('/fs/album?page=1&sort=created&asc=true&kind=image');
  } finally { await act(async () => app?.unmount()); }
});

test('local tab reads phone albums through the native module and shows backup status', async () => {
  jest.useFakeTimers();
  jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(true);
  nativeBackup.assets.mockResolvedValue(JSON.stringify({partial: false, items: [
    {id: '0:internal:1', uri: 'content://media/external/images/media/1', name: 'photo.jpg', size: 1000, taken: Date.now(), added: Date.now(), width: 100, height: 100, duration: 0, video: false},
  ]}));
  const api = jest.fn(async () => ({items: []}));
  let app!: ReactTestRenderer;
  try {
    await act(async () => { app = create(<Albums {...props} api={api as React.ComponentProps<typeof AlbumsScreen>['api']} model={{local: {status: 'done'}, own: [{config: {enabled: true}}]}}/>); });
    await act(async () => press(app, '本机'));
    await act(async () => { jest.advanceTimersByTime(1); });
    await act(async () => {});
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(nativeBackup.assets).toHaveBeenCalled();
    expect(texts(app)).toContain('备份完成');
    expect(texts(app)).toContain('共 1 项');
    expect(app.root.findAll(node => node.props.accessibilityLabel === 'photo.jpg').length > 0).toBe(true);
  } finally { await act(async () => app?.unmount()); nativeBackup.assets.mockReset(); }
});

test('Android back closes the album page and offline state is announced', async () => {
  jest.useFakeTimers();
  let back = () => false;
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => { back = listener as () => boolean; return {remove: jest.fn()}; });
  const api = jest.fn(async () => ({items: []}));
  let app!: ReactTestRenderer;
  try {
    await act(async () => { app = create(<Albums {...props} online={false} api={api as React.ComponentProps<typeof AlbumsScreen>['api']} model={model}/>); });
    expect(texts(app)).toContain('电脑暂时离线');
    await act(async () => { expect(back()).toBe(true); });
    expect(props.back).toHaveBeenCalled();
  } finally { await act(async () => app?.unmount()); }
});
