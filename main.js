// 摄像头检测 Electron 主进程：窗口 + 摄像头权限放行
// 画面采集在渲染进程用 navigator.mediaDevices.getUserMedia 完成，
// iPhone 连续互通相机 / DJI Action / Pocket（网络摄像头模式）/ USB 摄像头
// 在系统里都表现为普通 videoinput 设备，统一枚举即可。
const { app, BrowserWindow, ipcMain, session, systemPreferences, screen } = require('electron')
const path = require('path')
const net = require('net')
const os = require('os')
const fs = require('fs')
const { spawn, execFile } = require('child_process')
let win
let quitting = false
let popoutWin = null
let prevBounds = null // 窗口模式前的窗口位置/大小，退出时恢复

// 界面热更新：优先加载桌面源码 renderer-dist，改界面同步构建产物后自动刷新，不用打包；主进程改动仍需打包且必须 Cmd+Q 退出旧进程再打开（只 open 会唤回旧进程，新 main/preload 不生效）
const os2 = require('os')
const extDist = process.env.CAMERA_RENDERER || path.join(os2.homedir(), 'Desktop', 'camera-check', 'renderer-dist', 'index.html')
const bundledDist = path.join(__dirname, 'renderer-dist', 'index.html')
function distFile() {
  // 桌面源码界面只要存在就优先用它（热更新入口）；按 mtime 比新旧会在打包后
  // 包内副本更新、桌面界面被判旧而失效。桌面 dist 不存在才退回包内界面。
  try { if (fs.existsSync(extDist)) return extDist } catch {}
  return bundledDist
}
let hotTimer = null, hotSig = ''
function watchHot() {
  // 内容哈希判变：同步工具 touch 改 mtime 不触发整页重载，只有 index.html
  // 内容真变（新 assets 已先同步、index.html 最后同步）才刷新，避免闪烁/白屏。
  const sig = () => { try { return require('crypto').createHash('sha1').update(fs.readFileSync(extDist)).digest('hex') } catch { return '' } }
  hotSig = sig()
  const check = () => { const v = sig(); if (!v || v === hotSig) return; hotSig = v; clearTimeout(hotTimer);
    hotTimer = setTimeout(() => { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.reload() }, 600) }
  try { fs.watch(path.dirname(extDist), check) } catch {}
  setInterval(check, 2000)
}
function preloadFile() {
  const ext = path.join(os2.homedir(), 'Desktop', 'camera-check', 'preload.js')
  try { if (fs.existsSync(ext)) return ext } catch {}
  return path.join(__dirname, 'preload.js')
}
function createWindow() {
  if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); return win }
  win = new BrowserWindow({
    width: 980, height: 820, backgroundColor: '#f8fafc', fullscreenable: true,
    webPreferences: {
      preload: preloadFile(),
      contextIsolation: true, nodeIntegration: false
    }
  })
  win.loadFile(distFile())
  win.on('closed', () => { win = null })
  // 原生全屏进/出（含 Esc 退出）通知渲染层同步全屏图标
  win.on('enter-full-screen', () => win.webContents.send('window:fullscreen-change', true))
  win.on('leave-full-screen', () => win.webContents.send('window:fullscreen-change', false))
}

app.whenReady().then(async () => {
  // 不在启动时 askForMediaAccess（窗口未显示时权限框会一闪而过）；
  // 由渲染进程「请求权限」按钮经 IPC 触发，窗口可见时再弹系统权限框。
  // 渲染进程的 media 权限请求一律放行（真正的授权由操作系统弹窗决定）
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(permission === 'media' || permission === 'mediaKeySystem')
  })
  session.defaultSession.setPermissionCheckHandler((_wc, permission) =>
    permission === 'media' || permission === 'mediaKeySystem')
  createWindow()
  watchHot()
  // 点 X 只关窗口不退出（内核/后台识别保留），点 Dock 图标重开窗口
  app.on('before-quit', () => { quitting = true })
  app.on('activate', () => { if (!quitting) createWindow() })
})
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() }) // macOS 点 X 不退出，Dock 点击 activate 重开

