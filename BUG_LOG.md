# BUG_LOG

- 2026-12-20 新建：Electron+Vue3 摄像头检测。设备枚举前先 getUserMedia 请求权限，否则 enumerateDevices 拿不到设备名（标签为空、无法区分 iPhone/Action/USB）。
- 2026-12-20 帧率不信标称值：用 requestVideoFrameCallback 数真实视频帧算实测 fps，老环境回退 requestAnimationFrame。
- 2026-12-20 切换普通/圆形模式时 <video> 元素重建会断流：watch(mode) 把同一条 stream 重新挂到新元素并重绑帧率统计，不重新申请摄像头。
- 2026-12-20 macOS 权限：主进程启动 askForMediaAccess('video') + session 放行 media 权限；打包 extendInfo 写 NSCameraUsageDescription，缺了会被系统直接拒。
- 已知限制：期望分辨率是 ideal 请求，USB 摄像头可能只给低分辨率，界面显示实际值；设备被其他软件占用时打开失败，界面给出原因和重试路径。
- pack未先vite build导致空白页：pack改vite build && electron-builder。
- 三个App图标区分：摄像头绿镜头、QQ黄星、DJI蓝麦克风。未检测到摄像头时界面提示iPhone连接方法。
- 图标区分三App；摄像头打开即请求权限，下拉三类来源过滤，参数列设备名/前置后置/分辨率/帧率30/60/120。
- 界面严格按原型图：背景#f8fafc浅灰白不要绿色，黑色预览区圆角，蓝色请求权限+灰色刷新。权限askForMediaAccess在窗口前，entitlements摄像头。
- 镜像默认关（普通画面），不再默认镜像开。
- 请求权限/开始预览/停止/截图保存PNG 四个按钮放同一行（.actions nowrap）。
- 去掉「未获得摄像头」提示文案。
- 权限弹框一闪而过：启动时不再 askForMediaAccess/getUserMedia 自动探测，改为点「请求权限」按钮经 IPC camera:request-permission 调主进程 askForMediaAccess('video') 弹系统框，再 getUserMedia 枚举；mac hardenedRuntime=true 使 entitlements（com.apple.security.device.camera）生效，NSCameraUsageDescription 已配置。
- 2026-12-20 点「请求权限」静默无反应（本次修复）：IPC 链本身没断（preload `requestPermission` → `camera:request-permission` → main `askForMediaAccess` 名字一致），根因在渲染层吞结果——`requestPermission()` 用 `catch {}` 吞异常且丢弃返回值，`refreshDevices()` 里 `getUserMedia` 一失败（无设备 `NotFoundError` / 被拒绝 `NotAllowedError` / 被占用 `NotReadableError`）就把 status/error 清空返回，按钮也没有请求中状态，所以 Mac mini 没接摄像头时点击看起来毫无反应。修复：按钮进「请求中…」禁用态，状态行常显并区分正在请求/已获得/被拒绝（系统设置隐私与安全性>摄像头，或 `tccutil reset Camera com.guoyuan.camera-check`）/未检测到摄像头请先连接/已授权但当前类别无设备；主进程 IPC 改返回 `{granted,status,platform,error?}` 并在请求前 show/focus 窗口，启动时用 `camera:permission` 查状态只枚举不弹窗。页面顶部写清顺序：先连接（iPhone/iPad 连续互通同 Apple ID、蓝牙 Wi-Fi 开、靠近 Mac、锁屏；USB 插上；大疆 USB 连 Mac 选网络摄像头模式），Mac 识别到后再请求权限/刷新设备，无设备时请求权限也拿不到画面。新增「刷新设备」按钮真重新枚举，`devicechange` 自动枚举刷新（不弹窗、预览中不探测抢占），切类别不再触发 getUserMedia 探测，选中项同步到当前类别，设备断开（track onended）有提示；参数行常显设备名/前置后置/实际分辨率/请求帧率 30/60/120/实际帧率/标称帧率，圆形头像大小可调与透明 PNG 截图保留，镜像默认关，四按钮一行，背景 #f8fafc。package.json 的 NSCameraUsageDescription、hardenedRuntime、entitlements 摄像头权限原本齐全，未改。
- 2026-12-20 Invalid media type（复查补漏）：Electron `systemPreferences.askForMediaAccess` 与 `getMediaAccessStatus` 的参数只认 'camera'/'microphone'/'screen'，不认 'video'。上一版只把 askForMediaAccess 改成 'camera'，main.js 里三处 `getMediaAccessStatus('video')`（请求后查状态、catch 里查状态、camera:permission 查状态）仍会抛 Invalid media type，且 catch 里再抛会让 IPC 直接 reject、界面再次报同一错误。本次三处全改 'camera'，node --check 通过。同步到桌面 ~/Desktop/camera-check/main.js 后再打包。
- 2026-12-20 界面去冗余：删状态提示文字框、摄像头列表区及列表下连接说明、圆形模式提示；刷新设备按钮移到操作行，设备改顶部下拉选择。参数（设备名/前置后置/实际分辨率/请求帧率/实际帧率/标称帧率）改只读输入框样式，未识别到留空，不再显示「—」或「前置/未知」。已获得权限后按钮显示「已获得权限」并禁用，不再重复弹框；权限被拒绝仍在错误行提示。新增「开始录制视频」：预览中用 MediaRecorder 录制，按钮显示停止录制与秒数，停止后自动下载保存（优先 MP4，不支持则 WebM），点「停止」预览也会先结束并保存录制。顶部提示改 iPhone 首次数据线连接点信任、横放锁屏，连上后可无线连接。vite build 通过。
- 2026-12-20 加第二个页签「iPhone 互联」：专门检测 iPhone 摄像头，写清首次数据线连接点信任（没弹信任提示时解锁拔线重插）、横放锁屏、之后无线；「检测 iPhone」显示刷到了什么（设备名+前置/后置），「显示前置/后置画面」按 facingMode 请求并报告实际是哪一面，连续互通只暴露后置时明说切不到，不假装。预览区两页签共用，切页不断流。「已获得权限」按钮改可点击重新请求（系统已授权时不会再弹框，界面明说）。刷新设备每次显示刷新结果一行：时间+刷到几个+设备名，没刷到也明说。vite build 通过。
- 2026-12-20 iPhone 连续互通一闪断开：根因是请求权限/刷新时 getUserMedia 探测流拿到后立刻 stop，连续互通随即断开连接（手机闪「已连接/已断开」），之后再打开也调不到画面。修复：探测流不再停，直接 adoptStream 挂到预览区保持活着；探测打开的不是 iPhone 但检测到 iPhone 时，先打开 iPhone 成功再停探测流自动预览 iPhone，打开失败保留探测流不闪断。已在预览同一台时「开始预览」/「显示前置/后置」/重新请求权限都不停流重开。已授权时启动、刷新、devicechange 检测到 iPhone 自动开始预览（iPhone 页/苹果类别/插拔事件，避免选 USB/大疆时被抢）。vite build 通过（10 modules）；真机连续互通需 Mac 打包验证。
- 2026-12-20 预览全屏 + iPhone互联按钮改名 + 检测真枚举：预览区下方加「全屏预览/退出全屏」按钮，对 stage 预览区 requestFullscreen（普通/圆形模式都可用，全屏时普通画面 object-fit:contain 完整显示，fullscreenchange 同步按钮文案，失败明说）。iPhone互联页按钮改「前置摄像头」「后置摄像头」「停止」（去掉「显示…画面」说法）。「检测 iPhone」改真枚举：点击时实调 enumerateDevices 重新枚举并报告时间/刷到几个苹果摄像头/设备名/前置后置，没刷到报告系统 videoinput 总数与下一步；未授权或设备名为空时才探测授权后重新枚举，不靠缓存列表假装检测。
- 2026-12-20 删「iPhone 互联」页签及检测/前置/后置代码：连续互通只暴露一个合成摄像头（通常后置），前置调不了，页签无意义。摄像头来源改四类下拉 Apple产品/相机/USB摄像头/监控摄像头（按系统设备名归类：Apple 关键词、相机品牌/DJI、海康/萤石/小米/监控等，其余 USB），来源右边「型号」只读框显示读取到的设备名原文、未读到留空；删设备下拉、帧率与期望分辨率选项，打开时不设期望约束。参数行只留实际分辨率、实际帧率（实测），删设备名/前置后置/请求帧率/标称帧率。全屏改预览框右下角图标（四角箭头 SVG，普通/圆形模式都有，未预览也可点，全屏时变退出图标），删下方「全屏预览」按钮。探测流保持活着不闪断的逻辑保留。
- 2026-12-20 型号框默认写刷新结果 + 全屏图标无摄像头也能点：型号框不再留空——读到设备写具体型号（系统设备名原文），没读到默认写「时:分:秒 刷新结果：没有获取到任何摄像头」（当前来源无设备时标注来源，不拿别的来源型号充数）；启动枚举、刷新设备、请求权限、devicechange、切换来源都更新该结果，删下方单独的刷新结果一行，统一写进型号框。全屏图标确认无 disabled、未预览/没读到摄像头也能点：按钮加 type=button、z-index 提高、占位文字与图标 SVG 不拦截点击，预览区全屏被拒时退到整页全屏，不能点了没效果。vite build 通过（10 modules）；真机全屏与设备型号显示需 Mac 打包验证。
- 2026-12-20 预览窗口可拖动改尺寸 + 窗口模式：预览区上方加拖动条，按住可拖动整个预览（transform 偏移），预览框右下角手柄拖动改宽高（最小 280×180，普通/圆形模式都有），「复位」恢复默认尺寸位置。新增「窗口模式」按钮：预览占满应用窗口（页面放开 max-width、预览高度按视口算），主进程经 IPC window:window-mode 把应用窗口 setBounds 到屏幕 workArea（已扣除顶部菜单栏和底部 Dock，不遮挡），再点恢复进入前的窗口 bounds；全屏图标保留。全屏/窗口模式下禁用拖动改尺寸。vite build 通过（10 modules），node --check main/preload 通过；真机拖动与窗口贴合需 Mac 打包验证。

