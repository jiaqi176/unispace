const {createHash} = require('node:crypto');
const {readFileSync} = require('node:fs');
const {getDefaultConfig} = require('expo/metro-config');
const {withNativeWind} = require('nativewind/metro');

const config = getDefaultConfig(__dirname);
const babelInputs = [
  './babel.config.js',
  './scripts/babel-lucide-imports.cjs',
  'lucide-react-native/package.json',
];
const babelHash = createHash('sha256');
for (const input of babelInputs) babelHash.update(readFileSync(require.resolve(input)));
config.cacheVersion = `${config.cacheVersion}-${babelHash.digest('hex')}`;

module.exports = withNativeWind(config, {input: './global.css'});