// 「请求权限」按钮触发：macOS 弹系统授权框。必须把结果回给渲染进程显示，
// 不能只返回裸 boolean 让界面猜：granted=false 且 status=denied 时系统不会再弹窗，
// 界面要提示去「系统设置 → 隐私与安全性 → 摄像头」打开或 tccutil reset。
ipcMain.handle('camera:request-permission', async () => {
  if (win && !win.isDestroyed()) { win.show(); win.focus() }
  if (process.platform !== 'darwin' || !systemPreferences.askForMediaAccess) {
    return { granted: true, status: 'unknown', platform: process.platform }
  }
  try {
    const granted = await systemPreferences.askForMediaAccess('camera')
    const status = systemPreferences.getMediaAccessStatus
      ? systemPreferences.getMediaAccessStatus('camera') // granted/denied/restricted/not-determined
      : (granted ? 'granted' : 'denied')
    return { granted, status, platform: process.platform }
  } catch (e) {
    return {
      granted: false,
      status: systemPreferences.getMediaAccessStatus
        ? systemPreferences.getMediaAccessStatus('camera') : 'unknown',
      platform: process.platform,
      error: String(e && e.message ? e.message : e)
    }
  }
})
// 录制开始时触发：macOS 弹麦克风授权框。录制声音靠渲染进程单独打开麦克风并轨，
// 没有这一步授权，getUserMedia(audio) 会被系统拒、录出来没声音。
ipcMain.handle('camera:request-microphone', async (e) => {
  const w = BrowserWindow.fromWebContents(e.sender)
  if (w && !w.isDestroyed()) { w.show(); w.focus() }
  if (process.platform !== 'darwin' || !systemPreferences.askForMediaAccess) {
    return { granted: true, status: 'unknown', platform: process.platform }
  }
  try {
    const granted = await systemPreferences.askForMediaAccess('microphone')
    const status = systemPreferences.getMediaAccessStatus
      ? systemPreferences.getMediaAccessStatus('microphone')
      : (granted ? 'granted' : 'denied')
    return { granted, status, platform: process.platform }
  } catch (err) {
    return {
      granted: false,
      status: systemPreferences.getMediaAccessStatus
        ? systemPreferences.getMediaAccessStatus('microphone') : 'unknown',
      platform: process.platform,
      error: String(err && err.message ? err.message : err)
    }
  }
})
// 界面启动时查询当前系统摄像头授权状态（macOS 有明确状态，Windows 返回 unknown）
ipcMain.handle('camera:permission', () => {
  if (process.platform === 'darwin' && systemPreferences.getMediaAccessStatus) {
    return { status: systemPreferences.getMediaAccessStatus('camera'), platform: process.platform }
  }
  return { status: 'unknown', platform: process.platform }
})

// 窗口模式：应用窗口贴合屏幕工作区（workArea 已扣除顶部菜单栏和底部 Dock，不遮挡），退出恢复原 bounds
ipcMain.handle('window:window-mode', (_e, on) => {
  if (!win || win.isDestroyed()) return { ok: false }
  if (on) {
    if (win.isFullScreen()) win.setFullScreen(false)
    prevBounds = win.getBounds()
    const area = screen.getDisplayMatching(prevBounds).workArea
    win.setBounds(area)
    return { ok: true, bounds: area }
  }
  if (prevBounds) { win.setBounds(prevBounds); prevBounds = null }
  return { ok: true, bounds: win.getBounds() }
})

