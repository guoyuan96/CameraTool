// 启动自检 + 渲染测试：用 Electron 无头加载 renderer-dist/index.html，
// 断言界面真渲染出来（不是空白页）、无 console 致命错误、无全局错误弹框。
// 双模式：node 直接跑时负责拉起 Electron（Linux 无 DISPLAY 自动套 xvfb-run，Mac/Windows 直接跑）；
// 在 Electron 里跑时执行真正的检查。用法：npm run test:render（先 build 再检查）
const path = require('path')
const fs = require('fs')

const MARKERS = ['摄像头检测', '摄像头来源', '已连过的设备', '检查更新'] // App.vue 标题/来源下拉/已连设备行/检查更新按钮

if (!process.versions.electron) {
  // ---- Node 模式：拉起 Electron 子进程，透传退出码 ----
  const { spawn, spawnSync } = require('child_process')
  let electronBin = process.env.ELECTRON_BIN || null // 可用环境变量指定 electron 二进制（VM 里本项目 electron 未下载完整时借用同版本）
  if (!electronBin) { try { electronBin = require('electron') } catch { console.error('[render-check] 找不到 electron，先 npm install（或设 ELECTRON_BIN）'); process.exit(2) } }
  if (typeof electronBin !== 'string') { console.error('[render-check] electron 路径异常'); process.exit(2) }
  const args = process.platform === 'linux' ? ['--no-sandbox', __filename] : [__filename]
  let cmd = electronBin, cmdArgs = args
  if (process.platform === 'linux' && !process.env.DISPLAY) {
    if (spawnSync('which', ['xvfb-run']).status === 0) { cmd = 'xvfb-run'; cmdArgs = ['-a', electronBin, ...args] }
    else console.error('[render-check] 无 DISPLAY 且无 xvfb-run，直接试跑（多半会失败）')
  }
  const child = spawn(cmd, cmdArgs, { stdio: 'inherit' })
  const killer = setTimeout(() => { console.error('[render-check] 超时 60s，杀掉'); child.kill('SIGKILL') }, 60000)
  child.on('error', e => { clearTimeout(killer); console.error('[render-check] 拉起失败:', e.message); process.exit(2) })
  child.on('exit', code => { clearTimeout(killer); process.exit(code ?? 2) })
} else {
  // ---- Electron 模式：真加载界面检查 ----
  const { app, BrowserWindow } = require('electron')
  const indexHtml = path.join(__dirname, '..', 'renderer-dist', 'index.html')
  const fail = msg => { console.error('[render-check] FAIL:', msg); app.exit(1) }
  if (!fs.existsSync(indexHtml)) { console.error('[render-check] FAIL: renderer-dist/index.html 不存在，先 npm run build'); process.exit(1) }
  app.disableHardwareAcceleration()
  const consoleErrors = []
  const overall = setTimeout(() => fail('整体超时 25s 未完成检查'), 25000)
  app.whenReady().then(async () => {
    const win = new BrowserWindow({
      show: false, width: 1120, height: 800,
      webPreferences: { backgroundThrottling: false, contextIsolation: true, nodeIntegration: false }
    })
    win.webContents.on('console-message', (event, level, message) => {
      // Electron 33: event.level 为 'error'/'warning' 等字符串；旧签名 level 为数字（3=error）
      const lvl = typeof level === 'number' ? level : (event && event.level)
      const msg = typeof message === 'string' ? message : (event && event.message) || ''
      if (lvl === 3 || lvl === 'error') consoleErrors.push(msg)
    })
    win.webContents.on('did-fail-load', (_e, code, desc) => fail(`页面加载失败 ${code} ${desc}`))
    win.webContents.on('render-process-gone', (_e, d) => fail(`渲染进程没了: ${d.reason}`))
    try {
      await win.loadFile(indexHtml)
      await new Promise(r => setTimeout(r, 2000)) // 等 Vue mount + onMounted 轮询跑几轮，致命错误会冒出来
      const result = await win.webContents.executeJavaScript(`(() => {
        const appEl = document.getElementById('app')
        return {
          text: document.body ? document.body.innerText : '',
          appChildren: appEl ? appEl.childElementCount : 0,
          hasErrorDialog: !!document.getElementById('global-error-dialog'),
          errorText: (document.getElementById('global-error-text') || {}).textContent || ''
        }
      })()`)
      clearTimeout(overall)
      const problems = []
      if (!result.appChildren) problems.push('#app 是空的（空白页，Vue 没挂上）')
      if (!result.text || result.text.trim().length < 20) problems.push(`页面文字太少（${(result.text || '').trim().length} 字），疑似空白页`)
      for (const m of MARKERS) if (!result.text.includes(m)) problems.push(`DOM 缺关键文字「${m}」`)
      if (result.hasErrorDialog) problems.push(`出现全局错误弹框: ${result.errorText.slice(0, 300)}`)
      if (consoleErrors.length) problems.push(`console error ${consoleErrors.length} 条: ${consoleErrors.join(' | ').slice(0, 500)}`)
      if (problems.length) fail(problems.join('；'))
      console.log(`[render-check] PASS 标记 ${MARKERS.join('/')} 全在，页面文字 ${result.text.trim().length} 字，无 console error，无错误弹框`)
      app.exit(0)
    } catch (e) { clearTimeout(overall); fail(String(e && e.message || e)) }
  }).catch(e => fail(String(e && e.message || e)))
}
