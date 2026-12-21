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

- 2026-12-21 原生 AVFoundation 连续互通（debug 实测后）：debug.log 316 行全为 raw=0/list=[]/permissionState=granted/target=null，且打包 App 主 Info.plist 与 Helper (Plugin) Info.plist 均已有 NSCameraUseContinuityCameraDeviceType=true——不是 Vue 判断/权限问题，是 Chromium enumerateDevices 不枚举连续互通相机。按 Apple 手册新增 native/continuity-helper.swift：DiscoverySession deviceTypes=[.continuityCamera,.external,.builtInWideAngleCamera] 枚举（isContinuityCamera 判定），stream 模式 AVCaptureSession+VideoDataOutput 输出 JPEG 帧，主进程解析转发渲染层预览/截图。打包先跑 scripts/build-native.sh 用 swiftc 编译 helper 并经 extraResources 打进 App；无 swiftc 明确报错。界面热更新：优先加载 ~/Desktop/CameraTool/dist，变化自动刷新（主进程改动仍需打包）。点 X 只关窗口不退出，Dock 点击 activate 重开。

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
- 打包命令改为从 release 拷贝：`cd ~/Desktop/CameraTool && npm install && npm run pack && cp -R release/mac*/*.app ~/Desktop/ && open ~/Desktop/摄像头检测.app`（打包前先 Cmd+Q 退出旧 App）。

## iPhone 互联触发（2026-12-21）
- 原生 helper 以 watch 长驻模式保持 DiscoverySession 存活等 iPhone 宣告，设备变化即推送快照；不要改回短进程轮询，会话反复拆建会导致 iPhone 不宣告、手机无连接提示。
- iPhone 上点过「断开连接」后必须插 USB 线重新添加，无线不会自己回来（Apple 官方）。Mac mini 无内置摄像头，优先有线连接并点信任/允许配件。

- 2026-12-21 构建目录防递归膨胀（全 App 统一）：vite（界面构建，类似 webpack 的打包器）输出只用 `renderer-dist/`，electron-builder（把 Electron 打成 .app/.dmg）输出只用 `release/`，`build.files` 只收 `renderer-dist/**` 并明确排除 `!dist/**`、`!release/**`。原理：两者若同用 `dist/` 且 files 含 `dist/**`，builder 生成 `dist/mac-arm64/*.app` 的同时会把这个半成品 .app 当普通文件塞进 app.asar，下一轮再把上一轮的塞进去，体积滚雪球（摄像头实测 asar 268MB），还会损坏 preload/main。打包命令相应改为 `cp -R release/mac*/*.app ~/Desktop/`。旧 `dist/` 只是历史打包产物，不再使用，可移废纸篓。

## 2026-12-21 独立窗口关闭自动恢复 + 打开/录制计时
- 预览拖出独立窗口（含全屏）后关闭独立窗口，主窗口自动按拖出前的来源/设备/局域网地址恢复预览（设备未释放时间隔重试，Apple 走后台识别自动打开），不用再点「开始预览」；用户已在主窗点「停止」的，关独立窗不自动恢复。
- 拿到画面即开始「打开相机时长」计时（参数行实时显示 HH:MM:SS），拖出/关独立窗回主窗算同一次打开、计时不清零；点「停止」结束并在状态行统计打开相机时长与录制总时长。录制时长参数行实时显示，录制按钮显示当前录制时长，独立窗录制秒数回报主窗同步，关窗时还在录的按最后秒数计入总时长。
- 界面改动，热更新生效，不用打包。

