// 摄像头检测 Electron 主进程：窗口 + 摄像头权限放行
// 画面采集在渲染进程用 navigator.mediaDevices.getUserMedia 完成，
// iPhone 连续互通相机 / DJI Action / Pocket（网络摄像头模式）/ USB 摄像头
// 在系统里都表现为普通 videoinput 设备，统一枚举即可。
const { app, BrowserWindow, ipcMain, session, systemPreferences, screen } = require('electron')
const path = require('path')
const net = require('net')
const os = require('os')
const { execFile } = require('child_process')
let win
let popoutWin = null
let prevBounds = null // 窗口模式前的窗口位置/大小，退出时恢复

function createWindow() {
  win = new BrowserWindow({
    width: 980, height: 820, backgroundColor: '#f8fafc', fullscreenable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false
    }
  })
  win.loadFile(path.join(__dirname, 'dist/index.html'))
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
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})
app.on('window-all-closed', () => app.quit())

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
// 界面启动时查询当前系统摄像头授权状态（macOS 有明确状态，Windows 返回 unknown）
ipcMain.handle('camera:permission', () => {
  if (process.platform === 'darwin' && systemPreferences.getMediaAccessStatus) {
    return { status: systemPreferences.getMediaAccessStatus('camera'), platform: process.platform }
  }
  return { status: 'unknown', platform: process.platform }
})

// Apple 来源连接诊断：读系统蓝牙/连续互通相机宣告状态，帮用户判断「连没连上」。
// 只读不弹窗，返回可展示的字段；非 macOS 返回 unsupported。
ipcMain.handle('camera:continuity-diagnose', async () => {
  if (process.platform !== 'darwin') return { ok: false, platform: process.platform, reason: 'unsupported' }
  const diag = { ok: true, platform: 'darwin', bluetooth: null, blePeer: null, wifi: null, camera: null, hint: '' }
  const run = (cmd, args, timeout = 8000) => new Promise(resolve => {
    execFile(cmd, args, { timeout, maxBuffer: 1024 * 1024 }, (err, stdout) => resolve(err ? null : String(stdout || '')))
  })
  // 蓝牙：controller State 是否 On，以及有没有一个 BLE 的 Apple 设备（通常是 iPhone 的 hpp 通道）
  try {
    const bt = await run('/usr/sbin/system_profiler', ['SPBluetoothDataType'])
    if (bt) {
      const stateMatch = bt.match(/State:\s*(\w+)/)
      diag.bluetooth = stateMatch ? stateMatch[1].toLowerCase() : 'unknown'
      // 有 BLE 服务且 Vendor 是 Apple（0x004C）的设备，视为可能连上的 iPhone
      const hasBleApple = /Services:\s*[^<]*<\s*[^>]*BLE/i.test(bt) && /Vendor ID:\s*0x004C/i.test(bt)
      diag.blePeer = hasBleApple
    }
  } catch { /* 蓝牙读不到不致命 */ }
  // Wi-Fi：当前是否连了网络
  try {
    const wifi = await run('/usr/sbin/system_profiler', ['SPAirPortDataType'])
    if (wifi) {
      const net = wifi.match(/Current Network Information:[\s\S]*?Network Type:\s*(\w+)/)
      diag.wifi = net ? true : null
      if (!diag.wifi && /PHY Mode:/.test(wifi)) diag.wifi = true
    }
  } catch { /* ignore */ }
  // 摄像头：系统是否已宣告任何摄像头设备（连续互通相机宣告后这里会列出 iPhone）
  try {
    const cam = await run('/usr/sbin/system_profiler', ['SPCameraDataType'])
    diag.camera = !!cam && /\S/.test(cam.trim())
  } catch { /* ignore */ }
  // 综合提示
  if (!diag.bluetooth || diag.bluetooth !== 'on') {
    diag.hint = '蓝牙没开或读不到：打开 Mac 蓝牙，且 iPhone 蓝牙也开。'
  } else if (!diag.blePeer) {
    diag.hint = '蓝牙已开，但没检测到 iPhone 的蓝牙连接：iPhone 靠近 Mac、两台设备同 Apple ID 且都开蓝牙/Wi-Fi。'
  } else if (!diag.camera) {
    diag.hint = '蓝牙已连上 iPhone，但系统还没宣告连续互通相机：检查 iPhone「设置→通用→隔空播放与连续互通→连续互通相机」开关、横放并锁屏，Mac 端「系统设置→通用→隔空投送与连续互通→连续互通相机」勾选，首次建议 USB 线连一次点「信任」。'
  } else {
    diag.hint = '系统已宣告摄像头：在 App 点「获取权限」后即可识别到 iPhone 并预览。'
  }
  return diag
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
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
    })
    popoutWin.loadFile(path.join(__dirname, 'dist/index.html'), { query: { popout: '1', category: String(category || 'apple'), mode, mirror, circleSize, lanUrl } })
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