## 2026-12-20 型号框/开始预览/独立窗口
- 型号框改显式同步：刷新/请求权限/切换来源/开始预览后都写入，读到写真实型号，没读到写「没有获取到任何摄像头」，不留空。
- 状态行恢复显示，开始预览点击必有反应（正在打开/已在预览/无设备原因）。
- 没摄像头也能拖动、改尺寸、全屏；全屏按钮与改尺寸手柄错开不互相遮挡。
- 新增拖出独立窗口：预览移到独立小窗，主窗停流释放摄像头，关独立窗后主窗可重新预览。

- 2026-12-20 型号/权限按钮/独立窗口/全屏再改：型号框只写真实型号（系统设备名原文）或「没有获取到任何设备」，删时间与「刷新结果：」前缀，无权限占位名（摄像头 1）不冒充型号；删「刷新设备」按钮（主窗+独立窗，插拔 devicechange 仍自动枚举，获取权限/开始预览仍重新检测，界面文案不再提刷新按钮）；「已获得权限（点击重新请求）」改四个字「获取权限」，下方长状态文本框改只读文本框只显示「时:分:秒 已发送请求」，每次点击更新秒数，无设备/被占用/类别无设备等失败原因改走错误行保证点击有可见反应；独立窗口删画面下方文字段落及型号/实际分辨率/实际帧率，只留画面、全屏图标、开始/停止；全屏未预览点了没效果改走主进程原生全屏 IPC window:toggle-fullscreen（对发请求的窗口 setFullScreen，主窗/独立窗都行，enter/leave-full-screen 同步图标，Esc 退出也同步），预览区加 is-fullscreen 布局占满屏幕，网页 requestFullscreen 只作无 IPC 时回退。
- 2026-12-20 独立窗口删开始预览/停止：独立窗只留画面+全屏图标，画面占满窗口。主窗四按钮（开始预览/停止/开始录制/截图保存PNG）经 IPC window:popout-control 转发控制独立窗（窗口模式/独立窗都由主窗控制），独立窗经 window:popout-state 回报运行/录制状态同步主窗按钮可用状态与录制文案；独立窗关闭清状态。vite build 验证见本次汇报。
- 2026-12-20 全屏只显示画面 + 圆形头像随时可切：全屏时预览区还预留 175px 显示下方实际分辨率/实际帧率输入框和普通画面/圆形头像/镜像按钮。修复：全屏（原生 is-fullscreen 与网页 :fullscreen）画面占满 100vh，隐藏拖动条、实际分辨率/实际帧率、普通/圆形/镜像一行和改尺寸手柄，只留画面+全屏图标，圆形模式全屏时圆直径按 min(100vh,100vw) 占满。普通/圆形、镜像、头像大小按钮永不禁用，没读到摄像头、未预览、窗口模式都能切（无流时显示圆形占位）；独立窗口打开时主窗切换经 window:popout-control 的 display 命令同步到独立窗，拖出时也把当前模式/镜像/头像大小经 query 带过去，独立窗补圆形渲染。vite build 通过（10 modules），node --check main/preload 通过；真机全屏需 Mac 打包验证。
- 2026-12-20 主窗全屏上半画面下半黑：根因是预览框内联样式 height:stageH(默认340px) 优先级高于全屏 CSS 的 height:100vh，全屏后画面框仍只有 340px 高，下半露出黑色 stage 背景（独立窗口无内联高度所以正常）。修复：全屏时不再写内联 height/minHeight，全屏 CSS 改 height/min-height:100vh!important 兜底，视频 object-fit 改 cover 占满全屏不留黑边。vite build 通过（10 modules）；真机全屏需 Mac 打包验证。
- 2026-12-20 删除主窗内预览拖动与改尺寸：按用户要求删「按住拖动」移动预览区、右下角拖动改尺寸手柄及「复位」按钮（主窗内拖不出主窗口、无意义，尺寸靠拖出的独立窗口调整）。预览条改普通工具条，只保留「拖出独立窗口」和「窗口模式」按钮；删 stageW/stageH/stageX/stageY/dragState 及拖动/改尺寸函数，预览框恢复固定高度（普通 340px、圆形 min-height 340px），全屏/窗口模式布局不变。vite build 验证见本次汇报。
- 2026-12-20 主窗全屏仍下半黑+露两个 input（彻底修复）：真根因是全屏 CSS 选择器写错——`.stage.is-fullscreen .stage.is-fullscreen .frame` 是不可能命中的后代选择器，画面框从未被全屏规则拉高，仍是固定 340px；同一条规则还把 `.stats`/`.mode-bar` 设成 height:100vh 而非隐藏，且工具条类名已改 preview-bar、旧规则写的是 drag-bar，所以实际分辨率/实际帧率两个 input 和普通/圆形/镜像按钮全露在画面下方（:fullscreen 回退规则同病）。修复三层：①模板层全屏时 v-if 直接移除 preview-bar/stats/mode-bar，page 加 is-fullscreen 类；②CSS 层 .page.is-fullscreen 隐藏 stage 外一切子元素，stage 内三组控件 display:none!important 兜底；③画面框/圆形区宽高钉死 100vw/100dvh!important（不依赖父级高度），video object-fit:cover，html/body/#app height:100%。独立窗口全屏同步钉死 100vw/100dvh。vite build 验证见本次汇报；真机全屏需 Mac 打包验证。
- 2026-12-20 按来源判断打开摄像头（本次）：此前「获取权限/开始预览」用无 deviceId 的 getUserMedia 拿默认摄像头，打开后还自动把来源类别切成那台设备的类别——选 Apple产品也可能打开 USB 摄像头充数，iPhone 放在 Mac 旁边系统没识别到互联摄像头时只会报没设备、不会等它出现。修复：新增 openByCategory 按来源判断——Apple 只认 iPhone/iPad 互联摄像头，系统没识别到就轮询等 10 秒、出现自动打开，超时明说系统识别到了什么、绝不打开别的摄像头；相机/USB 只枚举并打开该类有线设备；监控先找有线监控设备，没有就连局域网画面。未授权时设备名为空无法归类，逐台按 deviceId 打开核对真实设备名，属于当前来源才保留预览、不属于立刻停掉试下一台。adoptStream 不再自动切类别；切来源先停旧画面并作废 Apple 等待。
- 2026-12-20 监控摄像头走局域网（本次）：选「监控摄像头」出现画面地址框+「扫描局域网」+「连接网络摄像头」。地址支持 MJPEG/快照图（<img>，快照定时刷新）和 MP4/WebM（<video>），可带账号密码 http://账号:密码@IP/路径；RTSP 明说本窗口播不了、要用摄像头 HTTP 画面地址，不假装能连。扫描由主进程 camera:scan-lan 对本机网段探 80/8080/554/8000/37777/8899 端口，只列活着的 IP:端口、点选填入地址，不尝试登录。网络画面支持普通/圆形/镜像/全屏/独立窗口（地址经 query 带过去），截图跨域被拒时明说，录制走 canvas captureStream；MJPEG 测不了真实帧率时帧率框留空不编数。vite build 通过（10 modules），产物含新文案；真机 iPhone 互联识别与局域网监控画面需 Mac 打包验证。

