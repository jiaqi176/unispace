<div align="center">
  <h1><img src=".github/readme-logo.svg" alt="" width="88" height="88"><br>UniSpace</h1>
  <p><strong>数据留在自己家的家庭私有云盘</strong></p>
  <p align="center">
    <img src="https://img.shields.io/badge/platform-Windows-4A5C72" alt="Windows">
    <img src="https://img.shields.io/badge/platform-Android-5DADE2" alt="Android">
    <img src="https://img.shields.io/badge/tech-Tauri-2F2F2F" alt="Tauri">
    <img src="https://img.shields.io/badge/tech-React_Native-61DAFB" alt="React Native">
    <img src="https://img.shields.io/badge/tech-Rust-CE422B" alt="Rust">
    <img src="https://img.shields.io/badge/license-Private-gray" alt="Private">
  </p>
</div>

---

**UniSpace（家庭云空间）** 是一个在自己家 Windows 电脑上运行的私有云盘。局域网内，手机 App 可以直接访问电脑上的照片和文件，不经过任何第三方云服务。

> 🔒 **本地优先** — 文件、相册、备份只保存在自己的电脑，不上传任何云端  
> 🚀 **局域网直连** — 同 Wi-Fi 下不限速，自动发现即开即用  
> 👨‍👩‍👧‍👦 **家庭共享** — 为每位家人创建独立账号和个人空间，共享文件夹按需分配权限  
> 🖼️ **相册备份** — 手机连上 Wi-Fi 时自动备份照片和视频  
> 🔄 **多协议访问** — WebDAV、SMB、HTTPS API，电视盒子和播放器也能看  

## 架构概览

```
                局域网
  ┌──────────────────────────────────────┐
  │  Windows 主机（UniSpace Desktop）     │
  │  ┌────────────────────────────────┐  │
  │  │  Rust 后端 (Tauri)              │  │
  │  │  ├─ HTTP API  :8787            │  │
  │  │  ├─ WebDAV    :8788            │  │
  │  │  ├─ SMB      (系统服务)        │  │
  │  │  └─ HTTPS API :8789 (自签)     │  │
  │  ├─ SQLite 索引                    │  │
  │  └─ 本地文件系统                    │  │
  └────────────────────────────────────┘  │
  └──────────────────────────────────────┘
          ▲                    ▲
          │ Wi-Fi              │
  ┌───────┴───────┐    ┌──────┴───────┐
  │ Android 手机   │    │ 电视 / VLC   │
  │ (UniSpace App) │    │ Kodi / Infuse│
  └───────────────┘    └──────────────┘
```

## 功能一览

| 模块 | 说明 |
|---|---|
| 📁 **文件管理** | 个人空间 + 共享文件夹，按成员分配只读/读写权限 |
| 📸 **相册备份** | 自动扫描相册、增量备份、Wi-Fi+充电条件触发 |
| 📤 **传输中心** | 断点续传、暂停/恢复、前后台任务管理 |
| 🖥️ **主机管理** | 设置页管理数据目录、自启、回收站保留期、协议开关 |
| 👥 **家庭成员** | 多账号体系，按成员设置共享文件夹权限 |
| 🔑 **连接与信任** | 配对码授权、mDNS 自动发现、局域网广播 fallback、HTTPS 证书指纹固定 |
| 📱 **双端 UI** | 冷雾灰玻璃拟物风格，macOS 原生质感 |

## 技术栈

| 端 | 技术 |
|---|---|
| 主机端 | **Tauri 2 + Rust** · React 19 · Vite · TypeScript · shadcn/ui · Tailwind CSS 4 · SQLite |
| 移动端 | **React Native + Expo** · TypeScript · Expo Router · TanStack Query · Zustand · NativeWind · gluestack-ui |
| 系统集成 | Windows SMB 和签名更新；Android 局域网、相册、传输和 APK 安装桥接 |

## 目录结构

```
unispace/
├── apps/
│   ├── desktop/              # Windows 主机端（Tauri + Rust）
│   │   ├── src-tauri/
│   │   │   ├── src/          # Rust 后端（服务、配对、协议、传输）
│   │   │   ├── icons/        # 桌面端图标
│   │   │   └── tauri.conf.json
│   │   ├── src/              # React 页面、组件和主机 IPC 调用
│   │   └── package.json
│   └── mobile/               # React Native + Expo 移动端
│       ├── android/          # Android 原生系统桥接和签名构建
│       ├── app/              # Expo Router 路由
│       ├── ui/               # gluestack-ui 控件和应用内弹窗
│       └── *.tsx             # 主机连接、文件、备份和传输界面
└── AGENTS.md                 # AI 开发代理指南
```

## 快速开始

### 主机端（Windows）

```bash
cd apps/desktop
npm ci
npm run dev
```

需要 Node.js 22.12 或更新版本、Windows WebView2 和 Rust（工具链见 `apps/desktop/rust-toolchain.toml`）。

### 移动端（Android）

```bash
cd apps/mobile
npm ci
npm run android
```

需要 JDK 17、Android SDK 36 和已连接的设备或模拟器。局域网、传输和备份依赖自有 Android 桥接，请使用 Expo 开发构建，而非 Expo Go。业务页面和确认弹窗由 React 组件渲染；目录或文件选择、系统权限和安装更新仍交由操作系统处理。

## 本地打包

以下命令分别从仓库根目录执行。首次构建或依赖变化后，先在对应应用目录执行 `npm ci`。

### Windows x64 安装包

```bash
cd apps/desktop
npm run build
```

NSIS 安装包位于 `apps/desktop/src-tauri/target/release/bundle/nsis/UniSpace_<版本>_x64-setup.exe`。正式自动更新仍须通过发布流程配置签名密钥。

### Android 独立调试 APK

```bash
cd apps/mobile
npm run android:apk -- arm64-v8a
```

产物为 `apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk`，内置 JS 包，无需启动 Metro 即可运行。默认架构为 `arm64-v8a`，用于常见 ARM64 真机；为 x86_64 模拟器打包时，改传 `x86_64`。Gradle 依赖已缓存时可追加 `--offline`。该命令生成调试签名包，不用于正式发布。

当前仓库仅验证了 Windows 和 Android 的打包流程；Windows 环境不能构建 iOS 安装包。

## 协议与端口

| 服务 | 默认端口 | 说明 |
|---|---|---|
| HTTP API | 8787 | 手机端主要通信通道 |
| WebDAV | 8788 | 电视盒子、播放器等第三方设备访问 |
| SMB | 445 | 复用 Windows 系统服务，需管理员开启 |
| HTTPS API | 8789 | 自签证书，指纹首次确认后固定信任 |

## 版本历史

近期变更见 [CHANGELOG.md](CHANGELOG.md)。

| 版本 | 说明 |
|---|---|
| 0.1.0 | 品牌名由 HomeVault 更名为 **UniSpace 家庭云空间**；统一全端图标、配置、UI 文案 |

---

© 2026 UniSpace · 家庭云空间