// 预览拖出独立窗口：新开小窗加载同一页面 ?popout=1，关窗通知主窗
ipcMain.handle('window:popout', (_e, opts) => { const category = typeof opts === 'string' ? opts : opts?.category; const mode = opts?.mode === 'circle' ? 'circle' : 'normal'; const mirror = opts?.mirror ? '1' : '0'; const circleSize = String(opts?.circleSize || 320); const lanUrl = String(opts?.lanUrl || '')
  try {
    if (popoutWin && !popoutWin.isDestroyed()) { popoutWin.show(); popoutWin.focus(); return { ok: true } }
    popoutWin = new BrowserWindow({
      width: 760, height: 560, minWidth: 360, minHeight: 300, alwaysOnTop: true, fullscreenable: true,
      backgroundColor: '#f8fafc', title: '摄像头预览',
      webPreferences: { preload: preloadFile(), contextIsolation: true, nodeIntegration: false }
    })
    popoutWin.loadFile(distFile(), { query: { popout: '1', category: String(category || 'apple'), mode, mirror, circleSize, lanUrl } })
    popoutWin.on('enter-full-screen', () => popoutWin.webContents.send('window:fullscreen-change', true))
    popoutWin.on('leave-full-screen', () => popoutWin.webContents.send('window:fullscreen-change', false))
    popoutWin.on('closed', () => {
      popoutWin = null
      if (win && !win.isDestroyed()) win.webContents.send('window:popout-closed')
    })
    return { ok: true }
  } catch (e) { return { ok: false, error: String(e && e.message ? e.message : e) } }
})

// 全屏预览：对发来请求的窗口（主窗或独立窗）切原生全屏，没读到摄像头/未预览也能全屏，
// 不依赖渲染层 requestFullscreen（带 transform 的预览区在 Electron 里容易点了没效果）
ipcMain.handle('window:toggle-fullscreen', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender)
  if (!w || w.isDestroyed()) return { ok: false, error: '窗口不存在' }
  const next = !w.isFullScreen()
  w.setFullScreen(next)
  return { ok: true, fullscreen: next }
})

// 主窗四按钮控制独立窗口：转发开始/停止/录制/截图命令；独立窗回报运行/录制状态给主窗同步按钮
ipcMain.handle('window:popout-control', (_e, cmd, payload) => {
  if (!popoutWin || popoutWin.isDestroyed()) return { ok: false, error: '独立窗口未打开' }
  popoutWin.webContents.send('window:popout-control', String(cmd || ''), payload)
  return { ok: true }
})
ipcMain.handle('window:popout-state', (_e, state) => {
  if (win && !win.isDestroyed()) win.webContents.send('window:popout-state', state || {})
  return { ok: true }
})

// 扫描同一局域网的监控摄像头：对本机网段逐个 IP 探常见摄像头端口，
// 只报活着的 IP 和开着的端口，不尝试登录、不读画面，画面由用户填地址连接。
ipcMain.handle('camera:scan-lan', async () => {
  try {
    const ifaces = os.networkInterfaces()
    const locals = []
    for (const list of Object.values(ifaces)) {
      for (const it of list || []) {
        if (it.family === 'IPv4' && !it.internal) locals.push(it.address)
      }
    }
    if (!locals.length) return { ok: false, error: '没找到本机局域网地址，先连上 Wi-Fi 或插网线' }
    const ports = [80, 8080, 554, 8000, 37777, 8899]
    const found = new Map()
    const jobs = []
    for (const local of locals) {
      const prefix = local.split('.').slice(0, 3).join('.')
      for (let i = 1; i <= 254; i++) {
        const ip = `${prefix}.${i}`
        if (ip === local) continue
        for (const port of ports) jobs.push({ ip, port })
      }
    }
    let idx = 0
    async function worker() {
      while (idx < jobs.length) {
        const { ip, port } = jobs[idx++]
        const open = await new Promise(resolve => {
          const sock = net.connect({ host: ip, port, timeout: 350 })
          sock.once('connect', () => { sock.destroy(); resolve(true) })
          sock.once('timeout', () => { sock.destroy(); resolve(false) })
          sock.once('error', () => resolve(false))
        })
        if (open) {
          if (!found.has(ip)) found.set(ip, [])
          found.get(ip).push(port)
        }
      }
    }
    await Promise.all(Array.from({ length: 128 }, worker))
    const devices = [...found.entries()]
      .map(([ip, ps]) => ({ ip, ports: ps.sort((a, b) => a - b) }))
      .sort((a, b) => a.ip.localeCompare(b.ip, undefined, { numeric: true }))
    return { ok: true, locals, devices }
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) }
  }
})

