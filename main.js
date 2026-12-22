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
const { saveRecordingMp4 } = require('./recording-save.cjs')
const { createRecordingStream } = require('./recording-stream.cjs')
let win
let quitting = false
// 数据目录统一（2026-12-21）：~/Library/Application Support/CameraTool/（logs/debug.log）。
// 旧名残留：界面曾写死 camera-check-v2、Electron 默认 userData=camera-tool，工程改名后
// 日志/known-devices 还散在旧目录。现一次性迁移合并（日志追加、设备去重、恢复文件复制），
// 旧目录保留备份不删，marker 防重复追加/已删设备复活。appId 不改，保摄像头/麦克风权限。
const DATA_DIR_NAME = 'CameraTool'
const LEGACY_DATA_NAMES = ['camera-check-v2', 'camera-tool', 'camera-check', '摄像头检测']
function dataDir() { return path.join(app.getPath('appData'), DATA_DIR_NAME) }
function migrateDataDir() {
  const dir = dataDir(), marker = path.join(dir, '.data-dir-migrated.json')
  try { fs.mkdirSync(path.join(dir, 'logs'), { recursive: true }) } catch {}
  try { app.setPath('userData', dir) } catch {}
  if (fs.existsSync(marker)) return
  const appData = app.getPath('appData')
  let devices = [], ignored = []
  try { const d = JSON.parse(fs.readFileSync(path.join(dir, 'known-devices.json'), 'utf8')); devices = d.devices || []; ignored = d.ignored || [] } catch {}
  const seen = new Set(devices.map(d => d.uniqueID || d.label))
  for (const name of LEGACY_DATA_NAMES) {
    const old = path.join(appData, name)
    for (const rel of ['debug.log', path.join('logs', 'debug.log')]) {
      try { const c = fs.readFileSync(path.join(old, rel)); if (c.length) fs.appendFileSync(path.join(dir, 'logs', 'debug.log'), c) } catch {}
    }
    try { const d = JSON.parse(fs.readFileSync(path.join(old, 'known-devices.json'), 'utf8'))
      for (const dev of d.devices || []) { const k = dev.uniqueID || dev.label; if (k && !seen.has(k)) { seen.add(k); devices.push(dev) } }
      ignored = [...new Set([...ignored, ...(d.ignored || [])])] } catch {}
    for (const sub of ['recordings-recovery', 'recordings-tmp']) {
      try { for (const f of fs.readdirSync(path.join(old, sub))) { const dst = path.join(dir, sub, f); fs.mkdirSync(path.dirname(dst), { recursive: true }); if (!fs.existsSync(dst)) fs.copyFileSync(path.join(old, sub, f), dst) } } catch {}
    }
    // Local Storage（界面设置/旧记录）只在新目录没有时复制
    try { const src = path.join(old, 'Local Storage'), dst = path.join(dir, 'Local Storage')
      if (fs.existsSync(src) && !fs.existsSync(dst)) fs.cpSync(src, dst, { recursive: true }) } catch {}
  }
  try { fs.writeFileSync(path.join(dir, 'known-devices.json'), JSON.stringify({ devices: devices.slice(0, 10), ignored: ignored.slice(-20) })) } catch {}
  try { fs.writeFileSync(marker, JSON.stringify({ migratedAt: new Date().toISOString(), from: LEGACY_DATA_NAMES })) } catch {}
}
migrateDataDir()
let popoutWin = null
let prevBounds = null // 窗口模式前的窗口位置/大小，退出时恢复