## 2026-12-21 来源/型号对应 + 已连过的设备一键连接
- 来源与型号不是预先一一绑定：来源只是类别过滤器。系统枚举到的设备先按真实名字归类（iPhone/iPad/FaceTime/连续互通→Apple产品；海康/萤石/小米/监控等→监控摄像头；DJI/Action/Pocket/尼康/富士/佳能/索尼/GoPro/Insta360 等→相机；其余有线设备→USB摄像头），型号框只显示当前来源类别下正在预览、或该类别当前选中那台的真实名字，别的类别名字不进型号框；该类别没有设备就写「没有获取到任何设备」。无权限时名字拿不到、无法归类，点「获取权限」后逐台打开核对真实名字，只保留当前来源的。
- 删「手动选择摄像头」下拉（与已连过的设备重复）：只保留已连过的设备一键连接，连接回执保留。
- 「已连过的设备（N台）」从 Apple 来源下方挪到型号框旁边（所有来源都显示，兼容旧 camera-check-history 记录），型号框缩短为最长 280px。系统识别到带真实名字的设备、或成功打开预览的设备会记到本机（localStorage，只存名字/类别/deviceId，不存账号密码；局域网监控地址不记，避免存密码）。点一台 = 切到它的来源 + 发送权限请求 + 只连这一台，不拿同类别别的设备充数；它现在没插上/没宣告时明说，插上或 iPhone 宣告后自动连接这一台。设备 ≤4 台直接平铺按钮，5 台以上收进下拉列表选一台连接。正在预览的那台按钮高亮。
- 界面改动，热更新生效，不用打包。

## 2026-12-21 已连设备删除叉号 + USB 编号后缀不显示
- 已连过的设备按钮右上角加叉号：鼠标悬停（或键盘聚焦）时出现，点叉删掉这条记录，不触发连接。删掉后设备还插着也不会被自动枚举马上记回来（忽略名单存 localStorage knownCamerasIgnored）；下次成功连接预览时才重新记。正在预览时删记录不影响当前画面。5 台以上下拉列表模式无叉号。
- 「2K USB Camera (2bdf:028a)」与「2K USB Camera」是同一台：Chromium 枚举 USB 摄像头时在名字后附厂商:产品编号（2bdf=厂商编号、028a=产品编号），原生 AVFoundation 枚举不带后缀，此前因此记成两条。现界面（型号框/已连设备/状态行）只显示干净名字，编号拆成 vendorId/productId 连同 rawLabel 后台保留在记录里；旧记录加载时自动清洗合并成一条。匹配顺序 deviceId/uniqueID → 厂商+产品编号 → 干净名字，存储的 deviceId 过期也能靠编号找到当前设备打开。
- 打开流后若首帧未出（videoWidth=0），等 loadedmetadata 再 play 一次，避免请求到了却无画面；型号/记录优先用枚举到的干净设备名，不用 track.label（可能是编号后缀或不透明标识）。
- 界面改动，热更新生效，不用打包。

## 2026-12-21 录制视频带声音
- 根因：预览流只开视频轨（getUserMedia audio:false），录制直接录预览流，文件里根本没有音频轨；打包还缺 NSMicrophoneUsageDescription，系统不会弹麦克风授权框。
- 修复：点「开始录制视频」时单独打开麦克风并把音频轨并进录制流（只进录制文件、不进预览，防回声）。选麦顺序：DJI 接收器 → 与当前摄像头同组（groupId 相同，如 iPhone/USB 摄像头自带麦）→ 系统默认输入；关回声消除/降噪/自动增益，保留领夹麦原声。状态行明说「录制中…声音来自：<麦克风名>」，保存后报「含声音/无声音」；麦克风被拒/没找到/静音时明说原因，绝不静默录无声。网络 MP4 自带声音时用自带的。原生连续互通（JPEG 帧）画面此前点录制会被拦，现画到 canvas 录制并同样补麦克风。
- 主进程新增 camera:request-microphone（askForMediaAccess('microphone')），package.json 加 NSMicrophoneUsageDescription，after-pack 把用途说明写进主 App + 每个 Helper 的 Info.plist（audio-input entitlement 原已有）。这三处是主进程/打包改动，需打包一次后系统才弹麦克风「允许」框；界面热更新已同步，打包前若麦克风从未授权，点录制会明说先打包、只录无声画面，不硬开麦克风冒险。
- 打包命令（先 Cmd+Q 完全退出旧 App）：`cd ~/Desktop/CameraTool && npm install && npm run pack && cp -R release/mac*/*.app ~/Desktop/ && open ~/Desktop/摄像头检测.app`