- 2026-12-20 Apple 来源改持续监测（本次）：此前只等 10 秒就放弃，用户无法知道 iPhone 到底识别上没有、断了怎么办。根因是 iPhone 互联无线连接，Mac 识别与否只能看系统摄像头列表里有没有 iPhone 设备名。修复：选 Apple 来源/启动即每秒 enumerateDevices 持续监测，新增监测行（绿点=已识别到并显示设备名，红点=未识别并显示已持续监测秒数，黄点=未授权确认不了），状态行同步写明系统当前识别到了什么；点「获取权限/开始预览」后识别到自动打开，track onended 或设备从列表消失判定断开并自动重新计时重等、重新识别自动打开；点「停止」/切来源/拖出独立窗口才结束监测。无权限逐台核对真实名字只核对一次（appleProbedIds），避免每秒重复打开错来源摄像头。vite build 通过（10 modules），产物含新监测文案；真机 iPhone 识别/断开重连需 Mac 打包验证。
- 2026-12-20 Apple 来源连接状态+具体步骤：此前只有监测行和笼统提示，用户不知道到底连上没、怎么连（苹果无蓝牙式连接显示，USB 连也不显示）。修复：选 Apple 显示连接状态面板（绿/红/黄点+已等秒数+每秒实时查+最近查时间）和五步具体路径（iPhone 设置→通用→隔空播放与连续互通→连续互通相机；Mac 系统设置→通用→隔空投送与连续互通→连续互通相机；同 Apple ID 双重认证、蓝牙/Wi-Fi、关热点共享；USB 信任/允许配件连接；仍红重启）。CONNECT_HINT 同步具体路径，顶部说明改指向下方状态面板。
- 2026-12-20 删 Apple 连接状态监测行和五步框（用户要求）：删 apple-panel 模板（绿/红/黄点连接状态、已持续监测秒数、最近查时间、五条连接步骤）及对应 CSS，删 appleWaitSeconds/appleDeviceLabel/appleLastCheck，顶部说明和 CONNECT_HINT.apple 改一句短提示，状态行不再报持续监测秒数（只报未识别到/已识别/已断开/预览中）。后台每秒查系统列表、识别到自动打开、断开自动重等的逻辑保留。
- 2026-12-20 补连续互通相机 Info.plist 键：查 package.json 的 build.mac.extendInfo 只有 NSCameraUsageDescription，缺 NSCameraUseContinuityCameraDeviceType。已补 `true`，打包后写入 App 的 Info.plist，声明使用连续互通相机设备类型；此前缺键可能是 iPhone 在旁边、FaceTime/Photo Booth 与本 App 都识别不到连续互通摄像头的原因之一（系统层是否宣告仍需真机重新打包后验证，不能只凭补键断定已修好）。
- 2026-12-20 补键只补了主 App、漏了 Helper（本次纠正）：上一条只在 package.json 的 build.mac.extendInfo 加了 NSCameraUseContinuityCameraDeviceType。核对 electron-builder 源码（app-builder-lib/out/electron/electronMac.js）确认 extendInfo 只 Object.assign 到主 App 的 appPlist，Helper 的 plist 只改名字/包名/版本，不带这个键；而 Chromium 视频采集走 Helper（Plugin）进程，公开 A/B 实测（Obsidian/Electron）显示主 App + Helper 都缺键时连续互通相机枚举得到却零帧、补齐 Helper 后立刻有画面。修复：新增 build/after-pack.cjs 并在 package.json build.afterPack 挂上，打包后递归找 .app 内全部 Info.plist（主 App + 每个 Helper），缺键插入、false 改 true、写后逐个校验，日志打印写入个数；非 darwin 直接跳过。已用假 .app 结构实测：3 个 plist、改动 2 个（缺键插入 + false 改 true），二次运行改动 0（幂等）；node --check、package.json JSON 校验、vite build（10 modules）通过。未验证：Mac 真机重新打包后 Helper plist 是否带键、iPhone 是否出现；且用户已确认 Photo Booth 里也没有 iPhone，系统层宣告问题（连续互通相机开关/USB 信任/同 Apple ID）需另行排查，补键不保证单独解决。