// 错误日志：debug 面板已关，界面不再展示每轮变量；只有错误提示/失败状态/未捕获异常
// 追加落盘到 userData/debug.log。只追加写入：永不覆盖、永不清空、永不轮转改名。
function debugLogFile() { return path.join(app.getPath('userData'), 'debug.log') }
function appendDebugLog(line) {
  const f = debugLogFile()
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.appendFileSync(f, String(line) + '\n') // 只追加
  return { file: f, size: fs.statSync(f).size }
}
ipcMain.handle('debug:log', (_e, line) => {
  try { return { ok: true, ...appendDebugLog(line) } }
  catch (e) { return { ok: false, error: String(e && e.message ? e.message : e) } }
})
// 已连过的设备存 userData 文件，不存 localStorage：包内界面与桌面热更新界面
// 页面来源不同，localStorage 分区隔离，换来源记录就消失。
function knownFile() { return path.join(app.getPath('userData'), 'known-devices.json') }
ipcMain.handle('known:load', () => {
  try { const d = JSON.parse(fs.readFileSync(knownFile(), 'utf8')); return { ok: true, devices: d.devices || [], ignored: d.ignored || [] } }
  catch { return { ok: true, devices: [], ignored: [] } }
})
ipcMain.handle('known:save', (_e, data) => {
  try {
    const f = knownFile(); fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.writeFileSync(f, JSON.stringify({ devices: (data?.devices || []).slice(0, 10), ignored: (data?.ignored || []).slice(-20) }))
    return { ok: true }
  } catch (e) { return { ok: false, error: String(e && e.message ? e.message : e) } }
})
ipcMain.handle('debug:info', () => {
  const f = debugLogFile()
  try { return { ok: true, file: f, size: fs.statSync(f).size } }
  catch { return { ok: true, file: f, size: 0 } }
})
// 主进程自己的未捕获错误也进同一份日志，前台看不见的不能丢
process.on('uncaughtException', e => { try { appendDebugLog(`${new Date().toLocaleString('zh-CN', { hour12: false })} [主进程未捕获错误] ${e && e.stack ? e.stack : e}`) } catch {} })
process.on('unhandledRejection', e => { try { appendDebugLog(`${new Date().toLocaleString('zh-CN', { hour12: false })} [主进程未处理Promise拒绝] ${e && e.stack ? e.stack : e}`) } catch {} })

