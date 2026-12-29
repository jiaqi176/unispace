import React from 'react';
import {BackHandler, Text} from 'react-native';
import {VideoPreview} from '../ui/VideoPreview';
import {act, create} from 'react-test-renderer';
import type {ReactTestRenderer} from 'react-test-renderer';
import FilesScreen from '../Files';
import {DialogProvider} from '../ui/Dialog';

function Files(props: React.ComponentProps<typeof FilesScreen>) {
  return <DialogProvider><FilesScreen {...props}/></DialogProvider>;
}

const texts = (app: ReactTestRenderer) => app.root.findAllByType(Text).map(node => [node.props.children].flat().join('')).join(' ');
function press(app: ReactTestRenderer, label: string) {
  let node = app.root.findAllByType(Text).find(text => text.props.children === label)?.parent;
  while (node && typeof node.props.onPress !== 'function') node = node.parent;
  if (!node || node.props.disabled) throw new Error('Cannot press ' + label);
  node.props.onPress();
}
const props = {hostName: 'Test PC', upload: jest.fn(), download: jest.fn(), showTransfers: jest.fn()};

afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

test('returning to the file tab preserves the directory and Android back leaves multi-select before navigating up', async () => {
  jest.useFakeTimers();
  let back = () => false;
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => { back = listener as () => boolean; return {remove: jest.fn()}; });
  const api = jest.fn(async (path: string) => path === '/mounts' ? [{id: 'personal', name: '我的空间', perm: 'rw'}] :
    {items: path.includes('path=docs') ? [] : [{id: 'docs', name: 'docs', kind: 'dir', size: 0, mtime: 0}]});
  const screen = (active: boolean) => <Files {...props} active={active} api={api as React.ComponentProps<typeof Files>['api']}/>;
  let app!: ReactTestRenderer;
  try {
    await act(async () => { app = create(screen(true)); });
    await act(async () => { jest.advanceTimersByTime(1); });
    await act(async () => press(app, 'docs'));
    await act(async () => { jest.advanceTimersByTime(1); });
    await act(async () => { app.update(screen(false)); });
    const calls = api.mock.calls.length;
    await act(async () => { jest.advanceTimersByTime(500); });
    expect(api).toHaveBeenCalledTimes(calls);
    await act(async () => { app.update(screen(true)); });
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(api.mock.calls.at(-1)?.[0]).toContain('path=docs');
    await act(async () => press(app, '多选'));
    await act(async () => { expect(back()).toBe(true); });
    expect(texts(app)).not.toContain('退出多选');
    await act(async () => { expect(back()).toBe(true); });
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(api.mock.calls.at(-1)?.[0]).toContain('path=&');
  } finally { await act(async () => app?.unmount()); }
});

test('a category opened from home replaces the previous recycle bin view', async () => {
  jest.useFakeTimers();
  const api = jest.fn(async (path: string) => {
    if (path === '/mounts') return [{id: 'personal', name: '我的空间', perm: 'rw'}];
    if (path === '/trash/list') return [];
    return {items: []};
  });
  const typedApi = api as React.ComponentProps<typeof Files>['api'];
  let app!: ReactTestRenderer;
  try {
    await act(async () => { app = create(<Files {...props} api={typedApi}/>); });
    await act(async () => press(app, '回收站'));
    expect(texts(app)).toContain('返回文件');
    await act(async () => { app.update(<Files {...props} api={typedApi} intent={{type: 'category', kind: 'doc', token: 1}}/>); });
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(texts(app)).not.toContain('返回文件');
    expect(api.mock.calls.at(-1)?.[0]).toContain('kind=doc');
  } finally { await act(async () => app?.unmount()); }
});

test('a video opens in the in-app player and closes back to the same folder', async () => {
  jest.useFakeTimers();
  const mediaSource = jest.fn(() => ({uri:'http://192.168.1.2/video.mp4', headers:{}}));
  const api = jest.fn(async (path: string) => path === '/mounts' ? [{id:'personal', name:'我的空间', perm:'rw'}] : {items:[{id:'v', name:'video.mp4', kind:'video', size:1024, mtime:0}]});
  let app!: ReactTestRenderer;
  try {
    await act(async () => { app = create(<Files {...props} mediaSource={mediaSource} api={api as React.ComponentProps<typeof Files>['api']}/>); });
    await act(async () => { jest.advanceTimersByTime(1); });
    await act(async () => press(app, 'video.mp4'));
    expect(app.root.findAllByType(VideoPreview)).toHaveLength(1);
    expect(mediaSource).toHaveBeenCalledWith('personal', 'video.mp4');
    expect(api.mock.calls.every(([url]) => !url.startsWith('/fs/preview'))).toBe(true);
    await act(async () => app.root.findByType(VideoPreview).props.onClose());
    expect(app.root.findAllByType(VideoPreview)).toHaveLength(0);
    expect(texts(app)).toContain('video.mp4');
  } finally { await act(async () => app?.unmount()); }
});

test('failed file reads offer retry without presenting an empty folder', async () => {
  jest.useFakeTimers();
  let fails = true;
  const api = jest.fn(async (path: string) => {
    if (path === '/mounts') return [{id: 'personal', name: '我的空间', perm: 'rw'}];
    if (fails) throw new Error('读取失败');
    return {items: []};
  });
  let app!: ReactTestRenderer;
  try {
    await act(async () => { app = create(<Files {...props} api={api as React.ComponentProps<typeof Files>['api']}/>); });
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(texts(app)).toContain('重试读取文件');
    expect(texts(app)).not.toContain('此文件夹为空');
    fails = false;
    await act(async () => press(app, '重试读取文件'));
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(texts(app)).toContain('此文件夹为空');
    expect(texts(app)).not.toContain('重试读取文件');
  } finally { await act(async () => app?.unmount()); }
});