## 2026-12-21 录制编码回退
- 点「开始录制视频」优先录 MP4（H.264+AAC，码率 8Mbps/128kbps）；若系统编码运行时失败（EncodingError），不用重新点：自动改用 WebM（VP9+Opus，再不行 VP8+Opus/WebM）继续录制，声音不中断，状态行会明说改用了哪种编码。失败的那一试不会存成 0 秒文件。录制超过 5 秒后编码出错，会保存已录到的部分并明说。
- 界面改动，热更新生效，不用打包。

## 2026-12-21 关 debug 面板，日志只写错误
- 界面 debug 面板已删除，不再前台展示每秒枚举变量（功能已正常）；常规轮询/分辨率能力等变量也不再落盘，日志不再被每秒一行刷大。
- 日志只写错误：任何点击/功能操作的错误提示（error 行）、失败类状态行（失败/出错/断开/无声音/打不开/未识别到等）、未捕获异常/Promise 拒绝、原生 helper 报错/退出、主进程未捕获错误，全部追加写入 `~/Library/Application Support/camera-check-v2/debug.log`；同一错误连发 10 秒内只记一次。局域网画面地址里的账号密码写日志前打码，不存明文。
- 状态行下方显示日志文件路径和大小（每 15 秒刷新，写日志后即时更新），主进程支持后另有「清空日志」按钮；日志超过 5MB 自动轮转一份 debug.log.1。2026-12-21 已把旧 debug.log（约 453KB）清空，从零开始记。
- 界面改动热更新生效、不用打包即可关面板+错误落盘+显示路径；日志大小/清空按钮/主进程错误落盘是主进程改动（debug:info/debug:clear），需打包一次后才显示大小和按钮，打包前只显示路径。打包命令（先 Cmd+Q 完全退出旧 App）：`cd ~/Desktop/CameraTool && npm install && npm run pack && cp -R release/mac*/*.app ~/Desktop/ && open ~/Desktop/摄像头检测.app`

## 2026-12-21 日志大小 0.00MB 格式 + 只追加
- 状态行下日志行显示为「日志：~/Library/Application Support/camera-check-v2/debug.log 0.00MB」，大小统一 MB 两位小数（不再 B/KB 混排、不再缺大小）。
- 大小在打开 App 时刷新一次（不再每 15 秒轮询）；之后每追加一行错误按字节数累加。旧主进程没有 debug:info IPC 时，界面直接读本机 debug.log 字节数（file:// 实测可读），热更新即可显示真实大小，不用打包；打包后的新主进程走 debug:info。
- 日志只追加写入：删「清空日志」按钮与 debug:clear，删超 5MB 轮转改名，主进程只用 appendFileSync，永不覆盖/清空/改名。

## 2026-12-21 界面热更新
- 热更新机制在主进程：优先加载桌面源码 `~/Desktop/CameraTool/renderer-dist/index.html`，2 秒轮询其内容哈希，界面构建产物同步后（assets 先、index.html 最后）自动刷新，不用打包；桌面 dist 不存在才退回包内界面。
- 这次必须重新打包一次：运行中的旧 App 主进程没有/未启用这段热更新代码，源码里有也不生效。先 Cmd+Q 完全退出旧 App（点 X 只关窗口、旧进程还在，只 open 会唤回旧进程），不删桌面 App：`cd ~/Desktop/CameraTool && npm install && npm run pack && cp -R release/mac*/*.app ~/Desktop/ && open ~/Desktop/摄像头检测.app`
- 打包后改界面只同步 renderer-dist 自动刷新；只有主进程（main.js/preload.js/原生 helper）改动才再打包。

