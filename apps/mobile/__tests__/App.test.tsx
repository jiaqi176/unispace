/**
 * @format
 */

import React from 'react';
import {AppState, NativeModules, Text} from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import App from '../App';
import {reportError} from '../Telemetry';

jest.mock('react-native-safe-area-context', () =>
  jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

jest.mock('../Telemetry', () => ({
  initTelemetry: jest.fn(() => null),
  reportError: jest.fn(),
  reportLog: jest.fn(),
  stopTelemetry: jest.fn(),
}));

jest.mock('react-native/Libraries/BatchedBridge/NativeModules', () => ({
  __esModule: true,
  default: {
    ...jest.requireActual('react-native/jest/mocks/NativeModules').default,
    UnispaceLan: {
      discover: jest.fn().mockResolvedValue([]),
      deviceName: jest.fn().mockResolvedValue('Test Android'),
      appVersion: jest.fn().mockResolvedValue('0.1.0'),
      recall: jest.fn().mockResolvedValue(null),
      remember: jest.fn().mockResolvedValue(undefined),
      forget: jest.fn().mockResolvedValue(true),
    },
  },
}));

test('renders correctly', async () => {
  let app!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    app = ReactTestRenderer.create(<App />);
  });
  await ReactTestRenderer.act(async () => app.unmount());
}, 15000);

const pairingHost = {id: 'pairing-fixture', name: 'Pairing PC', host: '10.0.2.2', port: 8787};
const press = (app: ReactTestRenderer.ReactTestRenderer, label: string) => {
  const text = app.root.findAllByType(Text).find(node => node.props.children === label);
  let node = text?.parent;
  while (node && typeof node.props.onPress !== 'function') node = node.parent;
  if (!node) throw new Error(`Button not found: ${label}`);
  node.props.onPress();
};

test.each([
  ['declined', '电脑已拒绝连接。'],
  ['expired', '授权等待超时。'],
  [undefined, '请求被拒绝或已超时。'],
])('shows the pairing outcome %s without reporting a system error', async (reason, expected) => {
  NativeModules.UnispaceLan.discover.mockResolvedValueOnce([pairingHost]);
  jest.mocked(reportError).mockClear();
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    const url = String(input);
    const value = url.endsWith('/system/info') ? {serverId: pairingHost.id}
      : url.endsWith('/auth/pair/request') ? {requestId: 'fixture', expiresInSeconds: 15}
      : {status: 'denied', reason};
    return {ok: true, json: async () => value} as Response;
  });
  let app!: ReactTestRenderer.ReactTestRenderer;
  try {
    await ReactTestRenderer.act(async () => { app = ReactTestRenderer.create(<App />); });
    await ReactTestRenderer.act(async () => press(app, 'Pairing PC'));
    await ReactTestRenderer.act(async () => press(app, '请求电脑授权'));
    const texts = app.root.findAllByType(Text).map(node => node.props.children).flat().join(' ');
    expect(texts).toContain(expected);
    expect(reportError).not.toHaveBeenCalled();
  } finally {
    await ReactTestRenderer.act(async () => app?.unmount());
    fetchMock.mockRestore();
  }
});

test('cancelling during host preflight does not send an authorization request', async () => {
  NativeModules.UnispaceLan.discover.mockResolvedValueOnce([pairingHost]);
  let finishPreflight!: (value: Response) => void;
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(resolve => { finishPreflight = resolve; }));
  let app!: ReactTestRenderer.ReactTestRenderer;
  try {
    await ReactTestRenderer.act(async () => { app = ReactTestRenderer.create(<App />); });
    await ReactTestRenderer.act(async () => press(app, 'Pairing PC'));
    await ReactTestRenderer.act(async () => press(app, '请求电脑授权'));
    expect(app.root.findAllByType(Text).some(node => node.props.children === '正在发送授权请求…')).toBe(true);
    await ReactTestRenderer.act(async () => press(app, '取消并返回'));
    await ReactTestRenderer.act(async () => finishPreflight({ok: true, json: async () => ({serverId: pairingHost.id})} as Response));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  } finally {
    await ReactTestRenderer.act(async () => app?.unmount());
    fetchMock.mockRestore();
  }
});

test('reconnects after regaining network and clears a revoked session', async () => {
  const computer = {id: 'fixture', name: 'Test PC', host: '10.0.2.2', port: 8789};
  const lan = NativeModules.UnispaceLan;
  const originalState = AppState.currentState;
  AppState.currentState = 'active';
  let network: 'online' | 'offline' | 'revoked' = 'online';
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    if (network === 'offline') throw new TypeError('Network request failed');
    if (String(input).endsWith('/system/info')) return {ok: true, json: async () => ({serverId: computer.id})} as Response;
    if (network === 'revoked') return {ok: false, json: async () => ({error: {code: 'TOKEN_REVOKED'}})} as Response;
    return {ok: true, json: async () => ({username: 'owner'})} as Response;
  });
  lan.recall.mockResolvedValueOnce(JSON.stringify({computer, token: 'fixture-token', username: 'owner'}));
  jest.useFakeTimers();
  let app: ReactTestRenderer.ReactTestRenderer | undefined;
  const texts = () => app!.root.findAllByType(Text).map(node => node.props.children).flat().join(' ');
  const tick = async () => {
    await ReactTestRenderer.act(async () => { await jest.advanceTimersByTimeAsync(5000); });
  };
  try {
    await ReactTestRenderer.act(async () => { app = ReactTestRenderer.create(<App />); });
    expect(texts()).toMatch(/首页\s+已连接\s+Test PC\s+10\.0\.2\.2:8789/);
    network = 'offline';
    await tick();
    await tick();
    expect(texts()).toContain('电脑暂时离线');
    network = 'online';
    await tick();
    expect(texts()).toMatch(/首页\s+已连接\s+Test PC\s+10\.0\.2\.2:8789/);
    network = 'revoked';
    await tick();
    expect(texts()).toContain('请重新配对');
    expect(lan.forget).toHaveBeenCalledTimes(1);
  } finally {
    await ReactTestRenderer.act(() => app?.unmount());
    jest.useRealTimers();
    AppState.currentState = originalState;
    fetchMock.mockRestore();
  }
});
