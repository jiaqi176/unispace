<div align="center">
  <img src="docs/assets/logo.svg" width="120" height="120" alt="UniSpace">
  <h1>UniSpace</h1>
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

**UniSpace（独角云空间）** 是一个在自己家 Windows 电脑上运行的私有云盘。局域网内，手机 App 可以直接访问电脑上的照片和文件，不经过任何第三方云服务。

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
| 主机端 | **Rust** · **Tauri 2** · SQLite · Windows SMB/WebDAV · 自签 HTTPS |
| 移动端 | **React Native** · TypeScript · Kotlin Native Modules |
| UI/UX | 冷雾灰液态玻璃视觉系统，克制专业质感 |

## 目录结构

```
unispace/
├── apps/
│   ├── desktop/              # Windows 主机端（Tauri + Rust）
│   │   ├── src-tauri/
│   │   │   ├── src/          # Rust 后端（服务、配对、协议、传输）
│   │   │   ├── icons/        # 桌面端图标
│   │   │   └── tauri.conf.json
│   │   ├── ui/               # 主机端 Web UI
│   │   └── package.json
│   └── mobile/               # React Native 移动端
│       ├── android/          # Android 原生桥接模块
│       ├── ios/              # iOS 工程
│       ├── App.tsx           # 应用主容器
│       ├── Home.tsx          # 首页
│       ├── Files.tsx         # 文件浏览
│       ├── Backup.tsx        # 相册备份
│       ├── Transfers.tsx     # 传输中心
│       └── Theme.tsx         # 视觉系统
├── tools/
│   └── prototype/            # 浏览器交互原型
├── docs/                     # 产品文档、设计说明与验收记录
│   ├── design/               # 设计与交互说明
│   ├── 开发阶段与体验验收.md
│   └── assets/logo.*
├── dist/releases/            # 本地构建交付物（不纳入版本控制）
│   ├── windows/              # Windows 安装包
│   └── android/              # Android APK
└── AGENTS.md                 # AI 开发代理指南
```

## 快速开始

### 主机端（Windows）

```bash
cd apps/desktop
npm install
npm run dev              # Tauri 开发模式
npm run build            # 生成 NSIS 安装包
```

需要 Rust 工具链（`apps/desktop/rust-toolchain.toml` 指定）和 Node ≥ 20。

### 移动端（Android）

```bash
cd apps/mobile
npm install
npx react-native run-android
```

Android SDK 要求 API 34+，AndroidX。Release 构建使用 JDK 17；构建产物输出到 `apps/mobile/android/app/build/outputs/`，交付包整理到 `dist/releases/android/`。

## 协议与端口

| 服务 | 默认端口 | 说明 |
|---|---|---|
| HTTP API | 8787 | 手机端主要通信通道 |
| WebDAV | 8788 | 电视盒子、播放器等第三方设备访问 |
| SMB | 445 | 复用 Windows 系统服务，需管理员开启 |
| HTTPS API | 8789 | 自签证书，指纹首次确认后固定信任 |

## 版本历史

| 版本 | 说明 |
|---|---|
| 0.1.0 | 品牌名由 HomeVault 更名为 **UniSpace 独角云空间**；统一全端图标、配置、UI 文案 |

## 文档

- [开发阶段与体验验收](docs/开发阶段与体验验收.md)
- [阶段1：Windows 主机试用](docs/阶段1-Windows主机试用.md)
- [阶段2：Android 连接与信任试用](docs/阶段2-Android连接与信任试用.md)
- [阶段3：家庭空间与文件管理试用](docs/阶段3-家庭空间与文件管理试用.md)
- [阶段4：双端传输试用](docs/阶段4-双端传输试用.md)
- [阶段5：相册备份试用](docs/阶段5-相册备份试用.md)

---

© 2026 UniSpace · 独角云空间
