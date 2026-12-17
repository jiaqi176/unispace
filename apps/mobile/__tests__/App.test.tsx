/**
 * @format
 */

import React from 'react';
import {AppState, NativeModules, Text} from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import App from '../App';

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
    expect(texts()).toMatch(/Test PC\s+· 已连接/);
    network = 'offline';
    await tick();
    await tick();
    expect(texts()).toContain('电脑暂时离线');
    network = 'online';
    await tick();
    expect(texts()).toMatch(/Test PC\s+· 已连接/);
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