// ===== 原生 AVFoundation 连续互通 helper =====
// debug.log 实测：permissionState=granted 但 Chromium enumerateDevices raw=0，
// 主 App+Plugin Helper 的 NSCameraUseContinuityCameraDeviceType 均已写入，
// 仍枚举不到 iPhone —— Chromium 发现会话不含 continuityCamera 类型（已知 Chromium 问题）。
// 按 Apple 手册改走原生 DiscoverySession([.continuityCamera,.external,.builtIn]) 枚举+取帧。
function helperPath() {
  const cands = [
    process.resourcesPath && path.join(process.resourcesPath, 'native', 'continuity-helper'),
    path.join(__dirname, 'native', 'continuity-helper'),
    path.join(os2.homedir(), 'Desktop', 'camera-check', 'native', 'continuity-helper'),
  ]
  return cands.find(c => c && fs.existsSync(c)) || null
}
// 长驻 watch helper：DiscoverySession 一直活着等 iPhone 宣告。
// 旧版每约 7 秒新起进程等 6 秒退出，会话反复拆建，iPhone 连连接提示都不出现
// （debug 实测 connectedEvents=0）。watch 进程设备变化即输出一行 JSON 快照，
// 这里缓存最新一行，native:list 直接返回，不再新起进程。
let watchProc = null, watchBuf = '', watchLatest = null, watchWaiters = []
function ensureWatch(bin) {
  if (watchProc) return
  watchBuf = ''; watchLatest = null
  watchProc = spawn(bin, ['watch'])
  watchProc.stdout.on('data', chunk => {
    watchBuf += chunk
    let nl
    while ((nl = watchBuf.indexOf('\n')) >= 0) {
      const line = watchBuf.slice(0, nl); watchBuf = watchBuf.slice(nl + 1)
      try { watchLatest = { ...JSON.parse(line), bin } } catch { continue }
      const waiters = watchWaiters; watchWaiters = []
      waiters.forEach(w => w(watchLatest))
    }
  })
  let errText = ''
  watchProc.stderr.on('data', d => { errText += d; try { appendDebugLog(`${new Date().toLocaleString('zh-CN', { hour12: false })} [原生watch helper] ${String(d).trim()}`) } catch {} })
  watchProc.on('exit', code => {
    try { appendDebugLog(`${new Date().toLocaleString('zh-CN', { hour12: false })} [原生watch helper退出] code=${code} ${errText.trim()}`) } catch {}
    watchProc = null
    const fail = { ok: false, error: `watch helper 退出 code=${code} ${errText.trim()}`, devices: [] }
    const waiters = watchWaiters; watchWaiters = []
    waiters.forEach(w => w(fail))
  })
}
ipcMain.handle('native:list', async () => {
  if (process.platform !== 'darwin') return { ok: false, error: '原生连续互通只支持 macOS', devices: [] }
  const bin = helperPath()
  if (!bin) return { ok: false, error: '原生 helper 未编译：打包命令会先跑 scripts/build-native.sh', devices: [] }
  ensureWatch(bin)
  if (watchLatest) return watchLatest
  // 首次等第一行快照（会话刚建，iPhone 宣告需要时间），最多等 8 秒
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(watchLatest || { ok: true, auth: '', optIn: true, waitedMs: 8000, connectedEvents: 0, defaultContinuity: '', devices: [], bin }), 8000)
    watchWaiters.push(v => { clearTimeout(timer); resolve(v) })
  })
})
app.on('before-quit', () => { if (watchProc) { try { watchProc.kill() } catch {} watchProc = null } })
let nativeProc = null, nativeBuf = Buffer.alloc(0)
function stopNative() { if (nativeProc) { try { nativeProc.kill() } catch {} nativeProc = null } nativeBuf = Buffer.alloc(0) }
ipcMain.handle('native:start', (e, uniqueID) => {
  const bin = helperPath()
  if (!bin) return { ok: false, error: '原生 helper 未编译' }
  stopNative()
  nativeProc = spawn(bin, ['stream', String(uniqueID || '')])
  const wc = e.sender
  nativeProc.stdout.on('data', chunk => {
    nativeBuf = Buffer.concat([nativeBuf, chunk])
    for (;;) {
      const nl = nativeBuf.indexOf(10); if (nl < 0) break
      const head = nativeBuf.slice(0, nl).toString()
      const m = head.match(/^FRAME (\d+) (\d+) (\d+)$/)
      if (!m) { nativeBuf = nativeBuf.slice(nl + 1); continue }
      const len = Number(m[1]); if (nativeBuf.length < nl + 1 + len) break
      const jpeg = nativeBuf.slice(nl + 1, nl + 1 + len)
      nativeBuf = nativeBuf.slice(nl + 1 + len)
      if (!wc.isDestroyed()) wc.send('native:frame', { w: Number(m[2]), h: Number(m[3]), data: 'data:image/jpeg;base64,' + jpeg.toString('base64') })
    }
  })
  let errText = ''
  nativeProc.stderr.on('data', d => { errText += d; if (!wc.isDestroyed()) wc.send('native:log', String(d).trim()) })
  nativeProc.on('exit', code => { nativeProc = null; if (!wc.isDestroyed()) wc.send('native:exit', { code, error: errText.trim() }) })
  return { ok: true }
})
ipcMain.handle('native:stop', () => { stopNative(); return { ok: true } })
app.on('before-quit', stopNative)
