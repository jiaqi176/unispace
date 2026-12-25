# 动态图标预览启动脚本

## 快速启动 Expo 开发服务器

在 PowerShell 中运行：

```powershell
cd E:\projects\personal\unispace\apps\mobile
npx expo start --android
```

## 在手机上预览

1. 安装 Expo Go：https://expo.dev/client
2. 确保手机和电脑在同一 WiFi 网络
3. 扫描终端显示的二维码，或手动输入地址：`exp://192.168.10.2:8081`

## 在模拟器上预览（需要先安装 Android Studio）

1. 创建 AVD：`LanBackup_API36`
2. 启动模拟器：
   ```powershell
   & "C:\Program Files\Android\Android Studio\jbr\bin\java.exe" -jar "C:\Users\jiaqi\AppData\Local\Android\Sdk\emulator\lib\emulator.jar" -avd LanBackup_API36
   ```
   或者如果 emulator 在 PATH 中：
   ```powershell
   emulator -avd LanBackup_API36
   ```

## 注意事项

- 首次启动可能需要几分钟构建缓存
- 如果连接失败，检查防火墙设置
- 确保 Expo Go 版本与项目兼容