import { createApp } from 'vue'
import App from './App.vue'

// 全局错误兜底（入口层）：mount 抛错 / 未捕获异常 / 未处理 Promise 拒绝 / Vue 渲染错误
// 一律弹框显示错误信息 + 追加写 debug.log（经 preload 的 window.api.debugLog → 主进程 debug:log，
// 与 App.vue writeLog 同一通道、同一格式）。业务错误（没设备/被拒绝/断开等）不走这里，
// 仍只由 App.vue 的 writeLog 写日志、不弹框，避免正常使用时被弹框打扰。
function scrub(text) { // 局域网画面地址可能带账号密码，弹框和日志里都不写明文（同 App.vue scrubLog）
  return String(text ?? '').replace(/(\w+:\/\/)[^/@\s]+@/g, '$1***:***@')
}
let lastKey = '', lastAt = 0, showing = false
function showGlobalError(tag, err, extra = '') {
  if (showing) return // 弹框自身出错时防递归
  showing = true
  try {
    const message = scrub(err?.message || err || '未知错误')
    const stack = scrub(err?.stack || '')
    const detail = [message, extra && scrub(extra), stack && stack !== message ? stack : ''].filter(Boolean).join('\n')
    const key = tag + '|' + message
    const now = Date.now()
    if (key !== lastKey || now - lastAt >= 10000) { // 同一错误连发 10 秒内只记/弹一次
      lastKey = key; lastAt = now
      const line = `${new Date().toLocaleString('zh-CN', { hour12: false })} [${tag}] ` + scrub(JSON.stringify({ message, extra: String(extra || ''), stack }))
      try { window.api?.debugLog?.(line)?.catch?.(() => {}) } catch { /* 无 api（渲染自检/浏览器）时只弹框 */ }
      console.error(`[${tag}]`, detail)
      let box = document.getElementById('global-error-dialog')
      if (!box) {
        box = document.createElement('div')
        box.id = 'global-error-dialog'
        box.setAttribute('role', 'alertdialog')
        box.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(127,29,29,.28);padding:24px;box-sizing:border-box'
        box.innerHTML = '<div style="max-width:640px;width:100%;max-height:80vh;overflow:auto;background:#fff7f7;border:2px solid #e57373;border-radius:16px;padding:20px 22px;color:#7f1d1d;font-family:system-ui,sans-serif;box-sizing:border-box">'
          + '<div style="font-size:17px;font-weight:700;margin-bottom:10px">摄像头检测出错了</div>'
          + '<pre id="global-error-text" style="white-space:pre-wrap;word-break:break-word;font-size:13px;line-height:1.6;margin:0 0 14px"></pre>'
          + '<div style="font-size:12px;margin-bottom:14px">错误已写入 debug.log。关掉这个框可以继续用；反复出现请把 debug.log 发出来排查。</div>'
          + '<button type="button" id="global-error-close" style="border:0;border-radius:999px;background:#c62828;color:#fff;padding:8px 22px;font-size:14px;cursor:pointer">知道了</button></div>'
        document.body.appendChild(box)
        box.querySelector('#global-error-close').addEventListener('click', () => box.remove())
      }
      box.querySelector('#global-error-text').textContent = detail
    }
  } catch { /* 兜底本身绝不能再抛 */ } finally { showing = false }
}

window.addEventListener('error', e => {
  // 只处理脚本未捕获异常；图片/视频等资源加载错误不冒泡到这里，属业务错误只写日志
  if (e.error || e.message) showGlobalError('未捕获错误', e.error || e.message, e.filename ? `${e.filename}:${e.lineno || 0}` : '')
})
window.addEventListener('unhandledrejection', e => showGlobalError('未处理Promise拒绝', e.reason))

try {
  const app = createApp(App)
  app.config.errorHandler = (err, _instance, info) => showGlobalError('界面错误', err, info || '')
  app.mount('#app')
} catch (err) {
  showGlobalError('启动失败', err)
}
