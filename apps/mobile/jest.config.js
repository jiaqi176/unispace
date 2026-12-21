module.exports = {
  preset: 'react-native',
  transform: {'^.+\\.[jt]sx?$': 'babel-jest'},
  transformIgnorePatterns: ['node_modules/(?!((jest-)?react-native(?:-safe-area-context)?|@react-native(-community)?|@gluestack-ui|@react-native-aria|@react-aria|@react-stately|@react-types)/)'],
};
