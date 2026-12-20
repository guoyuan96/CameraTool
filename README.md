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
- 黑色圆角预览区，右下角有全屏图标（像视频播放器，点一下全屏、再点退出；未预览、没读到摄像头也能点，走主进程原生全屏）；参数只显示实际分辨率和实际帧率（数真实视频帧的实测值），界面不设分辨率选项，内部打开时按最高档请求（见下）。主窗内预览不可拖动、不可拖右下角改尺寸；点「拖出独立窗口」后独立窗只留画面和全屏图标，由主窗四按钮控制，尺寸拖独立窗口本身调整。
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

- 2026-12-21 debug 模式：Apple 来源每秒枚举变量（raw/list label/hasLabel/type/permissionState/appleAutoOpen/running/target）显示在界面 debug 面板并追加落盘 userData/debug.log，用于断点定位 iPhone 互联不出现卡在哪一步。

- 2026-12-21 原生 AVFoundation 连续互通（debug 实测后）：debug.log 316 行全为 raw=0/list=[]/permissionState=granted/target=null，且打包 App 主 Info.plist 与 Helper (Plugin) Info.plist 均已有 NSCameraUseContinuityCameraDeviceType=true——不是 Vue 判断/权限问题，是 Chromium enumerateDevices 不枚举连续互通相机。按 Apple 手册新增 native/continuity-helper.swift：DiscoverySession deviceTypes=[.continuityCamera,.external,.builtInWideAngleCamera] 枚举（isContinuityCamera 判定），stream 模式 AVCaptureSession+VideoDataOutput 输出 JPEG 帧，主进程解析转发渲染层预览/截图。打包先跑 scripts/build-native.sh 用 swiftc 编译 helper 并经 extraResources 打进 App；无 swiftc 明确报错。界面热更新：优先加载 ~/Desktop/camera-check/dist，变化自动刷新（主进程改动仍需打包）。点 X 只关窗口不退出，Dock 点击 activate 重开。

## 2026-12-21 点 X 不退出
- macOS 点窗口 X 只关窗口、不退出 App，点 Dock 图标经 activate 重开/唤回窗口；真正退出走 Cmd+Q 或 Dock 右键退出。主进程改动，需重新打包一次后生效，界面热更新机制不变。

## iPhone 连续互通（原生 helper）
- Chromium 不枚举连续互通设备，Apple 来源走 native/continuity-helper（AVFoundation DiscoverySession 含 .continuityCamera，保留会话最长等 6 秒等 iPhone 宣告）。
- helper 的 Info.plist（native/Info.plist，含 NSCameraUseContinuityCameraDeviceType）在打包编译时嵌入二进制；改 helper/main.js 需重新打包，界面改动热更新。
- debug 面板 native枚举行含 optIn/waitedMs/connectedEvents，落盘 userData/debug.log。

## 2026-12-21 USB 摄像头分辨率按最高档请求
- 根因：此前 getUserMedia 只带 deviceId、不带 width/height 约束，Chromium 按默认 640×480 打开，2K USB 摄像头实际也只给 640。
- 修复：videoConstraints 带 width/height ideal 3840×2160（不约束帧率，避免为凑帧率降分辨率档），浏览器选设备能给的最高档（2K 设备应给 2560×1440）；打开后 adoptStream 再用 track.getCapabilities() 核对上限，高于当前档时 applyConstraints 升档（exact 组合不存在退 ideal，失败保留当前流）。debug 面板/日志新增「分辨率能力/分辨率升级后」行可核对。界面改动，热更新生效，不用打包；已在预览的需点停止再开始预览才重新请求。

## 2026-12-21 独立窗口/全屏/切来源按钮修复
- 根因一：vite 输出与 electron-builder 输出同用 `dist`，builder 把正在生成的 `dist/mac-arm64/*.app` 递归打进 app.asar（实测桌面 App asar 268MB），preload/main 可能缺失损坏，表现为独立窗口「接口未加载」、全屏无反应。现 vite 输出 `renderer-dist`、builder 输出 `release`，files 只打 `renderer-dist/**`。
- 根因二：点 X 不退出后只 `open` 会唤回旧进程，新 main/preload 不生效、热更新的新界面跑在旧 preload 上。打包后必须 Cmd+Q 完全退出再打开。主进程另优先加载桌面源码 `preload.js`，preload 改动重开窗口即生效。
- 切来源复位 starting/requesting/scanning 并作废旧来源未完成的打开（openSeq），按钮不再卡 disabled；全屏无 IPC 时退到预览区 requestFullscreen，失败明说；独立窗口失败显示 api 接口清单。debug 首行记录 apiVersion/keys。
- 打包命令改为从 release 拷贝：`cd ~/Desktop/camera-check && npm install && npm run pack && cp -R release/mac*/*.app ~/Desktop/ && open ~/Desktop/摄像头检测.app`（打包前先 Cmd+Q 退出旧 App）。

## iPhone 互联触发（2026-12-21）
- 原生 helper 以 watch 长驻模式保持 DiscoverySession 存活等 iPhone 宣告，设备变化即推送快照；不要改回短进程轮询，会话反复拆建会导致 iPhone 不宣告、手机无连接提示。
- iPhone 上点过「断开连接」后必须插 USB 线重新添加，无线不会自己回来（Apple 官方）。Mac mini 无内置摄像头，优先有线连接并点信任/允许配件。

- 2026-12-21 构建目录防递归膨胀（全 App 统一）：vite（界面构建，类似 webpack 的打包器）输出只用 `renderer-dist/`，electron-builder（把 Electron 打成 .app/.dmg）输出只用 `release/`，`build.files` 只收 `renderer-dist/**` 并明确排除 `!dist/**`、`!release/**`。原理：两者若同用 `dist/` 且 files 含 `dist/**`，builder 生成 `dist/mac-arm64/*.app` 的同时会把这个半成品 .app 当普通文件塞进 app.asar，下一轮再把上一轮的塞进去，体积滚雪球（摄像头实测 asar 268MB），还会损坏 preload/main。打包命令相应改为 `cp -R release/mac*/*.app ~/Desktop/`。旧 `dist/` 只是历史打包产物，不再使用，可移废纸篓。

## 2026-12-21 独立窗口关闭自动恢复 + 打开/录制计时
- 预览拖出独立窗口（含全屏）后关闭独立窗口，主窗口自动按拖出前的来源/设备/局域网地址恢复预览（设备未释放时间隔重试，Apple 走后台识别自动打开），不用再点「开始预览」；用户已在主窗点「停止」的，关独立窗不自动恢复。
- 拿到画面即开始「打开相机时长」计时（参数行实时显示 HH:MM:SS），拖出/关独立窗回主窗算同一次打开、计时不清零；点「停止」结束并在状态行统计打开相机时长与录制总时长。录制时长参数行实时显示，录制按钮显示当前录制时长，独立窗录制秒数回报主窗同步，关窗时还在录的按最后秒数计入总时长。
- 界面改动，热更新生效，不用打包。
