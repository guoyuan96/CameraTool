# 摄像头检测（Electron + Vue3 桌面 App）

Mac mini 没摄像头、录课想把人像头像放进桌面画面时，先用它确认哪台摄像头能用、画质到多少。

## 使用顺序（先连接，再请求权限）
1. **先连接设备，让 Mac 识别到摄像头**：
   - Apple产品：首次用数据线连 Mac 并点「信任」，之后同 Apple ID、蓝牙和 Wi-Fi 开、靠近 Mac 即可无线；
   - 相机、USB摄像头：用 USB 线连 Mac（相机如有网络摄像头模式先选上）；监控摄像头：有线插上，或准备好同一局域网的画面地址。
2. **Mac 识别到后再点「获取权限」**。按钮下方文本框只显示「时:分:秒 已发送请求」，每次点击更新秒数。无设备时点「获取权限」也拿不到画面，型号框显示「没有获取到任何设备」。

## 功能
- 摄像头来源下拉四类：**Apple产品 / 相机 / USB摄像头 / 监控摄像头**；来源右边「型号」只显示真实型号（系统设备名原文）或「没有获取到任何设备」，不带时间、不带刷新结果前缀。
- 「获取权限」四个字，点击后按钮变「请求中…」并禁用，下方文本框显示「时:分:秒 已发送请求」并随每次点击更新；被拒绝/无设备等原因在错误行显示，不会静默无反应。
- 没有「刷新设备」按钮：插拔设备 `devicechange` 自动枚举（只枚举不弹窗），点「获取权限」/「开始预览」也会重新检测。预览中设备断开会提示重新连接。
- 黑色圆角预览区，右下角有全屏图标（像视频播放器，点一下全屏、再点退出；未预览、没读到摄像头也能点，走主进程原生全屏）；参数只显示实际分辨率和实际帧率（数真实视频帧的实测值），不设期望分辨率/帧率选项。主窗内预览不可拖动、不可拖右下角改尺寸；点「拖出独立窗口」后独立窗只留画面和全屏图标，由主窗四按钮控制，尺寸拖独立窗口本身调整。
- **圆形头像模式**：大小可调、镜像开关（默认关），截图保存 PNG，圆形模式下是透明底圆形图。
- 获取权限 / 开始预览 / 停止 / 开始录制视频 / 截图保存 PNG 按钮同一行；浅灰白背景 `#f8fafc`。

## 四种来源怎么接（按来源判断，不拿别的摄像头充数）
1. **Apple产品**：后台每秒查系统摄像头列表，点「获取权限/开始预览」后识别到 iPhone 互联摄像头自动打开，断开自动重等；界面不显示连接状态监测行和连接步骤框，只在状态行报未识别/已识别/预览中。点「停止」或切来源结束后台识别。连续互通只暴露一个合成摄像头（通常后置），没有单独前置可选。
2. **相机**：USB 线连 Mac，如有网络摄像头模式先选上；点「获取权限」直接枚举有线设备，只打开相机类。
3. **USB摄像头**：插上 USB 线；点「获取权限」直接枚举有线设备，只打开 USB 类。
4. **监控摄像头**：有线插上的直接枚举；网络摄像头填同一局域网画面地址（MJPEG/快照图/MP4，可带账号密码，如 `http://账号:密码@192.168.5.64/ISAPI/Streaming/channels/101/picture`）点「连接网络摄像头」，或点「扫描局域网」找开着摄像头端口的设备再补路径。RTSP 地址本窗口播不了，需用摄像头自己的 HTTP 画面地址。

## 运行 / 打包
```bash
npm install
npm start        # vite build 后启动 Electron
npm run pack     # electron-builder 打包（Mac dmg / Windows nsis，未签名）
```
未签名分发会被 macOS Gatekeeper / Windows SmartScreen 拦截，属正常现象；正式分发需开发者证书签名公证。

## 权限说明
- 启动时不自动请求权限（避免权限框一闪而过）；点「获取权限」后经 IPC `camera:request-permission` 由主进程 `systemPreferences.askForMediaAccess('camera')` 弹系统授权框，再 `getUserMedia` 枚举设备。主进程放行渲染进程 media 权限，采集不录音、不上传。
- 打包配置已写入 `NSCameraUsageDescription`、`hardenedRuntime: true` 和 `build/entitlements.mac.plist` 的 `com.apple.security.device.camera`。
- 型号框/错误行区分三种情况：**没有获取到任何设备**（先按上面顺序连接）、**权限被拒绝**、**当前类别无设备**（切换来源或连接该类设备）。
- 权限被拒绝后系统不会再弹窗：到「系统设置 → 隐私与安全性 → 摄像头」打开本 App，再点「获取权限」；列表里没有本 App 或点了仍不弹窗时，在终端执行 `tccutil reset Camera com.guoyuan.camera-check` 后重开 App 再点「获取权限」。

- 打包配置已写入 `NSCameraUseContinuityCameraDeviceType: true`，声明本 App 使用连续互通相机设备类型。注意 electron-builder 的 `build.mac.extendInfo` 只写主 App 的 Info.plist、不写 Helper，而 Chromium 采集视频走 Helper 进程，所以另有 `build/after-pack.cjs`（`build.afterPack`）在打包后、签名之前把这个键补进主 App 和每个 Helper 的 Info.plist 并逐个校验；打包日志会打印 `[after-pack] ... 已写入 N 个 Info.plist`，没看到这行就是没补上。此前只有 `NSCameraUsageDescription`，缺这个键时系统可能不把 iPhone 连续互通摄像头暴露给采集进程，或枚举到了却没有画面帧。改完必须重新打包才生效；Photo Booth 里也看不到 iPhone 时，是系统层还没宣告（iPhone 设置 → 通用 → 隔空播放与连续互通 → 连续互通相机开关、USB 线信任、同 Apple ID），不是本 App 的键能解决的。
