const { spawnSync } = require('node:child_process');
const { resolve } = require('node:path');
const { parseArgs } = require('node:util');

const supportedAbis = ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86'];
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { offline: { type: 'boolean' } },
});
const [abi = 'arm64-v8a'] = positionals;

if (positionals.length > 1 || !supportedAbis.includes(abi)) {
  console.error(`Usage: npm run android:apk -- [${supportedAbis.join('|')}] [--offline]`);
  process.exit(1);
}

const gradleArgs = [
  ':app:assembleDebug',
  '-Pstandalone',
  `-PreactNativeArchitectures=${abi}`,
  '--build-cache',
  '--configuration-cache',
];
if (values.offline) {
  gradleArgs.push('--offline');
}

const windows = process.platform === 'win32';
const result = spawnSync(
  windows ? 'cmd.exe' : 'sh',
  windows ? ['/d', '/c', 'gradlew.bat', ...gradleArgs] : ['./gradlew', ...gradleArgs],
  {
    cwd: resolve(__dirname, '../android'),
    env: { ...process.env, CI: '1', NODE_ENV: 'production' },
    stdio: 'inherit',
  },
);

if (result.error) {
  console.error(result.error.message);
}
process.exitCode = result.status ?? 1;
