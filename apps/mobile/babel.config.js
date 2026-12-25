module.exports = function (api) {
  if (api.env('test')) return {presets: ['module:@react-native/babel-preset'], plugins: ['react-native-worklets/plugin']};
  const expoPreset = require.resolve('babel-preset-expo', {paths: [require.resolve('expo/package.json')]});
  return {
    presets: [[expoPreset, {jsxImportSource: 'nativewind'}], 'nativewind/babel'],
    plugins: ['./scripts/babel-lucide-imports.cjs'],
  };
};