## 2026-12-21 已连设备恢复 + 删提示
- 「已连过的设备」改存主进程文件 `~/Library/Application Support/camera-check-v2/known-devices.json`（known:load/known:save），打开时与本机旧记录合并恢复；不再只靠 localStorage——包内界面与桌面热更新界面来源不同，localStorage 分区隔离，换来源记录就消失。已连设备行恒显示台数（0 台也显示），枚举到带真实名字的设备会自动记回。
- 删提示：顶部三步说明、请求时间框、iPhone 连接提示框、日志路径行、红色错误行全部删除；错误只追加写入 debug.log，状态行保留。
- 主进程/preload 改动，需与热更新一起打包一次（先 Cmd+Q）：`cd ~/Desktop/CameraTool && npm install && npm run pack && cp -R release/mac*/*.app ~/Desktop/ && open ~/Desktop/摄像头检测.app`

## 版本号 / 检查更新 / DMG（2026-12-21）
- 当前版本 v1.0.0，唯一来源 `package.json` 的 `version`；界面显示版本号。
- 「检查更新」手动触发：查 GitHub 仓库 `guoyuan96/CameraTool` 的 Releases 最新版并比对版本号；有新版显示「打开下载」下 DMG 手动安装。仓库私有/未发 Release 时接口 404，界面如实提示未找到公开版本，不假装最新。不自动下载安装（未签名自动更新会被 Gatekeeper 拦）。
- DMG：electron-builder mac target 为 dmg+zip，产物名带版本号和架构，`npm run pack` 在 `release/` 生成 DMG（本地打包不发布）；`npm run dist` 额外发布到 GitHub Releases（需 GH_TOKEN）。
- 发版流程：改代码 → `npm test` 全过 → 升版本号 → 打包真机验证 → 推 GitHub → 打 tag 发 Release 并上传 DMG。

- 2026-12-21 改名：桌面源码文件夹 `camera-check` → `CameraTool`，GitHub 仓库 `CameraCheck` → `CameraTool`；热更新/原生 helper 路径、检查更新仓库名、package name 同步。appId 与数据目录不变（保权限与已连设备记录）。打包：`cd ~/Desktop/CameraTool && npm install && npm run pack && cp -R release/mac*/*.app ~/Desktop/ && open ~/Desktop/摄像头检测.app`（先 Cmd+Q）。

## 启动自检 / 渲染测试 / 全局错误弹框（2026-12-21）
- `npm run test:render`：先 build，再用 Electron 无头加载 `renderer-dist/index.html` 检查界面真渲染（DOM 含「摄像头检测/摄像头来源/已连过的设备/检查更新」、非空白、无 console error、无错误弹框），失败 exit 非 0。Linux 无显示器自动套 xvfb-run，Mac 直接跑；electron 二进制可用环境变量 `ELECTRON_BIN` 指定。改完界面跑一遍 `npm test && npm run test:render` 再同步/打包。
- 全局错误弹框：启动挂载失败、未捕获异常、未处理 Promise 拒绝、Vue 界面错误会弹框显示错误信息（点「知道了」关闭），并追加写入 debug.log；没设备/权限被拒绝/断开等业务错误不弹框，只写 debug.log，状态行照常提示。
- 界面改动，热更新生效，不用打包。

## 2026-12-21 修复
- native helper 删除 macOS 不可用 AVCaptureSessionInterruptionReasonKey，中断只记 INTERRUPTED。

## 2026-12-21 预览完整显示不裁切
- 普通/独立窗/全屏预览改为完整显示：预览框 16:9，video 与原生/LAN 图片 `object-fit:contain`，脸和画面边缘不再被裁掉；比例不一致时留黑边。圆形头像仍 `cover` 裁成圆。
- 界面改动，热更新生效，不用打包。