- 2026-12-21 iPhone 互联仍不出现：加 debug 模式逐轮打印变量，区分系统没枚举到（raw/list 无 apple）与权限/自动打开逻辑问题。

- 2026-12-21 原生 AVFoundation 连续互通（debug 实测后）：debug.log 316 行全为 raw=0/list=[]/permissionState=granted/target=null，且打包 App 主 Info.plist 与 Helper (Plugin) Info.plist 均已有 NSCameraUseContinuityCameraDeviceType=true——不是 Vue 判断/权限问题，是 Chromium enumerateDevices 不枚举连续互通相机。按 Apple 手册新增 native/continuity-helper.swift：DiscoverySession deviceTypes=[.continuityCamera,.external,.builtInWideAngleCamera] 枚举（isContinuityCamera 判定），stream 模式 AVCaptureSession+VideoDataOutput 输出 JPEG 帧，主进程解析转发渲染层预览/截图。打包先跑 scripts/build-native.sh 用 swiftc 编译 helper 并经 extraResources 打进 App；无 swiftc 明确报错。界面热更新：优先加载 ~/Desktop/camera-check/dist，变化自动刷新（主进程改动仍需打包）。点 X 只关窗口不退出，Dock 点击 activate 重开。

## 2026-12-21 点 X 不退出
- macOS 点窗口 X 只关窗口、不退出 App，点 Dock 图标经 activate 重开/唤回窗口；真正退出走 Cmd+Q 或 Dock 右键退出。主进程改动，需重新打包一次后生效，界面热更新机制不变。

## 2026-12-21 iPhone 连续互通仍无画面（debug.log 原生枚举为空）
- 实测：debug.log 635 行，Chromium raw=0；原生 helper 每轮 `ok=true, auth=3（已授权）, devices=[]`。主 App Info.plist 的 NSCameraUseContinuityCameraDeviceType=true 在，helper 二进制也在 Resources/native/。
- 根因一：helper 每秒新起进程、创建 DiscoverySession 后瞬间读 devices 就退出。连续互通发现是异步的，iPhone 需被蓝牙/Wi-Fi 唤醒后才宣告，瞬间读必然为空。改：保留 session 跑 RunLoop 最长等 6 秒（video+muxed 两会话、wasConnected 通知计数），找到连续互通设备立即返回；main.js 在途查询复用同一 Promise，界面每秒轮询不再打断发现。
- 根因二：helper 是裸二进制、没有自己的 Info.plist，opt-in key 对它不可见。改：新增 native/Info.plist，build-native.sh 链接时 `-sectcreate __TEXT __info_plist` 嵌入，并 ad-hoc 签名带摄像头 entitlement。
- debug 新增证据字段：optIn / bundleId / waitedMs / connectedEvents / defaultContinuity，下次看 debug.log 即可判定 opt-in 是否生效、等了多久、有没有连接事件。
- 未验证：需在 Mac 打包后真机看 native枚举行。若 optIn=true、waitedMs≈6000、connectedEvents=0、devices 仍空，则是系统层 iPhone 未宣告（连续互通相机开关/USB 信任/同 Apple ID），代码层已无可改。

