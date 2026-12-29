/* eslint-env jest */
// Keep the native module mocks in each test in control of React Native's first load.
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
jest.mock('expo', () => ({useEvent: (_player, _event, initial) => initial}));
jest.mock('expo-video', () => ({
  VideoView: 'VideoView',
  useVideoPlayer: () => ({status:'readyToPlay', pause:jest.fn()}),
}));