// 界面热更新：优先加载桌面源码 renderer-dist，改界面同步构建产物后自动刷新，不用打包；主进程改动仍需打包且必须 Cmd+Q 退出旧进程再打开（只 open 会唤回旧进程，新 main/preload 不生效）
const os2 = require('os')
const extDist = process.env.CAMERA_RENDERER || path.join(os2.homedir(), 'Desktop', 'CameraTool', 'renderer-dist', 'index.html')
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
  setInterval(check, 2000).unref?.()
}
function preloadFile() {
  const ext = path.join(os2.homedir(), 'Desktop', 'CameraTool', 'preload.js')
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
          sock.once('error', () => { sock.destroy(); resolve(false) })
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
// 追加落盘到 CameraTool/logs/debug.log。只追加写入：永不覆盖、永不清空、永不轮转改名。
function debugLogFile() { return path.join(dataDir(), 'logs', 'debug.log') }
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
function knownFile() { return path.join(dataDir(), 'known-devices.json') }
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
// 录制保存：MP4 直录直接落 Downloads；WebM 回退自动 ffmpeg 转 MP4，成功删临时 WebM 只交付 MP4
ipcMain.handle('record:save-mp4', async (_e, payload) => {
  try {
    return await saveRecordingMp4({
      data: payload?.data, filename: payload?.filename, mimeType: payload?.mimeType,
      downloadsDir: app.getPath('downloads'), tmpDir: path.join(dataDir(), 'recordings-tmp'),
      resourcesPath: process.resourcesPath, dirname: __dirname,
      log: (tag, detail) => { try { appendDebugLog(`${new Date().toLocaleString('zh-CN', { hour12: false })} [${tag}] ${JSON.stringify(detail)}`) } catch {} }
    })
  } catch (e) {
    try { appendDebugLog(`${new Date().toLocaleString('zh-CN', { hour12: false })} [录制保存失败] ${e && e.stack ? e.stack : e}`) } catch {}
    return { ok: false, error: String(e && e.message ? e.message : e) }
  }
})
// 长录制流式落盘：chunk 逐秒 append+fsync 到 userData/recordings-recovery/*.part.webm，
// 渲染进程不堆 Blob；断电/崩溃后 sidecar 清单可恢复转 MP4。停录自动转 MP4 到下载目录。
let recordStream = null
function getRecordStream() {
  if (!recordStream) recordStream = createRecordingStream({
    recoveryDir: path.join(dataDir(), 'recordings-recovery'),
    downloadsDir: app.getPath('downloads'),
    resourcesPath: process.resourcesPath, dirname: __dirname,
    log: (tag, detail) => { try { appendDebugLog(`${new Date().toLocaleString('zh-CN', { hour12: false })} [${tag}] ${JSON.stringify(detail)}`) } catch {} }
  })
  return recordStream
}
ipcMain.handle('record:stream-start', (_e, payload) => { try { return getRecordStream().start(payload || {}) } catch (e) { return { ok: false, error: String(e && e.message ? e.message : e) } } })
ipcMain.handle('record:stream-append', (_e, payload) => { try { return getRecordStream().append(payload?.id, payload?.data) } catch (e) { return { ok: false, error: String(e && e.message ? e.message : e) } } })
ipcMain.handle('record:stream-finish', async (_e, payload) => { try { return await getRecordStream().finish(payload?.id) } catch (e) { return { ok: false, error: String(e && e.message ? e.message : e) } } })
ipcMain.handle('record:stream-abort', (_e, payload) => { try { return getRecordStream().abort(payload?.id) } catch (e) { return { ok: false, error: String(e && e.message ? e.message : e) } } })
ipcMain.handle('record:recover-list', () => { try { return { ok: true, orphans: getRecordStream().listOrphans(), ...getRecordStream().disk() } } catch (e) { return { ok: false, error: String(e && e.message ? e.message : e), orphans: [] } } })
ipcMain.handle('record:recover', async (_e, payload) => { try { return await getRecordStream().recover(payload?.id) } catch (e) { return { ok: false, error: String(e && e.message ? e.message : e) } } })
ipcMain.handle('record:recover-discard', (_e, payload) => { try { return getRecordStream().discard(payload?.id) } catch (e) { return { ok: false, error: String(e && e.message ? e.message : e) } } })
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
function helperCandidates() {
  return [
    process.resourcesPath && path.join(process.resourcesPath, 'native', 'continuity-helper'),
    path.join(__dirname, 'native', 'continuity-helper'),
    path.join(os2.homedir(), 'Desktop', 'CameraTool', 'native', 'continuity-helper'),
  ].filter(c => c && fs.existsSync(c))
}
let goodHelperBin = null
function helperPath() { return (goodHelperBin && fs.existsSync(goodHelperBin)) ? goodHelperBin : (helperCandidates()[0] || null) }
// 运行中 cp -R 覆盖 .app 后，包内 helper 一 exec 就被系统 SIGKILL（签名失效，零输出）；
// 启动前逐个探活（list 0），被杀就换桌面源码那份，绝不拿死二进制开录
async function pickHelper() {
  for (const bin of helperCandidates()) {
    const alive = await new Promise(resolve => {
      let done = false
      let killTimer = null
      let probe
      const finish = v => {
        if (done) return
        done = true
        if (killTimer) { clearTimeout(killTimer); killTimer = null }
        resolve(v)
      }
      try { probe = spawn(bin, ['list', '0']) } catch { return finish(false) }
      probe.stdout.on('data', () => {})
      probe.stderr.on('data', () => {})
      probe.on('error', () => finish(false))
      probe.on('exit', (code, signal) => {
        if (signal) { try { appendDebugLog(`${new Date().toLocaleString('zh-CN', { hour12: false })} [helper探活被杀] ${JSON.stringify({ bin, signal })}`) } catch {} }
        finish(!signal)
      })
      // 探活超时 = 二进制卡死，判为不可用并杀进程，不能误选后让后续 stream/record 永久无响应
      killTimer = setTimeout(() => { if (done) return; try { probe.kill('SIGKILL') } catch {}; try { appendDebugLog(`${new Date().toLocaleString('zh-CN', { hour12: false })} [helper探活超时] ${JSON.stringify({ bin })}`) } catch {}; finish(false) }, 4000)
      killTimer.unref?.()
    })
    if (alive) { goodHelperBin = bin; return bin }
  }
  return null
}
// 长驻 watch helper：DiscoverySession 一直活着等 iPhone 宣告。
// 旧版每约 7 秒新起进程等 6 秒退出，会话反复拆建，iPhone 连连接提示都不出现
// （debug 实测 connectedEvents=0）。watch 进程设备变化即输出一行 JSON 快照，
// 这里缓存最新一行，native:list 直接返回，不再新起进程。
let watchProc = null, watchBuf = '', watchLatest = null, watchWaiters = []
function watchFail(msg) {
  const fail = { ok: false, error: msg, devices: [] }
  const waiters = watchWaiters; watchWaiters = []
  waiters.forEach(w => w(fail))
}
function ensureWatch(bin) {
  if (watchProc) return
  watchBuf = ''; watchLatest = null
  let proc
  try { proc = spawn(bin, ['watch']) } catch (e) {
    try { appendDebugLog(`${new Date().toLocaleString('zh-CN', { hour12: false })} [原生watch helper启动失败] ${String(e && e.message ? e.message : e)}`) } catch {}
    watchFail(`watch helper 启动失败：${e && e.message ? e.message : e}`)
    return
  }
  watchProc = proc
  proc.stdout.on('data', chunk => {
    watchBuf += chunk
    if (watchBuf.length > 4 * 1024 * 1024) watchBuf = '' // helper 异常狂输出且无换行：丢弃，防内存无限涨
    let nl
    while ((nl = watchBuf.indexOf('\n')) >= 0) {
      const line = watchBuf.slice(0, nl); watchBuf = watchBuf.slice(nl + 1)
      try { watchLatest = { ...JSON.parse(line), bin } } catch { continue }
      const waiters = watchWaiters; watchWaiters = []
      waiters.forEach(w => w(watchLatest))
    }
  })
  let errText = ''
  proc.stderr.on('data', d => { if (errText.length < 8192) errText += d; try { appendDebugLog(`${new Date().toLocaleString('zh-CN', { hour12: false })} [原生watch helper] ${String(d).trim()}`) } catch {} })
  // spawn 失败（ENOENT/EACCES）走 error 事件而不是 exit：不监听会变成未捕获异常，
  // 且 watchProc 永远非空、waiters 永远等不到结果
  proc.on('error', e => {
    if (watchProc !== proc) return
    watchProc = null; watchLatest = null
    const msg = `watch helper 启动失败：${e && e.message ? e.message : e}`
    try { appendDebugLog(`${new Date().toLocaleString('zh-CN', { hour12: false })} [原生watch helper错误] ${msg}`) } catch {}
    watchFail(msg)
  })
  proc.on('exit', (code, signal) => {
    if (watchProc !== proc) return
    try { appendDebugLog(`${new Date().toLocaleString('zh-CN', { hour12: false })} [原生watch helper退出] code=${code} signal=${signal || ''} ${errText.trim()}`) } catch {}
    watchProc = null; watchLatest = null; watchBuf = ''
    watchFail(`watch helper 退出 ${signal ? '信号 ' + signal : 'code=' + code} ${errText.trim()}`)
  })
}
ipcMain.handle('native:list', async () => {
  if (process.platform !== 'darwin') return { ok: false, error: '原生连续互通只支持 macOS', devices: [] }
  const bin = await pickHelper()
  if (!bin) return { ok: false, error: '原生 helper 被系统杀掉（SIGKILL，多为运行中覆盖打包）：先 Cmd+Q 完全退出本 App 再重新打开', devices: [] }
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
  const proc = spawn(bin, ['stream', String(uniqueID || '')])
  nativeProc = proc
  const wc = e.sender
  proc.stdout.on('data', chunk => {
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
    // 畸形/截断帧头导致缓冲区只涨不消费时兜底丢弃，避免主进程内存无限增长
    if (nativeBuf.length > 16 * 1024 * 1024) nativeBuf = Buffer.alloc(0)
  })
  let errText = ''
  proc.stderr.on('data', d => { if (errText.length < 8192) errText += d; try { appendDebugLog(`${new Date().toLocaleString('zh-CN', { hour12: false })} [原生stream helper] ${String(d).trim()}`) } catch {} if (!wc.isDestroyed()) wc.send('native:log', String(d).trim()) })
  // spawn 失败（helper 被删/无执行权限）走 error 而非 exit：必须清理 state 并通知界面，否则预览/录制永久卡住
  proc.on('error', e => {
    if (nativeProc === proc) nativeProc = null
    const msg = `stream helper 启动失败：${e && e.message ? e.message : e}`
    try { appendDebugLog(`${new Date().toLocaleString('zh-CN', { hour12: false })} [原生stream helper错误] ${msg}`) } catch {}
    if (!wc.isDestroyed()) wc.send('native:exit', { code: -1, error: msg })
  })
  // 只认当前进程的退出：重启预览/录制接管时旧 helper 被杀的 exit 迟到，
  // 若无条件上报，界面会误判断开、清 fps 定时器，预览冻住 fps=0（真机 22:25/22:29 实测）
  proc.on('exit', code => { if (nativeProc !== proc) return; nativeProc = null; if (!wc.isDestroyed()) wc.send('native:exit', { code, error: errText.trim() }) })
  return { ok: true }
})
ipcMain.handle('native:stop', () => { stopNative(); return { ok: true } })
app.on('before-quit', stopNative)

// ===== 原生录制（AVFoundation + 硬件 H.264/AAC 直写 MP4）=====
// Chromium MediaRecorder 真机实测不可用：63 秒墙钟只剩 2.998 秒成片（VP9 软件编码顶满 CPU）。
// 本地摄像头/iPhone 录制走 helper record 模式，边录边落盘 MP4，预览帧回送渲染层；
// 网络监控画面仍走渲染层 MediaRecorder 回退。
let nativeRecord = null
function recordStamp(d = new Date()) {
  const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`
}
function diskFree() {
  try { const s = fs.statfsSync(app.getPath('downloads')); return Number(s.bavail) * Number(s.bsize) } catch { return 0 }
}
ipcMain.handle('record:native-start', async (e, payload) => {
  if (process.platform !== 'darwin') return { ok: false, error: '原生录制只支持 macOS' }
  if (nativeRecord) return { ok: false, error: '已在录制中' }
  const bin = await pickHelper()
  if (!bin) return { ok: false, error: '原生 helper 被系统杀掉（SIGKILL，多为运行中覆盖打包）：先 Cmd+Q 完全退出本 App 再重新打开' }
  const free = diskFree()
  if (free && free < 500 * 1024 * 1024) return { ok: false, error: `磁盘剩余空间不足（${Math.round(free / 1024 / 1024)}MB），先清理再录` }
  const file = path.join(app.getPath('downloads'), `摄像头录制-${recordStamp()}.mp4`)
  const camera = String(payload?.cameraUniqueID || payload?.cameraLabel || '')
  const mic = String(payload?.micLabel || '-')
  if (!camera) return { ok: false, error: '没指定要录的摄像头' }
  stopNative() // 预览 helper 与录制 helper 不能同时占同一台摄像头
  const proc = spawn(bin, ['record', camera, mic, file])
  const wc = e.sender
  const rec = { proc, file, startedAt: Date.now(), buf: Buffer.alloc(0), errBuf: '', info: null, done: null, error: '', lastLines: [], progressTimer: null, startResolve: null, stopResolve: null }
  nativeRecord = rec
  const logRec = (tag, detail) => { try { appendDebugLog(`${new Date().toLocaleString('zh-CN', { hour12: false })} [${tag}] ${JSON.stringify(detail)}`) } catch {} }
  proc.on('error', e => {
    const msg = `录制 helper 启动失败：${e && e.message ? e.message : e}`
    rec.error = rec.error || msg
    logRec('原生录制helper错误', { error: msg })
    if (rec.progressTimer) { clearInterval(rec.progressTimer); rec.progressTimer = null }
    if (nativeRecord === rec) nativeRecord = null
    if (rec.startResolve) { rec.startResolve({ ok: false, error: rec.error }); rec.startResolve = null }
    if (rec.stopResolve) {
      let bytes = 0; try { bytes = fs.statSync(file).size } catch {}
      rec.stopResolve({ ok: false, file: bytes > 0 ? file : '', bytes, seconds: Math.round((Date.now() - rec.startedAt) / 1000), error: rec.error })
      rec.stopResolve = null
    } else if (!wc.isDestroyed()) {
      wc.send('record:native-error', { error: rec.error, file })
    }
  })
  proc.stdout.on('data', chunk => {
    rec.buf = Buffer.concat([rec.buf, chunk])
    for (;;) {
      const nl = rec.buf.indexOf(10); if (nl < 0) break
      const head = rec.buf.slice(0, nl).toString()
      const m = head.match(/^FRAME (\d+) (\d+) (\d+)$/)
      if (!m) { rec.buf = rec.buf.slice(nl + 1); continue }
      const len = Number(m[1]); if (rec.buf.length < nl + 1 + len) break
      const jpeg = rec.buf.slice(nl + 1, nl + 1 + len)
      rec.buf = rec.buf.slice(nl + 1 + len)
      if (!wc.isDestroyed()) wc.send('native:frame', { w: Number(m[2]), h: Number(m[3]), data: 'data:image/jpeg;base64,' + jpeg.toString('base64') })
    }
    if (rec.buf.length > 16 * 1024 * 1024) rec.buf = Buffer.alloc(0)
  })
  proc.stderr.on('data', d => {
    rec.errBuf += d
    let nl
    while ((nl = rec.errBuf.indexOf('\n')) >= 0) {
      const line = rec.errBuf.slice(0, nl).trim(); rec.errBuf = rec.errBuf.slice(nl + 1)
      if (!line) continue
      rec.lastLines.push(line); if (rec.lastLines.length > 20) rec.lastLines.shift()
      const sp = line.indexOf(' ')
      const tag = sp > 0 ? line.slice(0, sp) : line
      let obj = {}
      try { obj = JSON.parse(line.slice(sp + 1)) } catch { obj = { text: line } }
      if (tag === 'RECORDING') {
        rec.info = obj; logRec('原生录制开始', obj)
        if (rec.startResolve) { rec.startResolve({ ok: true, file, freeBytes: diskFree(), ...obj }); rec.startResolve = null }
      } else if (tag === 'DONE') {
        rec.done = obj; logRec('原生录制完成', obj)
      } else if (tag === 'ERROR') {
        rec.error = obj.error || line; logRec('原生录制错误', obj)
        if (rec.startResolve) { rec.startResolve({ ok: false, error: rec.error }); rec.startResolve = null }
        else if (!rec.stopResolve) {
          // 录制中途出错：helper 应立刻收尾退出（exit 时通知界面恢复预览）；
          // 3 秒还不退就杀掉，绝不让界面冻在假录制状态（真机冻结 12.5 秒的教训）
          setTimeout(() => { if (nativeRecord === rec && !rec.stopResolve) { try { rec.proc.kill() } catch {} } }, 3000)
        }
      } else logRec('原生录制helper', { line })
    }
  })
  proc.on('exit', (code, signal) => {
    if (rec.progressTimer) clearInterval(rec.progressTimer)
    const exitDesc = signal ? `信号 ${signal}` : `code=${code}`
    logRec('原生录制helper退出', { code, signal: signal || '', lastLines: rec.lastLines.slice(-5) })
    const wasCurrent = nativeRecord === rec
    if (wasCurrent) nativeRecord = null
    if (rec.startResolve) { rec.startResolve({ ok: false, error: rec.error || `录制 helper 退出（${exitDesc}）` }); rec.startResolve = null }
    if (rec.stopResolve) {
      const d = rec.done || {}
      let bytes = Number(d.bytes) || 0
      try { bytes = fs.statSync(file).size } catch {}
      const seconds = Number(d.seconds) || Math.round((Date.now() - rec.startedAt) / 1000)
      const ok = code === 0 && bytes > 0 && Number(d.frames) > 0 && !rec.error
      // 对账：30fps 录制 frames 应≈seconds*30，低于一半说明严重丢帧/卡顿，不能报无警告成功
      const warnings = []
      if (seconds >= 5 && Number(d.frames) < seconds * 15) warnings.push(`帧数异常：${seconds} 秒只录到 ${d.frames} 帧（正常约 ${seconds * 30} 帧），画面可能卡顿`)
      if (!(Number(d.audioBuffers) > 0)) warnings.push('没有采到音频数据，检查 DJI 接收器/麦克风开关')
      if (Number(d.droppedVideo) > Number(d.frames) * 0.1) warnings.push(`丢帧 ${d.droppedVideo} 帧`)
      const result = ok
        ? { ok: true, file, bytes, seconds, frames: d.frames, audioBuffers: d.audioBuffers, droppedVideo: d.droppedVideo, droppedAudio: d.droppedAudio, audioStartOffsetMs: d.audioStartOffsetMs, warning: warnings.join('；'), camera: d.camera, mic: d.mic, width: d.width, height: d.height, actualWidth: d.actualWidth, actualHeight: d.actualHeight, freeBytes: diskFree() }
        : { ok: false, file: bytes > 0 ? file : '', bytes, seconds, error: rec.error || `录制失败（${exitDesc}）frames=${d.frames || 0} bytes=${bytes}` }
      logRec('原生录制停止结果', result)
      rec.stopResolve(result); rec.stopResolve = null
    } else if (code !== 0 && wasCurrent && !wc.isDestroyed()) {
      wc.send('record:native-error', { error: rec.error || `录制 helper 退出（${exitDesc}）`, file })
    }
  })
  rec.progressTimer = setInterval(() => {
    if (wc.isDestroyed()) { clearInterval(rec.progressTimer); rec.progressTimer = null; return }
    let bytes = 0; try { bytes = fs.statSync(file).size } catch {}
    wc.send('record:native-progress', { bytes, freeBytes: diskFree(), seconds: Math.floor((Date.now() - rec.startedAt) / 1000) })
  }, 1000)
  rec.progressTimer.unref?.()
  return new Promise(resolve => {
    rec.startResolve = resolve
    const startTimer = setTimeout(() => {
      if (!rec.startResolve) return
      rec.startResolve = null
      try { proc.stdin.write('STOP\n') } catch {}
      // 超时后必须真正结束本次录制会话并释放 nativeRecord，否则之后每次点录制都报“已在录制中”
      if (nativeRecord === rec) nativeRecord = null
      if (rec.progressTimer) { clearInterval(rec.progressTimer); rec.progressTimer = null }
      try { proc.kill() } catch {}
      resolve({ ok: false, error: '原生录制启动超时（10 秒没收到 RECORDING），已停止' })
    }, 10000)
    startTimer.unref?.()
  })
})
ipcMain.handle('record:native-stop', async () => {
  const rec = nativeRecord
  if (!rec) return { ok: false, error: '没有正在进行的原生录制' }
  return new Promise(resolve => {
    rec.stopResolve = resolve
    try { rec.proc.stdin.write('STOP\n') } catch {}
    setTimeout(() => {
      if (rec.stopResolve) {
        rec.stopResolve = null
        if (rec.progressTimer) { clearInterval(rec.progressTimer); rec.progressTimer = null }
        try { rec.proc.kill() } catch {}
        let bytes = 0; try { bytes = fs.statSync(rec.file).size } catch {}
        resolve({ ok: bytes > 0, file: rec.file, bytes, seconds: Math.round((Date.now() - rec.startedAt) / 1000), error: bytes > 0 ? '' : '停录超时且文件为空' })
        if (nativeRecord === rec) nativeRecord = null
      }
    }, 20000)
  })
})
app.on('before-quit', () => { if (nativeRecord) { try { nativeRecord.proc.stdin.write('STOP\n') } catch {} } })