## 2026-12-21 对焦 + iPhone 镜头信息
- 打开摄像头后把 `getCapabilities()` 全量（focusMode/focusDistance/zoom/分辨率等）+ `getSettings()` 写 `debug.log`（[摄像头能力]），海康 USB 摄像头支不支持对焦、实际分辨率档位可查。
- 支持 `continuous` 默认连续自动对焦（界面有「自动对焦」按钮）；支持 `manual` 显示手动对焦滑杆；支持 `pointsOfInterest` 可点画面对焦（黄色标记）。都不支持显示「定焦（设备不支持对焦）」，日志记原因，不假装能对焦。
- 实际分辨率在预览下方实时显示（track.getSettings，native 帧更新）。
- iPhone helper 输出 position/deviceType/isVirtualDevice/constituentDevices/activeFormat（宽高/帧率，videoFieldOfView macOS不可用已删），界面写 [iPhone镜头信息] 到 debug.log，stream 模式 stderr DEVICE_INFO 也落盘。constituentDevices 为空 = 系统只给合成摄像头、不给具体镜头名。
- 界面改动热更新；native helper + main.js 改动需打包一次。

- 2026-12-21 修复：continuity-helper 删除 macOS 不可用的 videoFieldOfView/maxFov，真机 swiftc 报错消除，需重新打包。

- 2026-12-21 修复：continuity-helper 删除 macOS 不可用的 constituentDevices/isVirtualDevice（与 videoFieldOfView 同类），全文件审计其余 API 均为 macOS 可用，需重新打包。

## 2026-12-21 MP4 录制优先修复
- MP4 依次试 avc1.640028+mp4a.40.2、avc1.42E01E+mp4a.40.2、avc1+mp4a.40.2、h264+aac、video/mp4，全部失败才 WebM。
- 2K/奇数尺寸录 MP4 时经 canvas 缩到偶数且不超 1920x1080（预览不变），音频优先 48kHz；3 秒无数据自动换下一种。debug.log 记候选 mime、源分辨率/帧率、MP4 尺寸、音频采样率/声道和每次失败原因。界面热更新，不用打包。

## 2026-12-21 预览成功清旧错误
- 已连设备连接成功有画面却残留“打开摄像头失败”：adoptStream 只设预览中状态未清 error。新增 markPreviewSuccess 统一清旧错误；已有画面时迟到打开/枚举/原生失败只记日志不覆盖成功状态。单测13/13。

## 2026-12-21 MP4 可靠交付 + DJI 麦优先
- 真机日志确认：2K 摄像头麦 16000Hz 单声道，MP4 五种 mime 仍 Encoder initialization failed。MP4 尝试现把音频重采样到 48000Hz 再录。
- 若仍回退 WebM，停止后主进程用打包内 ffmpeg（@ffmpeg-installer，extraResources ffmpeg-bin）自动转 H.264+AAC MP4 到下载目录，成功删除临时 WebM，只交付 MP4；转码失败才保留 WebM 并明说。需打包一次（main/preload/package/recording-save.cjs）。
- 录制麦克风：先枚举，DJI/大疆/Wireless Mic Rx 接收器第一，摄像头/iPhone 同组麦只兜底，系统默认最后。候选、选择原因、实际来源、优先设备打开失败全写 debug.log；保存状态显示实际声音来源。

## 2026-12-21 录制低延迟修复
- 真机日志：2560×1440/30、Wireless Mic Rx 48kHz/2ch；四种 MP4 候选各 3 秒无数据逐个回退（丢 12 秒），canvas 缩放定时器在 WebM 录制期仍跑，叠加 2K VP9 软件编码，50 秒录制只剩 3 秒（75 帧）。
- 改为只录一次：原视频轨降到 1920×1080/30（停录恢复 2K），无 canvas、无音频重采样，VP8 优先、6Mbps，停录后 ffmpeg 用 h264_videotoolbox 硬件转 MP4（失败自动 libx264），只交付 MP4。日志新增「录制降载」「录制停止」（墙钟秒数/chunk/字节）。

