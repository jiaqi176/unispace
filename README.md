<div align="center">
  <h1><img src=".github/readme-logo.svg" alt="" width="40" height="40" align="absmiddle">&nbsp; UniSpace</h1>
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

## Windows 自动打包与更新签名

### GitHub Actions 发布流程

1. 在 [Tauri 配置](apps/desktop/src-tauri/tauri.conf.json) 中设置版本号，将包含该版本的提交推送到 [GitHub 公开仓库](https://github.com/jiaqi176/unispace)，再为同一提交推送匹配的 `vX.Y.Z` 标签，例如版本 `0.1.1` 对应 `v0.1.1`。普通分支提交不会触发发布；也可在 Actions 中手动运行工作流，选择已有的稳定版本标签。
2. [Windows 发布工作流](.github/workflows/windows-release.yml) 在 `windows-latest` 上校验标签、应用版本和签名配置，安装锁定的 npm 依赖，由 Tauri 构建 NSIS 安装包。签名公钥和更新产物选项通过构建时的配置覆盖注入，不修改仓库里的基础配置。
3. 构建成功后，GitHub Actions 会创建 **Release 草稿**，并上传 `.exe` 安装包、对应的 `.sig` 更新签名和 `latest.json` 更新清单。维护者在 [Actions](https://github.com/jiaqi176/unispace/actions/workflows/windows-release.yml) 确认任务成功，并在 [Releases](https://github.com/jiaqi176/unispace/releases) 核对附件和版本信息后，手动点击 **Publish release**。草稿不会对访客公开，也不会被正式更新地址读到。

Windows 与 Android 使用独立的发布标签。公开仓库从不含旧 Android 调试签名密钥的快照 `6c78c24` 开始；后续发布标签应基于公开仓库的提交，不应指向包含旧密钥的内部历史。

### Android 自动打包

推送 `android-vX.Y.Z` 标签后，[Android 发布工作流](.github/workflows/android-release.yml) 会独立构建包含 JavaScript 资源的 APK，用 Android 发布密钥签名并验证，再上传 `UniSpace-Android-X.Y.Z.apk` 到 Release 草稿。版本名来自标签，版本号按 `X × 1,000,000 + Y × 1,000 + Z + 1` 计算，每段须在 0–999 之间。

首次启用前，在仓库 Actions Secrets 中配置 `ANDROID_KEYSTORE_BASE64`（正式 keystore 文件的 Base64 编码）、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS` 和 `ANDROID_KEY_PASSWORD`。Android 发布密钥独立于 Windows Tauri 密钥，也不能使用调试密钥替代。后续覆盖安装需要沿用同一应用 ID 和签名，并递增版本号。发布 Android 草稿时不要将其设为 **Latest release**，否则 Windows 更新地址可能找不到 `latest.json`。

### 日常提交与发版

日常开发只推送到 Gitea（`origin`）。需要发版时，将验收通过的提交快进推送到 GitHub（`github`），再推送平台版本标签。不要推送迁移前的旧分支或旧标签，也不要做镜像推送。

发版在公开仓库的目标提交上打标签：Windows 用 `vX.Y.Z` 并同步修改 Tauri 配置版本；Android 用 `android-vX.Y.Z`。两个平台可以独立发布。Actions 构建成功后，先检查草稿附件、验证安装，再公开发布；不要移动已经发布的标签。

### 签名配置与客户端验证

在 GitHub 仓库 **Settings → Secrets and variables → Actions** 中配置：

| 位置 | 名称 | 用途 |
|---|---|---|
| [Variables](https://github.com/jiaqi176/unispace/settings/variables/actions) | `TAURI_SIGNING_PUBLIC_KEY` | 公钥，可公开，构建时写入桌面客户端供验签使用。 |
| [Secrets](https://github.com/jiaqi176/unispace/settings/secrets/actions) | `TAURI_SIGNING_PRIVATE_KEY` | 私钥，构建时用于生成更新签名。 |
| [Secrets](https://github.com/jiaqi176/unispace/settings/secrets/actions) | `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | 解锁签名私钥的密码。 |

正式更新应沿用同一套签名密钥，并在 GitHub 之外安全备份私钥和密码。不要把私钥或密码提交到源码或写入日志。直接换用新密钥后，已发布客户端内置的旧公钥无法验证新包。**Tauri 更新签名不是 Windows Authenticode 签名**，不等同于 Windows 显示的「已验证的发布者」。

桌面端启动时在后台检查更新，也可从系统托盘手动检查。更新器通过 [正式更新清单](https://github.com/jiaqi176/unispace/releases/latest/download/latest.json) 查找适用的新版本；用户确认后才下载。Tauri 使用客户端内置公钥验证安装包的签名，验签不通过就不会安装。已配置的主机还需要先完成传输和备份、暂停主机服务，并关闭已启用的 SMB 共享，才能启动安装。GitHub 不可达时不影响应用正常使用，可从 Releases 手动下载安装包。不带更新器的旧版需要先手动安装一次支持更新的正式版本。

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

---

© 2026 UniSpace · 独角云空间
