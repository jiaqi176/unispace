# UniSpace mobile

The Android app uses Expo SDK 54 with the checked-in native project. Expo Router handles navigation, Zustand holds the active connection and file navigation intent in memory, and TanStack Query loads recent activity on the home screen. The paired session is still stored by the existing Android bridge.

## Local development

Install Node.js 20.19.4 or later and configure the Android SDK and a supported Java toolchain. From this directory:

```sh
npm ci
npm run android
```

Use `npm start` if you already have the native debug app installed. Expo Go cannot run UniSpace’s Kotlin bridges for LAN discovery, trusted sessions, transfers, photo backup, and APK installation. Keep the checked-in `android/` directory; a clean Expo prebuild would replace this native integration. The iOS project is not an equivalent client for these Android-only capabilities.

## Fast local Android APK

Build a debug-signed APK with the JavaScript bundle embedded when you need to install it without Metro. From the mobile app directory:

```sh
npm run android:apk
npm run android:apk -- x86_64 --offline
```

The first command targets ARM64 phones by default. The second targets an x86-64 emulator and uses cached dependencies. Use `--offline` once the dependencies for your build are cached. Check a connected device with `adb shell getprop ro.product.cpu.abi`. Each build writes `android/app/build/outputs/apk/debug/app-debug.apk`. Keep the same ABI between builds to maximize reuse of native outputs.

The APK command reuses the Gradle task and configuration caches and keeps Metro's transform cache between builds. Use `npm start` with the installed development build for JS-only iteration.

## Android release build

From `android/`, run `./gradlew :app:assembleRelease` (`.\gradlew.bat :app:assembleRelease` on Windows). The existing `releaseVersionName` and `releaseVersionCode` Gradle properties still control the APK version, with defaults `0.1.0` and `1`. The Gradle task embeds the Expo Router bundle and leaves release signing to the existing signing process.

## Verification

```sh
npm run typecheck
npm test -- --runInBand
```

On Android, connect to a computer on the same Wi-Fi and check discovery, pairing and reconnection; navigate into a file directory, change tabs and return; close a slow preview; confirm and cancel destructive actions; and check the system photo permissions, file picker, backup service, transfer retry, and APK installer handoffs.