## 2026-12-21 长录制生产力改造（50 分钟/1 小时）
- 旧实现 chunk 全堆渲染进程内存、停录整包 IPC 传主进程：6Mbps 一小时约 2.7GB，必爆内存/卡死，只适合 demo。
- 改流式落盘（recording-stream.cjs）：MediaRecorder 每 1 秒 chunk 经 IPC append+fsync 到 userData/recordings-recovery/*.part.webm，渲染进程只留队列；落盘跟不上（待写>8MB）自动 pause 编码、追上 resume，背压不丢帧。
- 断电/崩溃恢复：sidecar .json 记会话状态，每 chunk 已 fsync 最多丢最后 1 秒；下次启动扫描未完成录制，界面显示「恢复转 MP4（大小）/丢弃」。
- 界面新增录制文件大小、磁盘剩余（主进程 statfs 逐 chunk 回报）；剩余<2GB 提醒，<500MB 自动停止保住已录部分。停录后 ffmpeg 硬件转 MP4 只交付 MP4。
- 单测 18/18（3600 chunk 模拟 1 小时落盘、孤儿恢复/丢弃）。需打包一次（main/preload/recording-stream.cjs/package files），不打 DMG。真机 50 分钟实录未验证。

- 2026-12-21：修复开始录制 TypeError 误报（异步启动未等待）；录制状态在流式会话与编码器真正启动后才显示，落盘 chunk 捕获会话 id 防停录竞态。

## 2026-12-21 取消录制，只保留预览/直播检测
- 用户决定：摄像头只用于微信视频/视频会议等直播预览检测，不再录制视频。
- 界面删「开始录制视频/停止录制」按钮、未完成录制恢复条、录制时长/录制文件/磁盘剩余统计；停止预览状态不再报录制总时长。
- 录制代码保留（`RECORDING_ENABLED = false` 开关，改 true 可恢复入口），不删 recording-save.cjs/recording-stream.cjs。界面改动，热更新生效，不用打包。

## 2026-12-21 原生 AVFoundation 录制（不取消录制）
- 用户澄清：不是不想录，是录制做不好。录制入口恢复（RECORDING_ENABLED=true）。
- 真机证据：2026-12-21 20:43:41–20:44:44 墙钟 63 秒，MP4 四种 mime 各 3 秒无数据，VP9 软件编码 2K 画面，70,800,496 字节 WebM 转出 MP4 只有 2.998 秒/75 帧，画面卡住、无声、模糊。根因是 Chromium MediaRecorder 软件编码，不是摄像头不支持录制。
- 本地摄像头/iPhone 改原生录制：continuity-helper 新增 record 模式，AVFoundation 采集 + AVAssetWriter 硬件 H.264（VideoToolbox，1920×1080/30、12Mbps、关键帧 30）+ AAC 48kHz/160kbps 直接写 MP4 到下载目录，10 秒一个 fragment 边录边落盘，长录制不堆内存、崩溃最多丢最后一片，不再转码。
- 声音：界面按 DJI 接收器优先选麦标签，helper 按名字匹配 AVFoundation 音频设备；指定麦找不到直接报错并列出可用麦，绝不静默换摄像头麦。停录回报 frames/audioBuffers，音频缓冲为 0 界面明说警告。
- 录制期间 helper 回送 15fps JPEG 预览帧，界面画面不停；停录自动恢复原预览（USB 重新打开、iPhone 恢复原生预览）。磁盘剩余逐秒回报，<500MB 自动停录保已录部分。
- 网络监控画面仍走 MediaRecorder 回退。需打包一次（main/preload/helper/Info.plist 麦克风说明），只打 .app 不打 DMG。单测 20/20、vite build 过；VM 无 Electron 二进制渲染检查未跑，Swift 需真机 swiftc 编译验证。

- 2026-12-21 打包失败修复：原生录制 helper 用了 iOS 专属 `.inputPriority` 预设，macOS swiftc 直接 error（其余 deprecated 只是警告）。改 macOS 可用预设：1920×1080 用 `.hd1920x1080`，否则 `.high`/`.medium`；回退格式上限同步降到 1920×1080 与 writer 尺寸对齐。单测回归禁止 `.inputPriority`/`.builtInMicrophone` 再出现。
- 2026-12-21 修复录制 helper 退出 code=null：真机 debug.log 显示 NSInvalidArgumentException，2K USB 摄像头帧率范围是精确 1000000/30000030，硬设 activeVideoMin/MaxFrameDuration=1/30 不在范围内崩溃（SIGABRT，所以 code=null）。改用设备 videoSupportedFrameRateRanges 端点钳制目标时长；主进程退出日志/提示带 signal 和最后几行 helper 输出，不再只报 code=null。需重新打包。
- 2026-12-21 原生录制再审计：预览 JPEG 编码移出录制队列（独立队列+忙丢预览+缩960宽），不再堵 writer append 造成背压丢帧；RECORDING 改首帧真写入后才报（此前无帧也报录制中是假成功），带实际帧尺寸；录制中摄像头/麦克风断开、会话中断/运行时错误自动收尾 finishWriting 保已录部分并明说原因；早于会话起点的音频丢弃防音画错位，DONE 带 audioStartOffsetMs/丢帧数对账；1080p 格式优先非 MJPEG（少 CPU 解码）、尺寸强制偶数、session commit 后再钉一次 activeFormat；主进程对账 frames<秒数×15 或无音频或丢帧>10% 时界面警告。单测 23/23、vite build 过；Swift 真机编译/实录未验证，需打包一次（只 .app）。

## 苹果 API 官方引用（2026-12-21）
- 原生 helper 用的每个 AVFoundation API、官方文档链接、macOS 可用性、代码行号、踩过的不可用 API（inputPriority/constituentDevices/videoFieldOfView/isVirtualDevice/帧率硬设）官方依据，见 `~/workspace/your_files/CameraTool苹果API引用.md`。
- 规矩：写苹果原生 API 前先查 developer.apple.com 可用性并附引用；iOS 示例不直接搬 macOS；帧率/格式先读设备报告再设。
- 2026-12-21 数据目录统一：`~/Library/Application Support/CameraTool/`，日志 `logs/debug.log`，known-devices 在根目录。旧 `camera-check-v2`（界面写死）/`camera-tool`（Electron默认）一次性迁移合并，旧目录保留备份，marker 防重复。appId 不改保权限。主进程改动需打包一次。
- 2026-12-21 原生录制时间轴修复：USB 摄像头首帧 pts 与后续帧/音频不在同一时钟（真机跳 20964 秒致 writer failed、0 字节），音视频各自重定时间轴从 0 开始并吸收 pts 跳变，DONE 带 firstVideoRawPts/firstAudioRawPts/ptsJumps。单测 25/25，需打包一次真机实录验证。
- 2026-12-21 录制预览防冻结：预览帧回送与 writer 状态解耦（writer 失败也先发预览帧），writer 一失败 helper 立刻收尾退出、界面马上恢复预览并显示错误，不再冻住假录制；主进程 3 秒不退 kill 兜底。单测 26/26，需打包一次真机实录验证。

- 录制清晰度（2026-12-21）：按摄像头原生最高格式录（2K 摄像头录 2560x1440/20Mbps，不再降 1080），帧率范围须真含 30fps（此前录出 25fps），录制中预览升 1280 宽/JPEG 0.85（此前 960/0.72 拉伸糊），日志记录 formatSubtype/formatMaxFps。定焦摄像头（focusMode 空）软件无法对焦，清晰度还受距离/光线影响。
- 2026-12-21 helper SIGKILL 防护：运行中覆盖打包后包内 helper 一 exec 被系统 SIGKILL（零输出）。录制/枚举启动前 pickHelper 逐个探活（list 0），被杀自动换桌面源码 helper；全被杀明说先 Cmd+Q 完全退出再打开。打包前仍须 Cmd+Q 旧 App。

- 2026-12-21 录制修复：配置锁持有过 startRunning 防预设把 2K 格式改回 1080；writer 按首帧实际尺寸创建，尺寸对不上不再录制失败（-11800）。日志 RECORDING/DONE 含 chosenWidth/actualWidth 对账。

- 2026-12-21：修复苹果摄像头录完停止后预览卡住 fps=0（旧 helper 迟到 exit 误判断开）与 4:3 格式显示不全（录制优先 16:9，iPhone 1920x1080，USB 仍 2560x1440）。