## 2026-12-21 USB 2K 摄像头实际只有 640
- 实测：USB 摄像头标称 2K，实际分辨率显示 640。
- 根因：videoConstraints 只写 deviceId exact，不带 width/height；Chromium 无分辨率约束时按默认 640×480 协商，与设备能力无关。旧注释「不设期望分辨率、只报实际」正是坑：不请求最高档，实际就永远是默认档。
- 修复：请求带 width/height ideal 3840×2160、不约束帧率；adoptStream 打开后 getCapabilities 核对上限并 applyConstraints 升到最高档（exact 失败退 ideal、再失败保留流并写 debug）。覆盖 openDevice 与未授权探测流直接 adopt 两条路径。
- 未验证：真机 2K USB 摄像头重新开始预览后实际分辨率是否到 2560×1440（取决于设备/驱动模式表与 USB 带宽，USB2.0 口可能只给 2K 低帧率或降档），看实际分辨率框与 debug「分辨率能力」行。
## 2026-12-21 独立窗口接口未加载/全屏无反应/切来源按钮失效
- 实测：独立窗口报「接口未加载，请重启 App」，全屏点击没反应，切换摄像头来源后按钮像没绑定。桌面 App asar 268,861,240B，dist 内含 dmg/mac-arm64。
- 根因：①vite 与 electron-builder 同用 dist 输出，files `dist/**` 把 builder 正在生成的 mac-arm64 .app 递归打进 asar，包膨胀且 preload/main 不可靠；②点 X 不退出、打包后 open 只唤回旧进程，新界面（热更新）跑在旧 main/preload 上，api.popout/toggleFullscreen 缺失；③切来源不复位 starting/requesting，旧打开未完成时按钮一直 disabled（事件没丢，是禁用态卡死），且旧流可能串台 adopt。
- 修复：vite outDir=renderer-dist、builder directories.output=release、files=renderer-dist/**、主进程热更新/打包内路径改 renderer-dist、优先桌面源码 preload；切来源 openSeq 作废旧打开+复位忙碌标志+非 Apple 立即刷新枚举；全屏 fallback 预览区 requestFullscreen；失败文案带 api keys 与 Cmd+Q 提示；debug 记录 apiVersion/keys。
- 验证：node --check main/preload、vite build 通过，产物含新文案。未验证：真机打包（release）后 Cmd+Q 重开，独立窗口/全屏/切来源按钮实测；asar 应回落到 MB 级。

## 2026-12-21 iPhone 无连接提示、流一秒中断
- 现象：昨晚有线连接 iPhone 有 Mac 连接提示、视频流约一秒中断；今天 iPhone 连提示都没有。
- debug.log 实测（00:26–00:32）：native枚举 optIn=true、auth=3、waitedMs≈6100、connectedEvents=0、defaultContinuity=""，devices 只有 2K USB Camera。iPhone 根本没宣告，不是权限/判断问题。
- 根因一：helper 每约 7 秒新起进程、DiscoverySession 等 6 秒就退出，会话反复拆建，iPhone 还没被唤醒宣告会话就没了。修复：helper 新增 watch 长驻模式（KVO devices + wasConnected/wasDisconnected 通知 + 5 秒心跳 JSON），主进程常驻该进程缓存最新快照，native:list 不再新起进程。
- 根因二：stream 模式发现会话在 waitDevices 返回后被释放，连续互通设备可能被系统回收，表现为流约一秒中断。修复：stream 全程保留发现会话；监听 wasInterrupted/interruptionEnded/runtimeError/wasDisconnected 并写 stderr，中断结束/运行时错误自动 startRunning 恢复（最多 5 次）；preset .high 不可用退 .medium。
- 系统层：Apple 官方说明在 iPhone 上点过「断开连接」后，要用 USB 线重新连接才能把 iPhone 加回来，无线不会自己回来；界面未识别状态已加此提示。Mac mini 无内置摄像头且插着 USB 摄像头时无线自动切换条件更苛刻，优先有线。
- 未验证：真机打包后 iPhone 是否宣告、提示是否出现、流是否稳定。含原生 helper + 主进程改动，需打包一次且先 Cmd+Q 退出旧进程。

- 2026-12-21 构建目录防递归膨胀（全 App 统一）：vite（界面构建，类似 webpack 的打包器）输出只用 `renderer-dist/`，electron-builder（把 Electron 打成 .app/.dmg）输出只用 `release/`，`build.files` 只收 `renderer-dist/**` 并明确排除 `!dist/**`、`!release/**`。原理：两者若同用 `dist/` 且 files 含 `dist/**`，builder 生成 `dist/mac-arm64/*.app` 的同时会把这个半成品 .app 当普通文件塞进 app.asar，下一轮再把上一轮的塞进去，体积滚雪球（摄像头实测 asar 268MB），还会损坏 preload/main。打包命令相应改为 `cp -R release/mac*/*.app ~/Desktop/`。旧 `dist/` 只是历史打包产物，不再使用，可移废纸篓。

## 2026-12-21 独立窗口全屏关闭后主预览中断 + 无打开计时
- 现象：预览拖出独立窗口、全屏后关闭独立窗口，原来主预览窗口不显示画面，相机直接中断；开始预览拿到画面后没有计时，点停止也不统计录制/打开相机多久。
- 根因：popoutPreview 为把摄像头让给独立窗在主窗 stopStream()，而 onPopoutClosed 只清状态+refreshDevices 枚举、从不重新打开，主窗流停了没人接回来。计时只有录制秒数（按钮上），没有相机打开时长，独立窗录制秒数也不回报主窗。
- 修复：拖出时记下 wasRunning/来源/选中设备/局域网地址，关独立窗后 resumeAfterPopoutClosed 自动恢复主窗预览（350ms 后首试、之后每 700ms 重试共 6 次，Apple 走 startAppleWatch+pollApple 自动打开，恢复失败明说并结束统计）；主窗点过「停止」（popoutStoppedByUser）则不自动恢复。新增打开相机计时 session：running/独立窗回报 running 时开始，拖出与关窗恢复不清零，点停止/切来源/设备断开结束，状态行报「打开相机 HH:MM:SS，录制共 HH:MM:SS」，参数行加打开相机时长/录制时长两框实时显示；录制计时改时间戳计算，独立窗经 popout-state 回报 recordSeconds/cameraSeconds，录制结束/关窗时计入总时长不重复计。
- 验证：node --check main/preload、vite build 通过，产物含打开相机时长/录制时长/主窗口预览已恢复文案。未验证：真机拖出→全屏→关窗后主窗画面是否自动回来（USB 设备释放时序、iPhone 宣告）、关窗时正在录制的录制文件是否完整落盘、计时数字与实际是否对得上。

## 2026-12-21 连接回执 + 手动选相机（体验增强）
- 诉求：①连 iPhone 时不知道「发出去对方回没回」，想要一个明确的连接成功回执；②像 FaceTime 一样能手动选读哪台摄像头（海康 USB 插上会抢默认，用户无法手动切到 iPhone）。
- 实现（src/App.vue，纯前端 + 复用已有 native helper 数据）：
  1. 新增 nativeDevices（存 native:list 枚举到的完整设备列表，含 modelID/isContinuity/isConnected）、nativeConnected（连接回执）、selectedNativeId（下拉框选中项）。
  2. pollApple 里把 native 枚举结果存进 nativeDevices；检测到 isContinuity 设备时写 nativeConnected（label/modelID/uniqueID），未检测到时清空。
  3. 模板 Apple 来源下加「连接回执」卡片：nativeConnected 有值时绿底显示「✅ iPhone 已连接成功 + 设备名/型号/唯一标识」，无值时灰底显示「等待 iPhone 连接… + 横放锁屏后置朝上靠近 Mac」提示。
  4. 加「手动选择摄像头」下拉框：列出 native 枚举到的全部设备（连续互通标 📱[连续互通]、普通摄像头标 📷，带 modelID），选中后 selectNativeDevice 分流——连续互通走 startNative（原生 AVFoundation 取帧），普通摄像头回到 WebRTC openDevice。
- 验证：vite build 通过（10 modules）。未验证：真机下拉框切换海康 USB ↔ iPhone 的画面是否正常、回执卡片在断开后是否及时变灰。

## 2026-12-21 连接回执状态错误 + 手动选相机被抢回（修复）
- 问题1（连接状态检测错误）：用户点「停止」或手机点「暂停/断开」后，App 仍显示「iPhone 已连接成功」不变。根因：nativeConnected 只看 isContinuity（设备存在）不看 isConnected（在线状态），且点停止后 pollApple 每秒仍在跑又写回已连接。修复：nativeConnected 改为基于 ndev.isConnected 判断（断开→null→界面变灰）；stopStream(manual) 清 nativeConnected+manualNativeId；onNativeExit 清回执；onCategoryChange 清回执+手动模式。
- 问题2（手动选海康只显示一秒又跳回 iPhone）：用户手动选海康 USB 后，pollApple 每秒跑发现 Apple 来源下无 apple 目标就走 native 分支 find(isContinuity) 找到 iPhone 又 startNative 抢回。根因：手动选择与 appleAutoOpen 自动打开冲突。修复：新增 manualNativeId 手动模式标志，selectNativeDevice 选中即设 manualNativeId；pollApple 里 manualNativeId 非空时跳过自动抢开，只更新回执/状态。
- 问题3（前置摄像头切换）：实测确认 macOS 上连续互通相机 position 恒为 unspecified(0)、constituentDevices/isVirtualDevice 在 macOS 编译不可用（unavailable in macOS）、8 个 format 全为后置（最高 1920x1440）无任何前置 format/朝向标识。结论：苹果未向第三方开放 macOS 连续互通相机的前置切换 API（FaceTime 切前置用苹果私有 API），非代码 bug、无法程序化实现。

## 2026-12-21 历史记录一键重连（新功能）
- 诉求：已连过的设备（iPhone 连续互通 / 海康 USB），下次点历史记录直接连，不用再手动选。
- 实现（src/App.vue，纯前端 + localStorage 持久化）：
  1. 新增 deviceHistory ref + loadHistory/saveHistory（localStorage 键 camera-check-history，最多 20 条按时间倒序）。
  2. recordHistory(dev)：按 uniqueID 去重，最新排前；startNative 成功、selectNativeDevice 打开普通摄像头成功时调用。
  3. reconnectHistory(item)：一键重连——连续互通走原生（先查 nativeDevices，找不到再 nativeList，仍未宣告则提示「横放锁屏靠近 Mac」），普通摄像头走 WebRTC（按 label 匹配 deviceId）；点重连同时设 manualNativeId 进入手动模式防自动抢开。
  4. 模板 Apple 来源下加「已连过的设备（一键重连）」按钮行，onMounted 时 loadHistory。
- 验证：vite build 通过。未验证：真机断开后点历史重连是否稳定、历史持久化跨重启是否生效。

## 2026-12-21 来源/型号对不上感 + 手动选择与已连过设备重复
- 现象：用户问来源与型号是不是不是一一对应、手动选择相机与已连过的设备是不是重复，要求型号框缩短、已连过设备挪到型号旁一键连接，设备少直接平铺、多了再用列表。
- 根因：来源只是类别过滤、型号是该类别当前设备的真实名字，本就不是预绑一对一；桌面版刚加了「手动选择摄像头（2台）」下拉和「已连过的设备（一键重连）」两处，功能重复且都挤在 Apple 来源下方的连接回执区。另 syncModel 选中项未校验类别，存在型号框串到别的类别名字的可能。
- 修复：syncModel 型号只认当前类别的预览/选中设备；删手动选择下拉、其 selectNativeDevice/manualNativeId 逻辑与下方已连过行（连接回执保留），删残留样式与「选一个」文案；已连过兼容旧 camera-check-history 记录合并显示；型号框 flex 0 1 280px；新增 knownDevices（localStorage knownCameras，上限 10 台）记录系统识别到/成功预览的设备，型号旁显示「已连过的设备（N台）」，≤4 台平铺按钮、≥5 台下拉；connectKnown 切来源+请求权限+锁定 preferredKnown 只连这一台（Apple 轮询/原生枚举、相机/USB、监控有线都认锁定），设备不在时明说并在插上/宣告后自动连（devicechange 枚举/Apple watch），手动切来源或点停止解除锁定。
- 验证：vite build 通过；Electron 离屏 mock 截图 camera-known-devices-1120.png，DOM 核对已连过的设备（2台）两按钮、型号框宽 280px、无手动列表（mock 种子数据仅截图用，未进 App）。未验证：真机热刷新后已连过设备是否出现（需系统先识别到带名字的设备或成功预览一次）、点按钮一键连接 iPhone/USB 实测。

## 2026-12-21 已连设备无删除入口 + 2K USB Camera 出现带编号重复条
- 现象：已连过的设备删不掉；同一台 USB 摄像头出现「2K USB Camera」和带「(2bdf:028a)」后缀两条，用户问区别、为何要显示编号串。
- 根因：Chromium enumerateDevices/track.label 给 USB 设备名附厂商:产品编号后缀（2bdf=厂商、028a=产品），原生枚举 localizedName 不带；knownDevices 按原始 label 去重，两边记成两条，型号框/状态行也带后缀。
- 修复：cleanLabel/parseUsbIds 清洗显示名、编号存 vendorId/productId+rawLabel 后台保留；枚举/探测/adopt/remember/loadKnown 全链路清洗，loadKnown 合并旧重复条并保留各标识；preferredIn 匹配 deviceId→厂商+产品编号→干净名字，connectKnown 带齐标识；adopt 优先枚举干净名（实测 mock 抓到 track.label 为不透明标识会盖掉设备名并生成乱码记录），首帧未出等 loadedmetadata 再 play。已连按钮加 hover/focus 叉号 removeKnown + knownCamerasIgnored 忽略名单（自动枚举不记回、成功预览恢复），删记录不清当前画面。
- 验证：vite build 通过；Electron 离屏 mock 种子含带后缀+不带后缀+iPhone，DOM 核对合并为 2 台、标签无编号、真实鼠标 hover 叉号 opacity=1（截图 camera-known-delete-hover-1120.png）；mock 枚举 label 带后缀且 deviceId 与存储不一致时点已连设备，靠厂商+产品编号匹配打开，getUserMedia 带 exact 新 deviceId，video 1280×720 有画面、型号框「2K USB Camera」、存储保留 vendorId=2bdf/productId=028a/rawLabel；点叉删 iPhone 后列表剩 1 台、忽略名单落盘。未验证：真机热刷新后重复条合并、hover 叉号实感、真 USB 摄像头点已连设备出画面。

## 2026-12-21 录制视频没有声音
- 现象：开始录制视频，录出来的文件没有声音。
- 根因：videoConstraints 固定 audio:false，预览流只有视频轨；toggleRecord 直接拿预览流（或 canvas/网络画面流）喂 MediaRecorder，全程没有任何音频轨。另 package.json 缺 NSMicrophoneUsageDescription、主进程没有麦克风授权 IPC，即使界面开麦克风，macOS 也不会弹授权框。原生连续互通模式 stream 为 null，点录制还会被「先开始预览」误拦。
- 修复：录制启动改 async，先组视频流（本地流/网络 video captureStream/网络图与原生帧 canvas），画面无音频轨时 acquireMic 单独开麦克风（主进程 askForMediaAccess('microphone') 授权 → getUserMedia audio 关回声消除/降噪/自动增益 → 枚举选麦 DJI 优先、同 groupId 次之、系统默认兜底），new MediaStream 合并视频+音频轨再录；mime 优先带音频编码的 mp4/webm。麦克风失败不静默：状态行/错误行明说原因并标「无声音」，成功明说声音来自哪支麦、保存报含声音。停止/切来源用 recordSeq 作废打开麦克风途中的录制启动；录制结束/出错停麦克风轨防泄漏；按钮加「打开麦克风…」禁用态防连点。main.js 加 camera:request-microphone、preload 加 requestMicrophone、package.json 加 NSMicrophoneUsageDescription、after-pack 同步写主 App+Helper。热更新兼容：旧主进程无此 IPC 时 invoke 抛错被捕获，已授权过才直开麦克风，未授权明说先打包一次，不硬开（缺用途说明有被系统拒/崩风险）。
- 验证：vite build、node --check main/preload/after-pack 通过；Electron 假摄像头+假麦克风实测录 3 秒，状态行「录制中…声音来自：Fake Default Audio Input」，落盘文件 ffprobe 含 vp9 视频轨 + opus 音频轨（48kHz 双声道），volumedetect mean -17.5dB/max 0dB 有真实声音，截图 camera-record-audio-1120.png。实测中途抓到旧主进程 IPC 缺失导致录制直接失败，已修复并复测通过。未验证：真机打包后麦克风授权弹窗、DJI 接收器是否被优先选中、iPhone 原生画面录制带声、Mac 上 MP4 是否为 H.264+AAC。

## 2026-12-21 录制 EncodingError + 存出 0 秒 MP4
- 现象：状态行先报「录制已保存为 MP4（含声音），本次录制 00:00:00」，又报「录制出错：EncodingError」。
- 根因：MediaRecorder.isTypeSupported('video/mp4;codecs=avc1,mp4a.40.2') 在 Mac 上返回 true 只代表宣称支持，运行时 H.264+AAC 编码仍可失败抛 EncodingError；失败后 onstop 照样触发，旧代码无条件把已有 chunks 存盘并报保存成功，于是 0 秒文件 + 错误两条一起出现。默认码率对 2K 画面也偏高，可能顶爆硬件编码器。
- 修复：编码候选逐个试（MP4 → WebM VP9+Opus → VP8+Opus → WebM），去掉与首选同编码器的裸 video/mp4；videoBitsPerSecond 8Mbps、audioBitsPerSecond 128kbps；开录 5 秒内 onerror 或构造/启动同步抛错，丢弃这一试（其 onstop 不保存、不停麦克风、不计总时长，录制计时重置），自动换下一种编码继续录，状态行明说「MP4 编码失败（EncodingError），已自动改用 WebM(VP9) 继续录制…声音来自：…」；5 秒后出错则保存已录部分并明说。debug 日志记「录制编码出错/启动失败回退」含 mime/error/attempt。
- 验证：vite build 通过；Electron 假摄像头+假麦克风、强制 MP4 MediaRecorder 抛 EncodingError 实测：状态行显示自动改用 WebM(VP9)，停止后「录制已保存为 WEBM（含声音），本次录制 00:00:03」，落盘 765036B，ffprobe vp9 3840×2160 + opus 48kHz，volumedetect mean -17.3dB/max 0dB，截图 camera-record-fallback-1120.png。未验证：真机 MP4 在 8Mbps 下是否直接成功、若回退 WebM 文件在用户播放器里是否可播。

## 2026-12-21 debug 面板一直展示 + 日志每秒刷大
- 现象：功能已正常，Apple 来源下 debug 面板仍每秒展示枚举变量，debug.log 已涨到约 453KB；用户要求关面板、清空日志，之后只把错误写进日志，并显示日志路径/大小。
- 根因：debugOn 默认 true，dbg() 每轮 pollApple 枚举/判断/native枚举都显示+落盘，没有关闭和只记错误的机制；主进程 debug:log 只追加不轮转、不回大小，也没有清空入口。
- 修复：删 debug 面板与 debugOn/debugLines；dbg() 改为只记带 error 或失败类标签，常规变量丢弃；新增 writeLog 统一落盘（10 秒同错去重、地址密码打码），watch(error) 与失败类 watch(status) 全进日志，另加 window error/unhandledrejection、onNativeLog/onNativeExit、主进程 uncaughtException/unhandledRejection 与 watch helper stderr/退出落盘。界面状态行下加日志路径+大小行（15 秒刷新），主进程新增 debug:info/debug:clear（清空含 .1 轮转文件）、debug:log 回传 size、超 5MB 轮转；旧主进程无新 IPC 时界面只显示默认路径、不显示大小和清空按钮，不报错。真机旧 debug.log 已清空（453147B→0）。
- 验证：vite build、node --check main/preload 通过，构建产物无「Debug 变量」文案；Electron 离屏 mock：无 .debug-panel，Apple 轮询 2.5 秒只落 1 行状态日志（不再每秒刷），触发画面地址错误后日志含该错误且密码打码为 ***:***，日志行显示路径+大小，点清空后 0 B，截图 camera-no-debug-panel-1120.png。未验证：真机热刷新后 debug 面板是否消失、清空后日志是否只记新错误、打包后大小/清空按钮实感。

## 2026-12-21 日志行没有大小
- 现象：日志行只显示路径，没有「0.00MB」格式大小；用户要求日志只能追加写入、大小在打开 App 时刷新。
- 根因：大小靠主进程 debug:info IPC，运行中的旧主进程没有这个 handler，logSize 一直 null 被 v-if 隐藏；格式还是 B/KB/MB 混排；另有「清空日志」按钮（writeFileSync 截断）和超 5MB 轮转改名，都不是只追加。
- 修复：logSize 默认 0 恒显示、formatLogSize 统一 `(n/1048576).toFixed(2)+'MB'`；打开 App 时 refreshLogInfo 一次（删 15 秒轮询），优先 debug:info，旧主进程时界面 fetch file:// 本机 debug.log 读 byteLength（Electron 33 实测 file:// 页面可读 file://，preload 沙箱无 fs 不走 preload）；写日志后主进程回 size 用回的、没回按追加字节数累加。删清空按钮/clearLog/debugClear/debug:clear 与轮转，appendDebugLog 只 appendFileSync。
- 验证：vite build、node --check main/preload 通过，构建产物无「清空日志」；Electron 离屏 mock（无 window.api 模拟旧主进程）打开即显示真实大小：文件 524288B 显示 0.50MB、0B 显示 0.00MB，截图 camera-log-size-1120.png。未验证：真机热刷新后日志行实感。

## 2026-12-21 摄像头 App 没有热更新
- 现象：用户指出摄像头 App 没热更新、要求重新 package。桌面源码 main.js 里已有 watchHot，但运行中的已打包 App 是旧主进程，热更新代码没进包，同步界面不刷新。
- 根因另有两处隐患：distFile 按 mtime 比桌面/包内界面新旧，打包后包内副本更新会把桌面界面判旧、热更新失效；watchHot 用 mtime+size 判变，同步 touch 也整页重载。
- 修复：桌面 renderer-dist 存在就优先加载（不存在才退回包内）；判变改 index.html 内容 sha1 哈希，内容不变不重载。README 写明这次打包一次装入、之后界面热更新、主进程改动才打包。
- 验证：vite build、node --check main.js 通过；源码与构建产物同步桌面并回读字节一致。未验证：真机打包后改界面是否自动刷新。

## 2026-12-21 已连设备没了 + debug 提示出现
- 现象：已连过的设备消失，界面又出现 debug/提示内容，用户要求删提示。
- 根因：已连设备只存 localStorage，包内界面与桌面热更新界面页面来源不同、存储分区隔离，切换加载来源后记录读不到；提示类元素（三步说明/请求框/连接提示/日志行/红字错误）还留在模板里。
- 修复：known:load/known:save 主进程落盘 userData/known-devices.json，启动合并文件+旧 localStorage 并回写，已连行恒显示台数；删五处提示元素，错误只写 debug.log。
- 验证：vite build、node --check main/preload 通过，构建产物无等待连接/三步说明文案；同步桌面回读字节一致。未验证：真机打包后已连设备是否恢复显示（旧记录若只在旧来源 localStorage 里，靠重新枚举自动记回）。

## 2026-12-21 版本号/检查更新/DMG
- 此前有版本号但界面不显示、无检查更新、DMG 产物名不带版本且无发布配置。现界面显示 v1.0.0，手动检查更新查 `guoyuan96/CameraCheck` Releases（私有/无 Release 时 404 如实提示），DMG 配置补齐。单测补版本号比对与 404/新版/最新版判定（假 fetch）。
- 2026-12-21 改名 CameraTool：文件夹/仓库/热更新路径/检查更新同步改名，旧名仅保留在本日志历史条目中；appId `com.guoyuan.camera-check` 与 userData 目录不改，避免权限与记录丢失。主进程路径改动需打包一次。
