module.exports = {
  preset: 'react-native',
  transform: {'^.+\\.[jt]sx?$': 'babel-jest'},
  setupFiles: ['react-native-gesture-handler/jestSetup.js'],
  setupFilesAfterEnv: ['./jest.setup.js'],
  transformIgnorePatterns: ['node_modules/(?!((jest-)?react-native(?:-safe-area-context|-gesture-handler|-reanimated|-worklets)?|@react-native(-community)?|@gluestack-ui|@react-native-aria|@react-aria|@react-stately|@react-types)/)'],
};
