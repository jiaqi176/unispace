# 阶段 1 · Windows 主机试用

安装 `dist/releases/windows/UniSpace_0.1.0_x64-setup.exe` 可启动本机主机。开发时也可以在 `apps/desktop` 目录执行 `npm ci` 和 `npm run dev`。构建环境需要 Node.js、Rust MSVC 工具链、Visual Studio C++ Build Tools 和 Windows SDK。`npm run build` 生成 Windows NSIS 安装包。

首次打开时，选择数据目录、创建管理员、选择共享文件夹（可跳过），最后确认开机自启。概览显示实际的主机名称、网络、端口、磁盘及资源状态。首次配置页和概览的二维码用于访问 `/health` 检查局域网是否连通。关闭窗口后可从系统托盘返回管理界面、暂停或恢复服务，也可从托盘退出。

## 验收状态

用户已确认阶段 1 通过。下表记录会话中已有验证结果和仍待补齐的实测记录。

| 项目 | 当前状态 |
|---|---|
| 已交付 | 四步配置向导、托盘、开机自启、主机状态和实际端口显示、局域网监听、日志与恢复机制。 |
| Windows 构建 | `cargo check --locked`、`cargo test --locked`、`cargo build --locked` 已通过。 |
| 端口占用 | 自动化测试验证预留端口被占用时顺延至下一组，保留实际绑定端口。 |
| 首次配置及托盘 | 已接入本机配置和托盘，仍需在 Windows 桌面环境走查。 |
| LAN 与异常恢复 | 已实现按网卡绑定、监听失败重试和主进程异常重启。实际手机访问、防火墙及强制结束进程后 10 秒内恢复仍待实测。 |
| 安装 | 已生成 Windows x64 NSIS 调试安装包 `UniSpace_0.1.0_x64-setup.exe`，位于 `dist/releases/windows/`。使用在线 WebView2 bootstrapper，已安装 WebView2 的电脑直接复用，缺少时联网下载安装。安装和静默部署需在干净的 Windows 环境验收。 |

阶段 2 验收包含 React Native 手机发现、正式配对、切网和撤销信任。共享文件夹配置在阶段 1 保存，文件访问与权限在阶段 3 验收。WebDAV 当前预留端口，实际协议在阶段 6 验收。

