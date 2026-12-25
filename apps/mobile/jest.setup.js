/* eslint-env jest */
// Keep the native module mocks in each test in control of React Native's first load.
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
