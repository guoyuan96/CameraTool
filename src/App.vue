<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { APP_VERSION, checkForUpdate } from './update-check.js'
const appVersion = APP_VERSION
const updateChecking = ref(false), updateMsg = ref(''), updateUrl = ref('')
async function checkUpdate() {
  if (updateChecking.value) return
  updateChecking.value = true; updateMsg.value = '正在检查更新…'; updateUrl.value = ''
  try { const r = await checkForUpdate('CameraTool'); updateMsg.value = r.message; updateUrl.value = r.status === 'available' ? r.url : '' }
  catch (e) { updateMsg.value = String(e?.message || e) }
  finally { updateChecking.value = false }
}
function openUpdateDownload() { if (updateUrl.value) window.open(updateUrl.value, '_blank') }


const devices = ref([])          // 所有可用 videoinput：iPhone连续互通/Action/Pocket/USB
const rawCount = ref(0)          // 系统报告的 videoinput 总数（含无权限时无 deviceId 的占位项）
const selectedId = ref('')
const status = ref('选好摄像头来源后点「获取权限」，本 App 按来源找设备：Apple 只找 iPhone 互联，相机/USB 枚举有线，监控连局域网画面。')
const error = ref('')
const running = ref(false)
const requesting = ref(false)    // 请求权限进行中：按钮禁用并显示「请求中…」
const refreshing = ref(false)    // 刷新设备进行中
const starting = ref(false)      // 打开摄像头进行中
const checked = ref(false)       // 是否已枚举过一次（区分「还没查」和「查了没有」）
const permissionState = ref('unknown') // granted/denied/restricted/not-determined/unknown
const actual = ref(null)         // 实际分辨率/帧率（track.getSettings）
const measuredFps = ref(0)       // 实测帧率（数真实视频帧，不信标称值）
const mode = ref(new URLSearchParams(location.search).get('mode') === 'circle' ? 'circle' : 'normal') // normal=普通预览 circle=圆形头像；随时可切，与有没有预览/全屏/独立窗口无关
const circleSize = ref(Math.min(480, Math.max(160, Number(new URLSearchParams(location.search).get('circleSize')) || 320))) // 圆形头像直径 px
const mirror = ref(new URLSearchParams(location.search).get('mirror') === '1') // 镜像默认关，普通画面
const _params = new URLSearchParams(location.search)
const isPopout = _params.get('popout') === '1'
const category = ref(_params.get('category') || 'apple')    // apple/camera/usb/monitor
const videoEl = ref(null)
const stageEl = ref(null)
const isFullscreen = ref(false)
const recording = ref(false)
const startingRecord = ref(false) // 录制启动中（打开麦克风）：按钮禁用防连点
const requestLog = ref('') // 获取权限按钮下方的文本框：只显示「时:分:秒 已发送请求」，每次点击更新秒数
const recordSeconds = ref(0)
const popoutActive = ref(false) // 独立窗口已打开：主窗四按钮经 IPC 控制独立窗画面
const popoutRunning = ref(false)
const popoutRecording = ref(false)
const popoutRecordSeconds = ref(0) // 独立窗回报的当前录制秒数，主窗按钮/统计同步显示
// 打开相机计时：拿到画面（running 变 true / 独立窗回报 running）开始计，点「停止」结束统计。
// 拖出独立窗口、关独立窗回主窗都算同一次打开，计时不清零、不中断；切来源/设备断开才结束本次。
const cameraSeconds = ref(0)
const totalRecordSeconds = ref(0) // 本次打开相机期间录制总时长（已完成录制累加）
const lastRecordSeconds = ref(0)  // 最近一次录制时长
let cameraTimer = null, cameraStartedAt = 0, cameraSessionActive = false
let recordStartedAt = 0
let popoutWasRunning = false, popoutStoppedByUser = false, resumingFromPopout = false
let popoutReturn = null // 拖出时记下的来源/选中设备/局域网地址，关独立窗后按原样恢复主窗预览
function formatDuration(sec) {
  const t = Math.max(0, Math.floor(Number(sec) || 0))
  const h = String(Math.floor(t / 3600)).padStart(2, '0')
  const m = String(Math.floor(t % 3600 / 60)).padStart(2, '0')
  const ss = String(t % 60).padStart(2, '0')
  return `${h}:${m}:${ss}`
}
function cameraElapsed() {
  return cameraSessionActive && cameraStartedAt
    ? Math.max(0, Math.floor((Date.now() - cameraStartedAt) / 1000))
    : cameraSeconds.value
}
function currentRecordSeconds() {
  if (popoutRecording.value) return popoutRecordSeconds.value
  if (recording.value && recordStartedAt) return Math.max(0, Math.floor((Date.now() - recordStartedAt) / 1000))
  return recordSeconds.value
}
function displayRecordSeconds() {
  if (recording.value || popoutRecording.value) return currentRecordSeconds()
  return totalRecordSeconds.value || lastRecordSeconds.value
}
function beginCameraSession(elapsedSec = 0) {
  if (cameraSessionActive) return
  cameraSessionActive = true
  cameraStartedAt = Date.now() - Math.max(0, elapsedSec) * 1000
  cameraSeconds.value = Math.max(0, Math.floor(elapsedSec))
  totalRecordSeconds.value = 0
  lastRecordSeconds.value = 0
  if (!recording.value) recordSeconds.value = 0
  if (!popoutRecording.value) popoutRecordSeconds.value = 0
  if (cameraTimer) clearInterval(cameraTimer)
  cameraTimer = setInterval(() => { cameraSeconds.value = cameraElapsed() }, 500)
}
// 结束本次打开统计，返回 { camera, record }；录制总时长含正在录的当前一段（落盘完成时再累加进 total，不重复计）
function endCameraSession() {
  if (!cameraSessionActive) return null
  cameraSeconds.value = cameraElapsed()
  const stats = {
    camera: cameraSeconds.value,
    record: totalRecordSeconds.value + ((recording.value || popoutRecording.value) ? currentRecordSeconds() : 0)
  }
  cameraSessionActive = false
  cameraStartedAt = 0
  if (cameraTimer) { clearInterval(cameraTimer); cameraTimer = null }
  return stats
}
function statsText(stats) {
  if (!stats) return ''
  return `打开相机 ${formatDuration(stats.camera)}，录制共 ${formatDuration(stats.record)}。`
}
const windowMode = ref(false)   // 窗口模式：预览占满应用窗口，应用窗口贴合屏幕工作区（不遮菜单栏/Dock）
// 监控摄像头走局域网：画面地址（MJPEG/快照图/MP4）、扫描到的局域网设备、当前网络画面类型
const lanUrl = ref(_params.get('lanUrl') || '')
const lanCandidates = ref([])
const scanning = ref(false)
const networkMode = ref('')      // ''=本机设备 | 'img'=MJPEG/快照 | 'video'=MP4/WebM
const networkUrl = ref('')
const networkHost = ref('')
const isSnapshot = ref(false)    // 快照图地址：定时刷新取新图
const lanImgEl = ref(null)
// Apple 来源：后台每秒查系统摄像头列表，出现自动打开（已点获取权限/开始预览后），断开自动重等；界面不显示监测行
const appleWatching = ref(false)
const appleRecognized = ref(null)
const appleAutoOpen = ref(false)
let appleWatchTimer = null
let applePolling = false
const appleProbedIds = new Set()
const nativeFrame = ref('')   // 原生 AVFoundation helper 的 JPEG 帧（Chromium 枚举不到 iPhone 时走这条）
const nativeRunning = ref(false)
const nativeId = ref('')
let nativeFrameCount = 0
const nativeDevices = ref([])     // 原生 AVFoundation 枚举到的完整设备列表（含 modelID/isContinuity），用于已连过设备一键连接 + 连接回执
const nativeConnected = ref(null) // 连接回执：最近一次检测到的连续互通设备（iPhone）信息，null=未检测到
// debug 面板已关（功能正常，不再前台展示）：日志只写错误，不写每秒枚举变量。
// 任何点击/功能操作的错误提示（error 行、失败类状态行、未捕获异常、原生 helper 报错）
// 全部追加落盘到 debug.log（只追加，永不覆盖/清空/轮转），界面只在状态行下显示日志路径和大小。
// 大小统一 0.00MB 格式，打开 App 时刷新一次；之后每追加一行按字节数累加，不再轮询读文件。
const logFile = ref('~/Library/Application Support/camera-check-v2/debug.log')
const logSize = ref(0) // 字节；打开 App 时 refreshLogInfo 刷新为真实大小
function formatLogSize(n) {
  return `${((n || 0) / 1024 / 1024).toFixed(2)}MB`
}
function scrubLog(text) { // 局域网画面地址可能带账号密码，日志里绝不写明文
  return String(text ?? '').replace(/(\w+:\/\/)[^/@\s]+@/g, '$1***:***@')
}
let lastLogKey = '', lastLogAt = 0
function writeLog(tag, detail) {
  const body = typeof detail === 'string' ? detail : JSON.stringify(detail ?? {})
  const key = tag + '|' + body
  const now = Date.now()
  if (key === lastLogKey && now - lastLogAt < 10000) return // 同一错误连发（如每秒轮询）10 秒内只记一次
  lastLogKey = key; lastLogAt = now
  const line = `${new Date().toLocaleString('zh-CN', { hour12: false })} [${tag}] ` + scrubLog(body)
  window.api?.debugLog?.(line).then(r => {
    if (r?.file) logFile.value = r.file
    if (typeof r?.size === 'number') logSize.value = r.size
    else logSize.value += new TextEncoder().encode(line).length + 1 // 旧主进程不回大小：按本次追加的字节数累加
  }).catch(() => {})
}
// 旧 dbg 调用点保留：常规轮询/能力变量不再落盘，只记带 error 的和失败类标签
function dbg(tag, vars) {
  if (vars?.error || /失败|出错|错误|无声音/.test(tag)) writeLog(tag, vars)
  else if (tag === 'api接口' && !vars?.hasApi) writeLog('接口未加载', vars)
}
// 打开 App 时刷新一次日志大小：优先主进程 debug:info；旧主进程没有这个 IPC 时，
// 界面直接 fetch 本机 debug.log 读字节数（file:// 页面可读 file://，已实测），热更新即可显示真实大小，不用打包。
async function refreshLogInfo() {
  try {
    const r = await window.api?.debugLogInfo?.()
    if (r?.ok && typeof r.size === 'number') { if (r.file) logFile.value = r.file; logSize.value = r.size; return }
  } catch { /* 旧主进程无此 IPC，走下面直接读文件 */ }
  try {
    const home = decodeURIComponent(location.pathname).match(/^(\/(?:Users|home)\/[^/]+)\//)?.[1]
    if (!home) return
    const resp = await fetch('file://' + home + '/Library/Application%20Support/camera-check-v2/debug.log', { cache: 'no-store' })
    logSize.value = resp.ok ? (await resp.arrayBuffer()).byteLength : 0
  } catch { logSize.value = 0 } // 文件还不存在 = 0.00MB
}
// 错误提示全进日志：error 行一变就记；状态行只记失败类（正常状态不刷日志）
watch(error, v => { if (v) writeLog('错误提示', v) })
watch(status, v => {
  if (v && v !== error.value && /失败|出错|错误|断开|没有数据|无声音|打不开|未打开|没连上|无法|被拒绝|未识别到/.test(v)) writeLog('状态', v)
})     // 无权限时已逐台核对过真实名字的设备，避免每秒重复打开错来源摄像头
let snapshotTimer = null
let recordDrawTimer = null

let stream = null
let currentDeviceId = '' // 当前预览流的 deviceId，避免重复打开同一台摄像头导致连续互通闪断
let frameCount = 0, fpsTimer = null, rvfcId = null
let refreshPromise = null
let openSeq = 0 // 切来源/停止时递增，旧来源未完成的打开结果一律作废，不串台、不卡按钮
let recorder = null, recordChunks = [], recordTimer = null
let micStream = null // 录制专用麦克风流：只进录制文件，不进预览（预览 video 已 muted，防回声）
let recordSeq = 0 // 停止/切来源时递增，麦克风打开途中被停止则作废这次录制

const CATEGORY_LABELS = {
  apple: 'Apple产品',
  camera: '相机',
  usb: 'USB摄像头',
  monitor: '监控摄像头'
}
const CONNECT_HINT = {
  apple: 'Apple产品：iPhone 靠近 Mac，系统识别到互联摄像头后点「获取权限」。',
  camera: '相机：用 USB 线连 Mac（有网络摄像头模式先选上），点「获取权限」直接枚举有线设备。',
  usb: 'USB摄像头：插上 USB 线，点「获取权限」直接枚举有线设备。',
  monitor: '监控摄像头：填同一局域网的画面地址连接，或点「扫描局域网」找设备；有线插上的监控摄像头也能直接枚举。'
}
const DENIED_TEXT = '摄像头权限被拒绝：请到「系统设置 → 隐私与安全性 → 摄像头」打开本 App，然后点「获取权限」。如果列表里没有本 App 或点了仍不弹窗，在终端执行 tccutil reset Camera com.guoyuan.camera-check 后重开 App 再点「获取权限」。'

// 按系统读取到的设备名归类；型号直接显示设备名原文，不另编型号
function classify(label) {
  const t = (label || '').toLowerCase()
  if (/iphone|ipad|mac|continuity|连续互通|facetime/.test(t)) return 'apple'
  if (/hikvision|海康|ezviz|萤石|xiaomi|小米|监控|ipc|imou|乐橙/.test(t)) return 'monitor'
  if (/dji|action|pocket|osmo|nikon|尼康|fujifilm|富士|canon|佳能|sony|索尼|gopro|insta360/.test(t)) return 'camera'
  return 'usb'
}
// Chromium 枚举 USB 摄像头时会在名字后附厂商:产品编号，如「2K USB Camera (2bdf:028a)」：
// 2bdf=厂商编号、028a=产品编号，是同一台设备的身份证号，不是另一台、也不是型号名。
// 界面只显示干净名字「2K USB Camera」；编号拆出来存 vendorId/productId 后台保留，
// 匹配设备时用 deviceId/uniqueID 优先、厂商+产品编号其次、干净名字兜底，保证点已连设备能打开有画面。
// 原生 AVFoundation 枚举给的名字不带编号后缀，两边清洗后同名去重，不再记成两条。
function parseUsbIds(raw) {
  const m = String(raw || '').match(/\(([0-9a-fA-F]{4}):([0-9a-fA-F]{4})\)\s*$/)
  return m ? { vendorId: m[1].toLowerCase(), productId: m[2].toLowerCase() } : { vendorId: '', productId: '' }
}
function cleanLabel(raw) {
  return String(raw || '').replace(/\s*\([0-9a-fA-F]{4}:[0-9a-fA-F]{4}\)\s*$/, '').trim()
}
const filtered = computed(() => devices.value.filter(d => d.type === category.value))
const selected = computed(() => devices.value.find(d => d.deviceId === selectedId.value) || null)
// 型号框：只写真实型号（系统设备名原文）或「没有获取到任何设备」，
// 不带时间、不带「刷新结果：」前缀。无权限时系统给的占位名（摄像头 1）不是型号，不写。
const modelText = ref('没有获取到任何设备')
// 来源与型号的对应：来源只是类别过滤器，不是预先绑定的某一台。
// 设备先按系统报告的真实名字归类（classify；连续互通设备由原生枚举 isContinuity 判定为 Apple），
// 型号框只显示当前来源类别下正在预览的那台、或该类别当前选中那台的真实名字；
// 别的类别的设备名绝不写进型号框，该类别没有设备就写「没有获取到任何设备」。
function syncModel() {
  const actualLabel = actual.value?.label && actual.value.type === category.value
    ? actual.value.label : ''
  const selectedLabel = selected.value?.hasLabel && selected.value.type === category.value
    ? selected.value.label : ''
  modelText.value = actualLabel || selectedLabel || '没有获取到任何设备'
}
// 已连过的设备（替代手动选择摄像头）：系统识别到带真实名字的设备、或成功打开预览的设备
// 记到本机。型号框旁边直接放按钮，点一台 = 切到它的来源 + 发送权限请求 + 只连这一台。
// 设备少（<=4 台）直接平铺按钮；多了（5 台以上）才收进下拉列表。
// 兼容旧版 camera-check-history 记录（uniqueID/label/modelID/isContinuity），合并进来不丢。
function loadIgnored() {
  try { const a = JSON.parse(localStorage.getItem('knownCamerasIgnored') || '[]'); return Array.isArray(a) ? a : [] } catch { return [] }
}
function loadKnown() {
  const out = []
  const push = (d) => {
    if (!d || !d.label || !CATEGORY_LABELS[d.type]) return
    const ids = parseUsbIds(d.rawLabel || d.label)
    const entry = { ...d, label: cleanLabel(d.label), rawLabel: d.rawLabel || d.label,
      vendorId: (d.vendorId || ids.vendorId || '').toLowerCase(), productId: (d.productId || ids.productId || '').toLowerCase() }
    const old = out.find(x => x.label === entry.label && x.type === entry.type)
    if (old) { // 带编号后缀与不带后缀是同一台：合并标识，不记两条
      for (const k of ['deviceId','uniqueID','vendorId','productId','modelID','rawLabel']) if (!old[k] && entry[k]) old[k] = entry[k]
      old.isContinuity = old.isContinuity || entry.isContinuity
      return
    }
    out.push(entry)
  }
  try {
    const a = JSON.parse(localStorage.getItem('knownCameras') || '[]')
    if (Array.isArray(a)) a.forEach(push)
  } catch {}
  try {
    const h = JSON.parse(localStorage.getItem('camera-check-history') || '[]')
    if (Array.isArray(h)) h.forEach(x => push({
      label: x.label, rawLabel: x.rawLabel || x.label, type: x.isContinuity ? 'apple' : classify(x.label),
      deviceId: x.uniqueID || '', uniqueID: x.uniqueID || '',
      vendorId: x.vendorId || '', productId: x.productId || '',
      isContinuity: !!x.isContinuity, modelID: x.modelID || '', lastAt: x.at || 0
    }))
  } catch {}
  return out.slice(0, 10)
}
const knownDevices = ref(loadKnown())
const ignoredKnown = ref(loadIgnored()) // 点叉删掉的设备：自动枚举不再记回来，成功连接一次才恢复
let preferredKnown = null // 点已连过设备后锁定的那一台：只连它，不拿同类别别的设备充数
const pendingKnownConnect = ref(false) // 已点一键连接但设备还没出现：出现时自动打开
async function loadKnownFromFile() {
  try {
    const r = await window.api?.knownLoad?.()
    if (!r?.ok) return
    const merged = loadKnown()
    for (const d of r.devices || []) {
      if (!d?.label || !CATEGORY_LABELS[d.type]) continue
      const e = { ...d, label: cleanLabel(d.label) }
      if (!merged.some(x => x.label === e.label && x.type === e.type)) merged.push(e)
    }
    knownDevices.value = merged.slice(0, 10)
    for (const k of r.ignored || []) if (!ignoredKnown.value.includes(k)) ignoredKnown.value.push(k)
    saveKnown()
  } catch {}
}
function saveKnown() {
  // 主进程落盘 userData/known-devices.json：localStorage 按页面来源分区，
  // 包内界面与桌面热更新界面来源不同，只存 localStorage 换来源已连设备就没了。
  window.api?.knownSave?.({ devices: knownDevices.value.slice(0, 10), ignored: ignoredKnown.value }).catch(() => {})
  try { localStorage.setItem('knownCameras', JSON.stringify(knownDevices.value.slice(0, 10))) } catch {}
  try {
    localStorage.setItem('camera-check-history', JSON.stringify(knownDevices.value.slice(0, 20).map(d => ({
      uniqueID: d.uniqueID || d.deviceId || '', label: d.label, rawLabel: d.rawLabel || d.label,
      vendorId: d.vendorId || '', productId: d.productId || '', modelID: d.modelID || '',
      isContinuity: !!d.isContinuity, at: d.lastAt || Date.now()
    }))))
  } catch {}
}
function rememberDevice(rawLabel, type, deviceId = '', touch = false, meta = {}) {
  const label = cleanLabel(rawLabel)
  if (!label || !CATEGORY_LABELS[type] || /^(摄像头|Camera) \d+$/i.test(label)) return
  const key = label + '|' + type
  if (!touch && ignoredKnown.value.includes(key)) return // 用户点叉删过：自动枚举不记回来
  if (touch && ignoredKnown.value.includes(key)) { // 成功打开预览才恢复记录
    ignoredKnown.value = ignoredKnown.value.filter(k => k !== key)
    try { localStorage.setItem('knownCamerasIgnored', JSON.stringify(ignoredKnown.value)) } catch {}
  }
  const ids = parseUsbIds(meta.rawLabel || rawLabel)
  const old = knownDevices.value.find(d => d.label + '|' + d.type === key)
  const vendorId = (meta.vendorId || ids.vendorId || old?.vendorId || '').toLowerCase()
  const productId = (meta.productId || ids.productId || old?.productId || '').toLowerCase()
  if (old && !touch && (!deviceId || old.deviceId === deviceId) &&
      (!vendorId || old.vendorId === vendorId)) return // 每秒枚举不重排按钮
  const entry = {
    label, rawLabel: meta.rawLabel || rawLabel, type, deviceId: deviceId || old?.deviceId || '',
    uniqueID: meta.uniqueID || old?.uniqueID || '', isContinuity: !!(meta.isContinuity ?? old?.isContinuity),
    vendorId, productId,
    modelID: meta.modelID || old?.modelID || '', lastAt: Date.now()
  }
  knownDevices.value = [entry, ...knownDevices.value.filter(d => d.label + '|' + d.type !== key)].slice(0, 10)
  saveKnown()
}
function rememberEnumerated(list) {
  for (const d of list || []) if (d.hasLabel) rememberDevice(d.rawLabel || d.label, d.type, d.deviceId, false, d)
}
function preferredIn(list) {
  if (!preferredKnown) return null
  const cands = (list || []).filter(d => d.hasLabel && d.type === preferredKnown.type)
  return cands.find(d => preferredKnown.deviceId && d.deviceId === preferredKnown.deviceId)
    || cands.find(d => preferredKnown.vendorId && preferredKnown.productId &&
        d.vendorId === preferredKnown.vendorId && d.productId === preferredKnown.productId)
    || cands.find(d => cleanLabel(d.label) === cleanLabel(preferredKnown.label)) || null
}
// 已连设备右上角叉号：删掉这条记录。设备还插着时自动枚举不会马上记回来；
// 下次成功连接预览时才重新记。正在预览的设备删记录不影响当前画面。
function removeKnown(d) {
  if (!d) return
  const key = cleanLabel(d.label) + '|' + d.type
  knownDevices.value = knownDevices.value.filter(x => cleanLabel(x.label) + '|' + x.type !== key)
  if (!ignoredKnown.value.includes(key)) ignoredKnown.value = [...ignoredKnown.value, key].slice(-20)
  try { localStorage.setItem('knownCamerasIgnored', JSON.stringify(ignoredKnown.value)) } catch {}
  if (preferredKnown && cleanLabel(preferredKnown.label) === cleanLabel(d.label) && preferredKnown.type === d.type) {
    preferredKnown = null; pendingKnownConnect.value = false
  }
  saveKnown()
  status.value = `已删除已连过的设备「${cleanLabel(d.label)}」，下次成功连接时会重新记。`
}
const grantedPrefix = () => (permissionState.value === 'granted' ? '已获得摄像头权限，' : '')

// 只枚举不请求权限：无权限时系统可能只给占位项（deviceId 为空），这类不进列表，只记 rawCount
async function enumerateOnly() {
  const all = await navigator.mediaDevices.enumerateDevices()
  const inputs = all.filter(d => d.kind === 'videoinput')
  const list = inputs.filter(d => d.deviceId).map((d, i) => ({
    deviceId: d.deviceId,
    label: d.label ? cleanLabel(d.label) : `摄像头 ${i + 1}`, // 界面只显示干净名字
    rawLabel: d.label || '', ...parseUsbIds(d.label), // 厂商/产品编号后台保留用于匹配
    hasLabel: !!d.label,
    type: classify(d.label)
  }))
  return { list, raw: inputs.length }
}

// 选中项必须落在当前类别里，否则选当前类别第一个
function syncSelection() {
  if (filtered.value.some(d => d.deviceId === selectedId.value)) return
  selectedId.value = filtered.value[0]?.deviceId || ''
}

// 枚举结果 → 状态行文案。区分：无设备 / 已授权但该类别无设备 / 有设备未授权
function setStatusFromDevices() {
  if (running.value) { status.value = `预览中：${selected.value?.label || actual.value?.label || '摄像头'}`; return }
  const total = devices.value.length
  if (total === 0) {
    if (rawCount.value > 0 && permissionState.value !== 'granted') {
      status.value = '检测到摄像头设备，但尚未获得权限：点「获取权限」，在系统弹窗中点「允许」后即可看到设备名并预览。'
    } else {
      status.value = `${grantedPrefix()}未检测到摄像头，请先连接设备：${CONNECT_HINT[category.value]}Mac 识别到后再点「获取权限」。无设备时点「获取权限」也拿不到画面。`
    }
  } else if (filtered.value.length === 0) {
    status.value = `${grantedPrefix()}找到 ${total} 个摄像头，但「${CATEGORY_LABELS[category.value]}」类别下没有设备：请切换摄像头来源，或连接该类设备后点「获取权限」。`
  } else {
    status.value = `${grantedPrefix()}找到 ${total} 个摄像头（当前类别 ${filtered.value.length} 个），点「开始预览」打开。`
  }
}

// getUserMedia 失败按原因给状态行，绝不静默清空
function reportMediaError(e, action) {
  const name = e?.name || ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    permissionState.value = 'denied'
    error.value = DENIED_TEXT
    status.value = DENIED_TEXT
  } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    error.value = '没有获取到任何设备：先连接设备让 Mac 识别到摄像头，再点「获取权限」。'
    status.value = `${grantedPrefix()}未检测到摄像头，请先连接设备：${CONNECT_HINT[category.value]}Mac 识别到后再点「获取权限」。无设备时点「获取权限」也拿不到画面。`
  } else if (name === 'NotReadableError' || name === 'AbortError') {
    error.value = '摄像头无法读取，可能被其他软件占用：关闭占用摄像头的软件后点「开始预览」重试。'
    status.value = error.value
  } else {
    error.value = `${action}失败：${name || e?.message || e}`
    status.value = `${action}失败，原因见上一行；连接好设备后点「开始预览」重试。`
  }
}

// 把一条已打开的流直接挂到预览区并保持活着，绝不先 stop 再重开：
// iPhone 连续互通一旦停流就会断开连接（手机上闪一下「已连接/已断开」），必须保留同一条流预览。
async function adoptStream(newStream, device) {
  if (stream && stream !== newStream) {
    stream.getTracks().forEach(t => { t.onended = null; t.stop() })
  }
  stream = newStream
  const track = stream.getVideoTracks()[0]
  currentDeviceId = track?.getSettings?.().deviceId || device?.deviceId || ''
  // 按来源判断：打开的设备必须属于当前选的来源，绝不自动切类别拿别的摄像头充数
  if (device) selectedId.value = device.deviceId
  track.onended = () => {
    const wasApple = category.value === 'apple' && (device?.type === 'apple' || classify(device?.label || track.label || '') === 'apple')
    const stats = endCameraSession()
    stopStream()
    if (wasApple) {
      appleRecognized.value = false
      error.value = ''
      status.value = `iPhone 互联摄像头已断开。${statsText(stats)}`
      startAppleWatch()
    } else {
      status.value = `摄像头已断开：重新连接设备后点「开始预览」。${statsText(stats)}`
      refreshDevices({ auto: true })
    }
  }
  await upgradeToHighest(track)
  if (fpsTimer) { clearInterval(fpsTimer); fpsTimer = null }
  if (rvfcId && videoEl.value?.cancelVideoFrameCallback) videoEl.value.cancelVideoFrameCallback(rvfcId)
  rvfcId = null
  await nextTick()
  if (videoEl.value) {
    videoEl.value.srcObject = stream
    await videoEl.value.play().catch(() => {})
    if (!videoEl.value.videoWidth) { // 请求到了流但画面还没出来：等首帧再播一次，不假报预览中无画面
      await new Promise(r => {
        const done = () => r()
        videoEl.value.addEventListener('loadedmetadata', done, { once: true })
        setTimeout(done, 1500)
      })
      await videoEl.value.play().catch(() => {})
    }
  }
  const st = track.getSettings ? track.getSettings() : {}
  actual.value = {
    width: st.width || videoEl.value?.videoWidth || 0,
    height: st.height || videoEl.value?.videoHeight || 0,
    label: device?.label || cleanLabel(track.label || ''), // 优先枚举到的干净设备名，track.label 可能是编号后缀或不透明标识
    type: device?.type || classify(track.label || '')
  }
  running.value = true
  rememberDevice(device?.rawLabel || track.label || actual.value.label, actual.value.type, currentDeviceId, true, device || {})
  pendingKnownConnect.value = false
  syncModel()
  status.value = `预览中：${device?.label || actual.value.label || '摄像头'}`
  startFpsMeter()
}

function videoConstraints(deviceId) {
  // 必须带分辨率约束：不带时 Chromium 按默认 640×480 打开，2K USB 摄像头也只给 640。
  // 用 ideal 请求 4K 上限，浏览器按 fitness 选设备能给的最高档（2K 设备给 2560×1440，
  // 达不到的设备自动降到它自己的最高档，不会因 exact 达不到而打开失败）。
  // 不约束帧率，避免为凑 30fps 被降到低分辨率档；界面仍只报实际分辨率和实测帧率。
  const video = { width: { ideal: 3840 }, height: { ideal: 2160 } }
  if (deviceId) video.deviceId = { exact: deviceId }
  return { audio: false, video }
}

// 打开后按 track 能力再核一遍：能力上限明显高于当前档时 applyConstraints 升到最高档。
// 覆盖探测流直接 adopt 的路径（探测时若被驱动给了低档，这里补升）；
// exact 组合不存在（宽高上限不在同一模式）时退 ideal，仍失败就保留当前流不中断预览。
async function upgradeToHighest(track) {
  if (!track?.getCapabilities || !track.applyConstraints) return
  try {
    const caps = track.getCapabilities() || {}
    const st = track.getSettings ? track.getSettings() : {}
    const targetW = Math.min(caps.width?.max || 0, 3840)
    const targetH = Math.min(caps.height?.max || 0, 2160)
    dbg('分辨率能力', { label: track.label || '', current: `${st.width || 0}x${st.height || 0}`, capMax: `${caps.width?.max || 0}x${caps.height?.max || 0}` })
    if (!targetW || !targetH) return
    if (targetW <= (st.width || 0) * 1.02 && targetH <= (st.height || 0) * 1.02) return
    const base = st.deviceId ? { deviceId: { exact: st.deviceId } } : {}
    try {
      await track.applyConstraints({ ...base, width: { exact: targetW }, height: { exact: targetH } })
    } catch {
      await track.applyConstraints({ ...base, width: { ideal: targetW }, height: { ideal: targetH } })
    }
    const after = track.getSettings ? track.getSettings() : {}
    dbg('分辨率升级后', { label: track.label || '', actual: `${after.width || 0}x${after.height || 0}` })
  } catch (e) {
    dbg('分辨率升级失败保留当前流', { label: track.label || '', error: e?.name || String(e?.message || e) })
  }
}

// 打开指定设备并预览；已在预览同一台时直接返回，不停流重开（防连续互通闪断）
async function openDevice(deviceId) {
  if (running.value && currentDeviceId && currentDeviceId === deviceId) return true
  if (starting.value) return false
  const device = devices.value.find(d => d.deviceId === deviceId) || null
  const seq = ++openSeq
  stopStream()
  starting.value = true
  status.value = `正在打开「${device?.label || '摄像头'}」…`
  try {
    const newStream = await navigator.mediaDevices.getUserMedia(videoConstraints(deviceId))
    if (seq !== openSeq) { newStream.getTracks().forEach(t => t.stop()); return false } // 已切来源，旧流作废
    permissionState.value = 'granted'
    await adoptStream(newStream, device)
    return true
  } catch (e) {
    if (seq === openSeq) reportMediaError(e, '打开摄像头')
    return false
  } finally {
    if (seq === openSeq) starting.value = false
  }
}

// 只枚举不打开：插拔/启动时更新列表。打开摄像头一律走 openByCategory 按来源判断，
// 不再用无 deviceId 的 getUserMedia 拿默认摄像头（那会打开错来源的设备）。
async function refreshDevices(opts = {}) {
  if (refreshPromise) return refreshPromise
  refreshPromise = (async () => {
    refreshing.value = true
    try {
      const { list, raw } = await enumerateOnly()
      devices.value = list
      rawCount.value = raw
      checked.value = true
      rememberEnumerated(list)
      syncSelection()
      syncModel()
      if (!(opts.auto && running.value) && !opts.keepStatus) setStatusFromDevices()
      if (opts.auto && pendingKnownConnect.value && !running.value && !starting.value && !requesting.value) {
        const pref = preferredIn(list)
        if (pref && pref.type === category.value) openDevice(pref.deviceId)
      }
      return list.length > 0
    } catch (e) {
      syncModel()
      error.value = `枚举摄像头失败：${e?.name || e?.message || e}`
      status.value = '枚举摄像头失败，原因见上一行；连接好设备后点「开始预览」重试。'
      return false
    } finally {
      refreshing.value = false
      refreshPromise = null
    }
  })()
  return refreshPromise
}


// ===== Apple 来源后台识别 =====
// 每秒查系统摄像头列表，识别到自动打开；界面不显示监测行，只在状态行报结果。
function appleOthersText() {
  const others = devices.value.filter(d => d.hasLabel && d.type !== 'apple').map(d => d.label)
  if (others.length) return `系统当前只识别到：${others.join('、')}`
  if (devices.value.length) return '系统当前识别到的摄像头都还没拿到设备名（未授权）'
  return '系统当前一个摄像头都没识别到'
}
async function nativeList() {
  try { const r = await window.api?.nativeList?.(); return r || { ok:false, error:'native 接口未加载', devices:[] } }
  catch(e){ return { ok:false, error:String(e?.message||e), devices:[] } }
}
async function startNative(dev) {
  if (nativeRunning.value && nativeId.value === dev.uniqueID) return true
  const r = await window.api?.nativeStart?.(dev.uniqueID)
  if (!r?.ok) { error.value = `原生连续互通打开失败：${r?.error||'helper 未响应'}`; status.value = error.value; return false }
  nativeRunning.value = true; nativeId.value = dev.uniqueID; running.value = true
  appleRecognized.value = true
  rememberDevice(dev.label, 'apple', dev.uniqueID, true, dev) // 记录到「已连过的设备」，下次一键连接
  pendingKnownConnect.value = false
  actual.value = { width: dev.maxWidth||0, height: dev.maxHeight||0, label: dev.label, type: 'apple' }
  modelText.value = dev.label; error.value = ''
  status.value = `预览中：${dev.label}（原生 AVFoundation）`
  nativeFrameCount = 0
  if (fpsTimer) clearInterval(fpsTimer)
  fpsTimer = setInterval(() => { measuredFps.value = nativeFrameCount; nativeFrameCount = 0 }, 1000)
  return true
}
function stopNative() {
  if (nativeRunning.value) window.api?.nativeStop?.().catch(()=>{})
  nativeRunning.value = false; nativeId.value = ''; nativeFrame.value = ''
}
async function pollApple() {
  if (applePolling || category.value !== 'apple') return
  applePolling = true
  try {
    const { list, raw } = await enumerateOnly()
    dbg('pollApple枚举', { raw, list: list.map(d => ({ label: d.label, hasLabel: d.hasLabel, type: d.type, deviceId: (d.deviceId||'').slice(0,8) })), permissionState: permissionState.value, appleAutoOpen: appleAutoOpen.value, running: running.value, currentDeviceId: (currentDeviceId||'').slice(0,8), selectedId: (selectedId.value||'').slice(0,8), probed: [...appleProbedIds].map(x=>x.slice(0,8)) })
    if (category.value !== 'apple') return
    devices.value = list
    rawCount.value = raw
    checked.value = true
    rememberEnumerated(list)
    syncSelection()
    const target = preferredKnown?.type === 'apple'
      ? preferredIn(list)
      : (list.find(d => d.type === 'apple' && d.hasLabel) || null)
    dbg('pollApple判断', { target: target ? target.label : null, appleRecognized: appleRecognized.value })
    if (target) {
      appleRecognized.value = true
      syncModel()
      if (running.value && currentDeviceId === target.deviceId) {
        status.value = `预览中：${target.label}`
      } else if (appleAutoOpen.value && !starting.value) {
        error.value = ''
        status.value = `已识别到 iPhone 互联摄像头「${target.label}」，正在自动打开…`
        const ok = await openDevice(target.deviceId)
        if (!ok && permissionState.value === 'denied') stopAppleWatch()
      } else {
        status.value = `已识别到 iPhone 互联摄像头「${target.label}」，点「获取权限」或「开始预览」打开。`
      }
      return
    }
    // Chromium 枚举不到（debug 实测 raw=0）时走原生 AVFoundation DiscoverySession
    const nat = await nativeList()
    dbg('native枚举', { ok: nat.ok, error: nat.error || '', auth: nat.auth, optIn: nat.optIn, bundleId: nat.bundleId, waitedMs: nat.waitedMs, connectedEvents: nat.connectedEvents, defaultContinuity: nat.defaultContinuity, devices: (nat.devices||[]).map(d=>({label:d.label,isContinuity:d.isContinuity,isConnected:d.isConnected,modelID:d.modelID})) })
    nativeDevices.value = nat.devices || []
    for (const d of nat.devices || []) if (d.isContinuity && d.label) rememberDevice(d.label, 'apple', d.uniqueID || '', false, d)
    const ndev = (nat.devices||[]).find(d => d.isContinuity &&
      (!preferredKnown || preferredKnown.type !== 'apple' ||
        cleanLabel(d.label) === cleanLabel(preferredKnown.label) || (preferredKnown.uniqueID && d.uniqueID === preferredKnown.uniqueID) || (preferredKnown.deviceId && d.uniqueID === preferredKnown.deviceId))) || null
    if (ndev) {
      appleRecognized.value = true; modelText.value = ndev.label
      // 连接回执：只有设备真正在线（isConnected）才显示已连接；断开了就变灰
      nativeConnected.value = ndev.isConnected
        ? { label: ndev.label, modelID: ndev.modelID, uniqueID: ndev.uniqueID, isConnected: true }
        : null
      if (nativeRunning.value && nativeId.value === ndev.uniqueID) { status.value = `预览中：${ndev.label}（原生 AVFoundation）`; return }
      if (appleAutoOpen.value && !starting.value) { await startNative(ndev); return }
      status.value = `已识别到 iPhone 互联摄像头「${ndev.label}」（原生枚举，Chromium 列表为空），点「获取权限」或「开始预览」打开。`
      return
    }
    nativeConnected.value = null // 未检测到连续互通设备，清空回执
    if (nativeRunning.value) { const stats = endCameraSession(); stopNative(); running.value = false; status.value = `iPhone 互联摄像头已断开。${statsText(stats)}` }
    // 没带名字的设备：已授权时名字应该能拿到；未授权且用户已点获取权限时逐台核对一次真实名字
    const unlabeled = list.filter(d => !d.hasLabel && !appleProbedIds.has(d.deviceId))
    if (unlabeled.length && appleAutoOpen.value && permissionState.value !== 'granted' && !running.value) {
      for (const cand of unlabeled) {
        appleProbedIds.add(cand.deviceId)
        let probe = null
        try { probe = await navigator.mediaDevices.getUserMedia(videoConstraints(cand.deviceId)) }
        catch (e) { reportMediaError(e, '请求摄像头权限'); if (permissionState.value === 'denied') stopAppleWatch(); return }
        permissionState.value = 'granted'
        const track = probe.getVideoTracks()[0]
        const realLabel = cleanLabel(track?.label || '') // 编号后缀不进界面，后台靠 deviceId 匹配
        const realType = classify(realLabel)
        const entry = devices.value.find(d => d.deviceId === cand.deviceId)
        if (entry && realLabel) { entry.label = realLabel; entry.rawLabel = track?.label || realLabel; Object.assign(entry, parseUsbIds(track?.label)); entry.hasLabel = true; entry.type = realType }
        if (realType === 'apple') {
          appleRecognized.value = true
          await adoptStream(probe, entry || { deviceId: cand.deviceId, label: realLabel, type: realType })
          return
        }
        probe.getTracks().forEach(t => t.stop()) // 不是 iPhone，停掉，不拿别的摄像头充数
      }
      // 核对完名字后重新查一轮列表再报状态
      const again = await enumerateOnly()
      devices.value = again.list; rawCount.value = again.raw; syncSelection()
      if (again.list.some(d => d.type === 'apple' && d.hasLabel)) { applePolling = false; return pollApple() }
    }
    if (running.value && currentDeviceId && !list.some(d => d.deviceId === currentDeviceId)) {
      const stats = endCameraSession()
      stopStream()
      status.value = `iPhone 互联摄像头已断开。${statsText(stats)}`
    }
    appleRecognized.value = permissionState.value === 'granted' || list.some(d => d.hasLabel) ? false : null
    syncModel()
    if (!running.value) {
      error.value = ''
      status.value = appleRecognized.value === null
        ? `还没获得摄像头权限，确认不了系统有没有识别到 iPhone（${appleOthersText()}）。点「获取权限」。`
        : `未识别到 iPhone 互联摄像头（${appleOthersText()}）。iPhone 没宣告连接：插 USB 线重新添加（在 iPhone 上点过「断开连接」后无线不会自己回来），并确认连续互通相机开关开着。`
    }
  } catch (e) {
    dbg('pollApple失败', { error: e?.name || '', message: e?.message || String(e), stack: String(e?.stack || '').slice(0, 500) })
    status.value = `查系统摄像头列表失败：${e?.name || ''} ${e?.message || e}`
  } finally { applePolling = false }
}
function startAppleWatch() {
  if (category.value !== 'apple') return
  if (appleWatchTimer) { pollApple(); return }
  appleWatching.value = true
  pollApple()
  appleWatchTimer = setInterval(pollApple, 1000)
}
function stopAppleWatch() {
  if (appleWatchTimer) { clearInterval(appleWatchTimer); appleWatchTimer = null }
  appleWatching.value = false
  appleAutoOpen.value = false
}

// 按来源找设备并打开，这是「获取权限/开始预览」的核心判断：
// - Apple：只认 iPhone/iPad 互联摄像头，后台查系统列表，识别到自动打开、断开自动重等，绝不打开别的摄像头；
// - 相机/USB：枚举有线设备，只打开该类；
// - 监控：先找有线监控设备，没有就连局域网画面地址。
// 无权限时设备名为空、无法归类：逐个按 deviceId 打开看真实设备名，
// 属于当前来源才保留预览，不属于立刻停掉试下一台，不拿错来源充数。
async function openByCategory() {
  const cat = category.value
  error.value = ''
  if (cat === 'monitor') {
    await refreshDevices({ auto: true, keepStatus: true })
    const wired = preferredKnown?.type === 'monitor' ? preferredIn(devices.value) : filtered.value[0]
    if (wired && wired.hasLabel) return openDevice(wired.deviceId)
    if (preferredKnown?.type === 'monitor') {
      error.value = `「${preferredKnown.label}」现在没连上。插上后会自动连接这一台，或填局域网画面地址连接。`
      status.value = error.value
      return false
    }
    if (lanUrl.value.trim()) return connectLan()
    if (!devices.value.some(d => !d.hasLabel)) {
      error.value = '监控摄像头：没有有线监控设备，也没填局域网画面地址。填地址（如 http://192.168.5.64/画面路径）或点「扫描局域网」找设备。'
      status.value = error.value
      syncModel()
      return false
    }
    // 有未授权、名字拿不到的有线设备：落到下面逐台核对是不是监控摄像头
  }
  if (cat === 'apple') {
    appleAutoOpen.value = true
    startAppleWatch()
    return true
  }
  for (let waited = 0; ; waited++) {
    if (category.value !== cat) return false // 已切来源
    await refreshDevices({ auto: true, keepStatus: true })
    syncSelection()
    const target = preferredKnown?.type === cat
      ? preferredIn(devices.value)
      : (filtered.value.find(d => d.hasLabel) || null)
    if (target) {
      if (running.value && currentDeviceId === target.deviceId) {
        status.value = `已在预览中：${target.label}（不用重复点）`
        syncModel()
        return true
      }
      return openDevice(target.deviceId)
    }
    // 设备名拿不到（未授权）时逐台打开核对真实名字，只保留当前来源的
    const unlabeled = devices.value.filter(d => !d.hasLabel)
    if (unlabeled.length && permissionState.value !== 'granted') {
      for (const cand of unlabeled) {
        if (category.value !== cat) return false
        let probe = null
        try {
          probe = await navigator.mediaDevices.getUserMedia(videoConstraints(cand.deviceId))
        } catch (e) { reportMediaError(e, '请求摄像头权限'); return false }
        permissionState.value = 'granted'
        const track = probe.getVideoTracks()[0]
        const realLabel = cleanLabel(track?.label || '') // 编号后缀不进界面，后台靠 deviceId 匹配
        const realType = classify(realLabel)
        // 把核对到的真实名字写回列表，后面归类/型号都按真实名字
        const entry = devices.value.find(d => d.deviceId === cand.deviceId)
        if (entry && realLabel) { entry.label = realLabel; entry.rawLabel = track?.label || realLabel; Object.assign(entry, parseUsbIds(track?.label)); entry.hasLabel = true; entry.type = realType }
        if (realType === cat) {
          await adoptStream(probe, entry || { deviceId: cand.deviceId, label: realLabel, type: realType })
          return true
        }
        probe.getTracks().forEach(t => t.stop()) // 不是当前来源，停掉试下一台
      }
      await refreshDevices({ auto: true, keepStatus: true })
      const t2 = filtered.value.find(d => d.hasLabel)
      if (t2) return openDevice(t2.deviceId)
    }
    break
  }
  // 没找到当前来源的设备：明说系统识别到了什么，不拿别的来源充数
  const others = devices.value.filter(d => d.hasLabel).map(d => d.label)
  if (preferredKnown?.type === cat) {
    error.value = `「${preferredKnown.label}」现在没连上（系统识别到：${others.join('、') || '无'}）。插上/靠近 Mac 后会自动连接这一台，或点「开始预览」重试。`
  } else {
    error.value = others.length
      ? `「${CATEGORY_LABELS[cat]}」下没有设备（系统识别到：${others.join('、')}）。${CONNECT_HINT[cat]}`
      : `没有获取到任何设备。${CONNECT_HINT[cat]}`
  }
  status.value = error.value
  syncModel()
  return false
}

// 监控摄像头局域网画面：MJPEG/快照图走 <img>，MP4/WebM 走 <video>。
// RTSP 浏览器窗口播不了，明说要用摄像头自己的 HTTP 画面地址，不假装能连。
function normalizeLanUrl(raw) {
  let u = (raw || '').trim()
  if (!u) return ''
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) u = 'http://' + u
  return u
}
async function connectLan() {
  const u = normalizeLanUrl(lanUrl.value)
  if (!u) { error.value = '先填监控摄像头的局域网画面地址，或点「扫描局域网」。'; status.value = error.value; return false }
  if (/^rtsp:/i.test(u)) {
    error.value = 'RTSP 地址在本窗口里播不了：请填摄像头自己的 HTTP 画面地址（MJPEG/快照图，如海康 /ISAPI/Streaming/channels/101/picture，需带账号密码），或在摄像头设置里开启 HTTP 预览。'
    status.value = error.value
    return false
  }
  let host = u
  try { host = new URL(u).host } catch { error.value = `画面地址不对：${u}`; status.value = error.value; return false }
  stopStream()
  networkHost.value = host
  isSnapshot.value = /\.(jpe?g|png)(\?|$)/i.test(u)
  networkMode.value = /\.(mp4|webm)(\?|$)/i.test(u) ? 'video' : 'img'
  networkUrl.value = u
  running.value = true
  actual.value = { width: 0, height: 0, label: `网络摄像头 ${host}`, type: 'monitor' }
  modelText.value = `网络摄像头 ${host}`
  error.value = ''
  status.value = `正在连接局域网摄像头 ${host}…`
  await nextTick()
  if (networkMode.value === 'video' && videoEl.value) {
    videoEl.value.srcObject = null
    videoEl.value.src = u
    videoEl.value.play().catch(e => {
      error.value = `网络画面打不开：${e?.message || e}。检查地址、账号密码，以及摄像头和 Mac 是否同一局域网。`
      status.value = error.value
    })
  }
  if (isSnapshot.value) {
    // 快照图定时刷新取新画面，数刷新次数算帧率
    let n = 0
    if (snapshotTimer) clearInterval(snapshotTimer)
    snapshotTimer = setInterval(() => {
      if (networkMode.value !== 'img') return
      networkUrl.value = u + (u.includes('?') ? '&' : '?') + '_t=' + Date.now()
      n++
    }, 1000)
  }
  return true
}
function onLanImgLoad() {
  const img = lanImgEl.value
  if (!img || networkMode.value !== 'img') return
  actual.value = { width: img.naturalWidth || 0, height: img.naturalHeight || 0, label: `网络摄像头 ${networkHost.value}`, type: 'monitor' }
  status.value = `预览中：网络摄像头 ${networkHost.value}`
  error.value = ''
}
function onLanImgError() {
  if (networkMode.value !== 'img') return
  error.value = `网络画面打不开（${networkHost.value}）：检查画面地址和账号密码、摄像头和 Mac 是否同一局域网、摄像头是否开启 HTTP/MJPEG 预览。`
  status.value = error.value
}
function onLanVideoMeta() {
  const v = videoEl.value
  if (!v || networkMode.value !== 'video') return
  actual.value = { width: v.videoWidth || 0, height: v.videoHeight || 0, label: `网络摄像头 ${networkHost.value}`, type: 'monitor' }
  status.value = `预览中：网络摄像头 ${networkHost.value}`
  error.value = ''
  startFpsMeter()
}
// 扫描同一局域网：主进程探常见摄像头端口，列出活着的 IP，点一个填进地址框
async function scanLan() {
  if (scanning.value) return
  scanning.value = true
  error.value = ''
  status.value = '正在扫描同一局域网的摄像头（探 80/8080/554/8000 等端口）…'
  try {
    const r = await window.api?.scanLan?.()
    if (!r?.ok) throw new Error(r?.error || '扫描接口未加载，请重启 App')
    lanCandidates.value = r.devices || []
    status.value = lanCandidates.value.length
      ? `扫描到 ${lanCandidates.value.length} 台局域网设备，点一台填入地址，再补画面路径和账号密码后点「开始预览」。`
      : '同一局域网没扫描到开着摄像头端口的设备：确认摄像头已通电联网、和 Mac 同一 Wi-Fi/网段。'
  } catch (e) {
    error.value = `扫描局域网失败：${e?.message || e}`
    status.value = error.value
  } finally { scanning.value = false }
}
function pickLanCandidate(c) {
  const port = c.ports.includes(80) ? '' : (c.ports.includes(8080) ? ':8080' : '')
  lanUrl.value = `http://${c.ip}${port}/`
  status.value = `已填入 ${c.ip}（开着端口 ${c.ports.join('/')}）。补上画面路径和账号密码后点「开始预览」，如 http://账号:密码@${c.ip}/ISAPI/Streaming/channels/101/picture`
}

// 请求权限：按钮进「请求中…」禁用态，状态行全程可见；IPC 失败也明说并改走 getUserMedia
async function requestPermission() {
  // 文本框只显示时间+已发送请求，每次点击更新秒数，用户一看就知道已申请
  requestLog.value = new Date().toLocaleTimeString('zh-CN', { hour12: false }) + ' 已发送请求'
  if (requesting.value) return
  requesting.value = true
  error.value = ''
  status.value = '正在请求摄像头权限…如出现系统弹窗，请点「允许」。'
  try {
    if (!window.api?.requestPermission) {
      error.value = '权限接口未加载（preload 未生效），已按当前来源直接打开；如仍失败请重启 App。'
      await openByCategory()
      return
    }
    const result = await window.api.requestPermission()
    // 兼容旧版主进程返回 boolean，新版返回 { granted, status }
    const granted = typeof result === 'boolean' ? result : !!result?.granted
    const sysStatus = typeof result === 'object' && result ? result.status : null
    if (result?.error) error.value = `系统权限请求出错：${result.error}`
    if (!granted) {
      permissionState.value = sysStatus || 'denied'
      // 仍枚举一次，让列表和状态对得上，但状态行以「被拒绝」为准
      try {
        const { list, raw } = await enumerateOnly()
        devices.value = list
        rawCount.value = raw
        checked.value = true
        syncSelection()
        syncModel()
      } catch { /* 枚举失败不掩盖被拒绝这一主因 */ }
      error.value = DENIED_TEXT
      status.value = DENIED_TEXT
      return
    }
    permissionState.value = 'granted'
    status.value = `已获得摄像头权限，正在按「${CATEGORY_LABELS[category.value]}」找设备…（系统已授权时不会再弹框，这是正常的）`
    await openByCategory()
  } catch (e) {
    error.value = `请求权限接口失败：${e?.message || e}，已按当前来源直接打开。`
    await openByCategory()
  } finally {
    requesting.value = false
  }
}

// 点已连过的设备：一键发送请求并连接这一台（切来源 + 请求权限 + 只打开它）
async function connectKnown(d) {
  if (!d) return
  preferredKnown = { label: cleanLabel(d.label), type: d.type, deviceId: d.deviceId || '', uniqueID: d.uniqueID || '', vendorId: d.vendorId || '', productId: d.productId || '' }
  pendingKnownConnect.value = true
  if (running.value && actual.value?.label === d.label && actual.value?.type === d.type) {
    pendingKnownConnect.value = false
    status.value = `已在预览中：${d.label}（不用重复点）`
    return
  }
  if (category.value !== d.type) {
    category.value = d.type
    onCategoryChange(true)
  }
  status.value = `正在连接已连过的设备「${d.label}」…`
  await requestPermission()
}
function connectKnownByIndex(e) {
  const i = Number(e.target.value)
  e.target.value = ''
  if (knownDevices.value[i]) connectKnown(knownDevices.value[i])
}

function onCategoryChange(keepPreferred = false) {
  if (!keepPreferred) { preferredKnown = null; pendingKnownConnect.value = false }
  openSeq++ // 旧来源未完成的打开作废
  stopAppleWatch() // 切来源先停 Apple 后台识别
  nativeConnected.value = null
  if (!popoutActive.value) endCameraSession() // 切来源结束本次打开统计；独立窗预览中不结束，关窗回主窗继续计
  if (running.value) stopStream() // 切来源先停旧来源画面，不留错来源预览
  // 切来源必须复位忙碌标志：否则旧来源打开未完成时 starting/requesting 卡 true，
  // 「获取权限/开始预览」一直 disabled，看起来像按钮事件没绑定
  starting.value = false; requesting.value = false; scanning.value = false
  syncSelection()
  if (checked.value) syncModel()
  error.value = ''
  status.value = CONNECT_HINT[category.value]
  if (category.value === 'apple') startAppleWatch()
  else refreshDevices({ auto: true, keepStatus: true })
}

function stopStream(manual = false) {
  recordSeq++
  stopNative()
  if (manual) { nativeConnected.value = null } // 手动停止：清连接回执
  if (snapshotTimer) { clearInterval(snapshotTimer); snapshotTimer = null }
  if (recordDrawTimer) { clearInterval(recordDrawTimer); recordDrawTimer = null }
  networkMode.value = ''
  networkUrl.value = ''
  networkHost.value = ''
  isSnapshot.value = false
  if (recorder && recorder.state !== 'inactive') recorder.stop()
  if (rvfcId && videoEl.value?.cancelVideoFrameCallback) videoEl.value.cancelVideoFrameCallback(rvfcId)
  rvfcId = null
  if (fpsTimer) { clearInterval(fpsTimer); fpsTimer = null }
  if (stream) { stream.getTracks().forEach(t => { t.onended = null; t.stop() }); stream = null }
  if (videoEl.value) { videoEl.value.srcObject = null; videoEl.value.removeAttribute('src'); videoEl.value.load?.() }
  running.value = false
  currentDeviceId = ''
  actual.value = null
  measuredFps.value = 0
  syncModel()
  if (manual) status.value = '已停止预览。'
}

// 实测帧率：数 1 秒内真实到达的视频帧
function startFpsMeter() {
  frameCount = 0
  const v = videoEl.value
  if (v && 'requestVideoFrameCallback' in HTMLVideoElement.prototype) {
    const step = () => { frameCount++; rvfcId = v.requestVideoFrameCallback(step) }
    rvfcId = v.requestVideoFrameCallback(step)
  } else {
    const step = () => { frameCount++; rvfcId = requestAnimationFrame(step) }
    rvfcId = requestAnimationFrame(step)
  }
  fpsTimer = setInterval(() => { measuredFps.value = frameCount; frameCount = 0 }, 1000)
}

// 主窗四按钮控制独立窗口：开始预览/停止/开始录制/截图都经主进程转发，独立窗只留画面+全屏
async function forwardToPopout(cmd, label, payload) {
  try {
    const r = await window.api?.controlPopout?.(cmd, payload)
    if (r?.ok) { status.value = `已发送到独立窗口：${label}`; error.value=''; return true }
    error.value = '独立窗口未打开或已关闭，请重新拖出独立窗口。'; popoutActive.value=false; popoutRunning.value=false; popoutRecording.value=false; return false
  } catch(e){ error.value=`发送到独立窗口失败：${e?.message||e}`; return false }
}
function stopPreview(){
  pendingKnownConnect.value = false
  if (popoutActive.value && !isPopout) {
    popoutStoppedByUser = true // 用户已停止：之后关独立窗不自动恢复预览
    const stats = endCameraSession()
    forwardToPopout('stop','停止')
    status.value = `已停止预览。${statsText(stats)}`
    return
  }
  const wasWatching = appleWatching.value
  const stats = endCameraSession()
  stopAppleWatch()
  stopStream(true)
  status.value = `已停止预览。${statsText(stats)}`
  if (wasWatching && category.value === 'apple' && !stats) status.value = '已停止预览。'
}

async function start() {
  if (popoutActive.value && !isPopout) { popoutStoppedByUser = false; await forwardToPopout('start','开始预览'); return }
  if (starting.value) { status.value = '正在打开摄像头，请稍等…'; return }
  if (requesting.value) { status.value = '正在请求权限，请先在系统弹窗中点「允许」。'; return }
  error.value = ''
  // 已在预览当前来源：保持流活着，不停流重开（连续互通会闪断）
  if (running.value && networkMode.value) { status.value = `已在预览中：网络摄像头 ${networkHost.value}`; return }
  if (running.value && currentDeviceId && selectedId.value === currentDeviceId) {
    status.value = `已在预览中：${selected.value?.label || actual.value?.label || '摄像头'}（不用重复点开始预览）`
    syncModel()
    return
  }
  status.value = `正在按「${CATEGORY_LABELS[category.value]}」找设备…`
  await openByCategory()
}

// 窗口模式：预览占满应用窗口；主进程把应用窗口贴到屏幕工作区，顶部菜单栏和底部 Dock 不被遮挡。再点恢复原窗口大小。
async function toggleWindowMode() {
  windowMode.value = !windowMode.value
  try { await window.api?.windowMode?.(windowMode.value) } catch (e) { error.value = `窗口模式失败：${e?.message || e}` }
  status.value = windowMode.value ? '窗口模式：预览占满应用窗口，不遮挡菜单栏和 Dock。再点「窗口模式」恢复。' : '已恢复普通窗口。'
}

// 预览全屏：走主进程原生全屏（BrowserWindow.setFullScreen），没读到摄像头、未预览也能点开看；
// 网页 requestFullscreen 对带 transform 的预览区在 Electron 里容易失效，所以不用它做主路径。
async function toggleFullscreen() {
  try {
    if (window.api?.toggleFullscreen) {
      const r = await window.api.toggleFullscreen()
      if (r?.ok) { isFullscreen.value = !!r.fullscreen; error.value=''; return }
      throw new Error(r?.error || '主进程未响应（旧进程未退出？Cmd+Q 退出后重开）')
    }
    if (document.fullscreenElement) { await document.exitFullscreen(); return }
    const el = stageEl.value || document.documentElement
    await el.requestFullscreen()
    isFullscreen.value = true
  } catch (e) {
    error.value = `全屏预览失败：${e?.message || e}`
  }
}
function onFullscreenChange() { isFullscreen.value = !!document.fullscreenElement }

async function popoutPreview() {
  if (popoutActive.value) { // 已拖出：只唤回独立窗，不重复停主窗流、不覆盖恢复信息
    try { await window.api?.popout?.({ category: category.value }) } catch {}
    status.value = '独立窗口已打开，画面在独立窗口里。'
    return
  }
  status.value = '正在把预览拖出到独立窗口…'
  const wasRunning = running.value
  const ret = { category: category.value, selectedId: selectedId.value, lanUrl: lanUrl.value }
  try {
    const r = await window.api?.popout?.({ category: category.value, mode: mode.value, mirror: mirror.value, circleSize: circleSize.value, lanUrl: lanUrl.value })
    if (r?.ok) {
      popoutActive.value = true; popoutWasRunning = wasRunning; popoutStoppedByUser = false; popoutReturn = ret
      stopAppleWatch(); stopStream() // 主窗停流把摄像头让给独立窗；打开相机计时不清零，独立窗继续计
      status.value = '预览已移到独立窗口。关闭独立窗口后主窗口自动恢复预览，打开相机计时继续。'; syncModel()
    }
    else { error.value = '独立窗口打开失败：' + (r?.error || `接口未加载（api=${window.api ? Object.keys(window.api).join(',') : '无'}），请 Cmd+Q 完全退出后重开，不要只关窗口`) }
  } catch (e) { error.value = `独立窗口打开失败：${e?.message || e}` }
}
// 关独立窗（包括全屏时关窗）后自动把预览恢复回主窗：此前只刷新设备不重新打开，
// 主窗停掉的流没人接回来，表现为原预览窗口无画面、相机直接中断。
// 独立窗刚关时设备可能还没释放，间隔重试几次；Apple 走后台识别自动打开。
async function resumeAfterPopoutClosed(wasRunning, wasRecording) {
  if (!wasRunning || popoutStoppedByUser) {
    status.value = popoutStoppedByUser ? status.value : '独立窗口已关闭。'
    refreshDevices({ auto: true })
    return
  }
  if (popoutReturn) {
    category.value = popoutReturn.category
    if (popoutReturn.selectedId) selectedId.value = popoutReturn.selectedId
    lanUrl.value = popoutReturn.lanUrl || lanUrl.value
  }
  resumingFromPopout = true
  error.value = ''
  status.value = '独立窗口已关闭，正在恢复主窗口预览…'
  try {
    for (let attempt = 0; attempt < 6 && !running.value; attempt++) {
      await new Promise(r => setTimeout(r, attempt === 0 ? 350 : 700))
      if (category.value === 'apple') { appleAutoOpen.value = true; startAppleWatch(); await pollApple() }
      else await openByCategory()
    }
  } finally { resumingFromPopout = false }
  if (running.value) {
    beginCameraSession(cameraSeconds.value)
    status.value = `独立窗口已关闭，主窗口预览已恢复。打开相机已计时 ${formatDuration(cameraSeconds.value)}${wasRecording ? '；独立窗口里的录制已结束并统计' : ''}。`
  } else if (category.value === 'apple' && appleWatching.value) {
    status.value = '独立窗口已关闭，正在等 iPhone 互联摄像头重新出现，识别到自动恢复预览；打开相机计时继续。'
  } else {
    const stats = endCameraSession()
    status.value = `独立窗口已关闭，主窗口预览恢复失败，原因见上一行；点「开始预览」重试。${statsText(stats)}`
    if (!error.value) error.value = '主窗口预览恢复失败：摄像头可能还没释放或已断开，稍等再点「开始预览」。'
  }
}
// 录制声音：预览流只有视频轨（videoConstraints audio:false），录制时单独打开麦克风并轨。
// 选麦顺序：DJI 接收器（领夹麦，离嘴最近）→ 与当前摄像头同组（groupId 相同，如 iPhone/USB 摄像头自带麦）→ 系统默认输入。
// 原生连续互通画面是 JPEG 帧、没有音频轨，同样靠这里补麦克风。
async function acquireMic() {
  // 主进程先走 macOS 麦克风授权（askForMediaAccess('microphone')）；旧版主进程无此接口时
  // 直接 getUserMedia 触发系统弹窗（需打包带 NSMicrophoneUsageDescription）。
  if (window.api?.requestMicrophone) {
    // 热更新后旧主进程还没有这个 IPC 时 invoke 会抛错：不能让录制直接失败，
    // 退到下面 getUserMedia(audio) 触发系统弹窗（打包后走主进程授权更稳）。
    let r = null
    try { r = await window.api.requestMicrophone() } catch { r = null }
    if (!r) {
      // 旧主进程=还没打包新版，App 里可能还没有麦克风用途说明，此时硬开麦克风
      // 会被系统直接拒甚至崩。已授权过才安全打开；没授权过就明说先打包一次。
      let micState = ''
      try { micState = (await navigator.permissions.query({ name: 'microphone' })).state } catch { /* 查不到按未授权处理 */ }
      if (micState !== 'granted') return { error: '麦克风还没授权，且新版授权说明还没打包进 App：先打包一次（Cmd+Q 退出后运行打包命令），再点录制，系统会弹麦克风「允许」框' }
    }
    if (r && !r.granted) {
      const why = r.status === 'denied' || r.status === 'restricted'
        ? '麦克风权限被拒绝：到「系统设置 → 隐私与安全性 → 麦克风」打开「摄像头检测」后再录'
        : `麦克风权限未获得（状态 ${r.status || 'unknown'}）`
      return { error: why }
    }
  }
  const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
  let first = null
  try {
    first = await navigator.mediaDevices.getUserMedia({ audio, video: false })
    const curTrack = first.getAudioTracks()[0]
    const curId = curTrack?.getSettings?.().deviceId || ''
    let chosen = null
    try {
      const inputs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId)
      const videoGroup = stream?.getVideoTracks?.()[0]?.getSettings?.().groupId || ''
      chosen = inputs.find(d => /dji/i.test(d.label || ''))
        || (videoGroup ? inputs.find(d => d.groupId === videoGroup) : null)
        || null
    } catch { /* 枚举失败就用系统默认那支 */ }
    if (chosen && chosen.deviceId !== curId) {
      try {
        const picked = await navigator.mediaDevices.getUserMedia({ audio: { ...audio, deviceId: { exact: chosen.deviceId } }, video: false })
        first.getTracks().forEach(t => t.stop())
        first = picked
      } catch { /* 选中的麦打开失败，保留系统默认那支，不让录制没声音 */ }
    }
    const track = first.getAudioTracks()[0]
    if (!track || track.readyState !== 'live') {
      first.getTracks().forEach(t => t.stop())
      return { error: '麦克风打开了但没有可用音频轨（设备可能已断开）' }
    }
    return { stream: first, label: cleanLabel(track.label || '') || '麦克风', muted: !!track.muted }
  } catch (e) {
    if (first) first.getTracks().forEach(t => t.stop())
    const why = e?.name === 'NotAllowedError' ? '麦克风权限被拒绝：到「系统设置 → 隐私与安全性 → 麦克风」打开「摄像头检测」后再录'
      : e?.name === 'NotFoundError' ? '没找到麦克风：插上 DJI 接收器或其它麦克风后再录'
      : `麦克风打开失败：${e?.name || e?.message || e}`
    return { error: why }
  }
}

function stopMic() {
  if (micStream) { micStream.getTracks().forEach(t => { t.onended = null; t.stop() }); micStream = null }
}

async function toggleRecord() {
  if (popoutActive.value && !isPopout) { forwardToPopout('record', popoutRecording.value ? '停止录制' : '开始录制'); return }
  if (recording.value) { if (recorder && recorder.state !== 'inactive') recorder.stop(); return }
  if (startingRecord.value) return
  if (!running.value || (!stream && !networkMode.value && !nativeRunning.value)) { error.value = '先点「开始预览」，再开始录制。'; status.value = error.value; return }
  const seq = ++recordSeq
  startingRecord.value = true
  error.value = ''
  status.value = '正在打开麦克风…如出现系统弹窗，请点「允许」。'
  try {
    let videoStream = stream
    if (!videoStream && networkMode.value === 'video' && videoEl.value?.captureStream) videoStream = videoEl.value.captureStream()
    if (!videoStream && (networkMode.value === 'img' || nativeRunning.value)) {
      // MJPEG/快照/原生连续互通画面画到 canvas 再录；跨域不允许时明说，不假装录上
      const img = nativeRunning.value ? document.querySelector('.frame img, .circle img') : lanImgEl.value
      if (!img) { error.value = '当前画面录不了：先开始预览再录制。'; status.value = error.value; return }
      const c = document.createElement('canvas')
      c.width = img.naturalWidth || 1280; c.height = img.naturalHeight || 720
      const ctx = c.getContext('2d')
      const draw = () => {
        const cur = nativeRunning.value ? document.querySelector('.frame img, .circle img') : img
        if (cur?.naturalWidth && (c.width !== cur.naturalWidth || c.height !== cur.naturalHeight)) { c.width = cur.naturalWidth; c.height = cur.naturalHeight }
        try { if (cur) ctx.drawImage(cur, 0, 0, c.width, c.height) } catch { /* 跨域帧画不进来 */ }
      }
      draw()
      recordDrawTimer = setInterval(draw, nativeRunning.value ? 66 : 100)
      videoStream = c.captureStream(nativeRunning.value ? 15 : 10)
    }
    if (!videoStream || !videoStream.getVideoTracks().length) {
      if (recordDrawTimer) { clearInterval(recordDrawTimer); recordDrawTimer = null }
      error.value = '当前画面录不了：先开始预览再录制。'; status.value = error.value; return
    }
    // 画面自带声音（网络 MP4）就用自带的；其余一律补麦克风轨，补不上明说无声音原因，绝不静默录无声
    let recordStream = videoStream
    let audioLabel = ''
    let audioError = ''
    if (videoStream.getAudioTracks().length) {
      audioLabel = '画面自带声音'
    } else {
      const mic = await acquireMic()
      if (seq !== recordSeq) { // 打开麦克风途中点了停止/切来源：作废，不偷偷开始录
        mic.stream?.getTracks().forEach(t => t.stop())
        if (recordDrawTimer) { clearInterval(recordDrawTimer); recordDrawTimer = null }
        return
      }
      if (mic.stream) {
        micStream = mic.stream
        audioLabel = mic.label + (mic.muted ? '（当前静音，检查麦克风开关）' : '')
        recordStream = new MediaStream([...videoStream.getVideoTracks(), ...micStream.getAudioTracks()])
      } else {
        audioError = mic.error || '麦克风打开失败'
      }
    }
    const hasAudio = recordStream.getAudioTracks().length > 0
    // isTypeSupported 只说明「宣称支持」：Mac 上 MP4(H.264+AAC) 运行时仍可能 EncodingError，
    // 且失败后 onstop 照样触发、存出 0 秒文件。所以按候选逐个试：开录 5 秒内编码出错就
    // 丢弃这一试、自动换下一种编码继续录（麦克风流不关），绝不把失败当保存成功。
    const mimeCandidates = (hasAudio
      ? ['video/mp4;codecs=avc1,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
      : ['video/mp4', 'video/webm;codecs=vp9', 'video/webm']
    ).filter(m => window.MediaRecorder?.isTypeSupported(m))
    if (!mimeCandidates.length) mimeCandidates.push('')
    const mimeLabel = m => (m.includes('mp4') ? 'MP4' : m.includes('vp9') ? 'WebM(VP9)' : m.includes('vp8') ? 'WebM(VP8)' : 'WebM')
    let attemptIndex = 0
    const startAttempt = () => {
      try { startAttemptInner() } catch (e) {
        // 构造/启动同步抛错（如宣称支持却建不出编码器）同样换下一种编码
        if (attemptIndex + 1 >= mimeCandidates.length) throw e
        const bad = mimeCandidates[attemptIndex]
        attemptIndex += 1
        recordSeconds.value = 0
        recordStartedAt = Date.now()
        status.value = `${mimeLabel(bad)} 编码启动失败（${e?.name || e?.message || e}），已自动改用 ${mimeLabel(mimeCandidates[attemptIndex])} 继续录制${hasAudio ? `…声音来自：${audioLabel}` : '（无声音）'}`
        dbg('录制编码启动失败回退', { mime: bad, error: String(e?.name || e), next: mimeCandidates[attemptIndex] })
        startAttempt()
      }
    }
    const startAttemptInner = () => {
      const mime = mimeCandidates[attemptIndex]
      const attempt = { mime, startedAt: Date.now(), failed: false, gotData: false }
      recordChunks = []
      // 给定码率，避免默认码率过高把硬件编码器顶爆（2K 画面默认码率尤其夸张）
      const opts = { videoBitsPerSecond: 8000000, audioBitsPerSecond: 128000 }
      if (mime) opts.mimeType = mime
      recorder = new MediaRecorder(recordStream, opts)
      recorder.ondataavailable = e => { if (e.data.size) { attempt.gotData = true; recordChunks.push(e.data) } }
      recorder.onerror = e => {
        const name = e?.error?.name || e?.error?.message || '未知错误'
        const early = Date.now() - attempt.startedAt < 5000
        dbg('录制编码出错', { mime: recorder.mimeType || mime, error: name, early, gotData: attempt.gotData, attempt: attemptIndex })
        if (early && attemptIndex + 1 < mimeCandidates.length) {
          attempt.failed = true // 这一试的 onstop 不保存、不停麦、不计总时长
          attemptIndex += 1
          recordSeconds.value = 0
          recordStartedAt = Date.now() // 时长只算真正录上的那一种编码
          const next = mimeCandidates[attemptIndex]
          error.value = ''
          status.value = `${mimeLabel(mime)} 编码失败（${name}），已自动改用 ${mimeLabel(next)} 继续录制${hasAudio ? `…声音来自：${audioLabel}` : '（无声音）'}`
          try { startAttempt() } catch (err) {
            error.value = `录制出错：${name}；改用 ${mimeLabel(next)} 也启动失败：${err?.name || err?.message || err}`
            status.value = error.value
            recording.value = false
            stopMic()
            if (recordDrawTimer) { clearInterval(recordDrawTimer); recordDrawTimer = null }
            if (recordTimer) { clearInterval(recordTimer); recordTimer = null }
          }
          return
        }
        error.value = `录制出错：${name}${attempt.gotData ? '，已录到的部分会保存' : '，本次没有录到数据'}`
        status.value = error.value
      }
      recorder.onstop = () => {
      if (attempt.failed) return // 编码回退中：失败那一试不保存，下一种编码已在录

      stopMic()
      if (recordStartedAt) recordSeconds.value = Math.max(recordSeconds.value, Math.floor((Date.now() - recordStartedAt) / 1000))
      recordStartedAt = 0
      lastRecordSeconds.value = recordSeconds.value
      totalRecordSeconds.value += recordSeconds.value
      recording.value = false
      if (recordDrawTimer) { clearInterval(recordDrawTimer); recordDrawTimer = null }
      if (recordTimer) { clearInterval(recordTimer); recordTimer = null }
      const type = recorder.mimeType || 'video/webm'
      const ext = type.includes('mp4') ? 'mp4' : 'webm'
      const blob = new Blob(recordChunks, { type })
      recordChunks = []
      if (!blob.size) { status.value = `录制没有数据，未保存。本次录制 ${formatDuration(lastRecordSeconds.value)}。`; return }
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `摄像头录制-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${ext}`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 10000)
      status.value = cameraSessionActive
        ? `录制已保存为 ${ext.toUpperCase()}${hasAudio ? '（含声音）' : '（无声音）'}，本次录制 ${formatDuration(lastRecordSeconds.value)}，打开相机已计时 ${formatDuration(cameraElapsed())}。`
        : `录制已保存为 ${ext.toUpperCase()}${hasAudio ? '（含声音）' : '（无声音）'}。已停止预览。打开相机 ${formatDuration(cameraSeconds.value)}，录制共 ${formatDuration(totalRecordSeconds.value)}。`
      }
      recorder.start(500)
    }
    startAttempt()
    recording.value = true
    recordSeconds.value = 0
    recordStartedAt = Date.now()
    if (recordTimer) clearInterval(recordTimer)
    recordTimer = setInterval(() => { recordSeconds.value = Math.floor((Date.now() - recordStartedAt) / 1000) }, 500)
    if (hasAudio) {
      if (!attemptIndex) status.value = `录制中…声音来自：${audioLabel}` // 已回退时保留回退提示
      dbg('录制开始', { audio: audioLabel, mime: recorder.mimeType || mimeCandidates[attemptIndex], videoTracks: recordStream.getVideoTracks().length, audioTracks: recordStream.getAudioTracks().length })
    } else {
      error.value = `本次录制没有声音：${audioError}`
      status.value = `录制中（无声音）…${audioError}`
      dbg('录制开始无声音', { error: audioError, mime: recorder.mimeType || mimeCandidates[attemptIndex] })
    }
  } catch (e) {
    stopMic()
    if (recordDrawTimer) { clearInterval(recordDrawTimer); recordDrawTimer = null }
    error.value = `开始录制失败：${e?.name || e?.message || e}`
    status.value = error.value
  } finally {
    startingRecord.value = false
  }
}

function snapshot() {
  if (popoutActive.value && !isPopout) { forwardToPopout('snapshot','截图保存 PNG'); return }
  if (!running.value) { error.value = '还没有预览画面：先点「开始预览」，再截图。'; status.value = error.value; return }
  const v = nativeRunning.value ? document.querySelector('.frame img, .circle img') : (networkMode.value === 'img' ? lanImgEl.value : videoEl.value)
  if (!v) { error.value = '还没有预览画面：先点「开始预览」，再截图。'; status.value = error.value; return }
  const srcW = (nativeRunning.value || networkMode.value === 'img') ? v.naturalWidth : v.videoWidth
  const srcH = (nativeRunning.value || networkMode.value === 'img') ? v.naturalHeight : v.videoHeight
  if (!srcW || !srcH) { error.value = '画面还没出来，等预览显示后再截图。'; status.value = error.value; return }
  const c = document.createElement('canvas')
  if (mode.value === 'circle') {
    // 圆形头像截图：正方形裁切 + 圆形遮罩，透明底 PNG
    const side = Math.min(srcW, srcH)
    c.width = c.height = side
    const ctx = c.getContext('2d')
    ctx.beginPath(); ctx.arc(side / 2, side / 2, side / 2, 0, Math.PI * 2); ctx.clip()
    if (mirror.value) { ctx.translate(side, 0); ctx.scale(-1, 1) }
    ctx.drawImage(v, (srcW - side) / 2, (srcH - side) / 2, side, side, 0, 0, side, side)
  } else {
    c.width = srcW; c.height = srcH
    const ctx = c.getContext('2d')
    if (mirror.value) { ctx.translate(c.width, 0); ctx.scale(-1, 1) }
    ctx.drawImage(v, 0, 0)
  }
  const a = document.createElement('a')
  try { a.href = c.toDataURL('image/png') } catch {
    error.value = '这台网络摄像头不允许跨域截图（画面能看但截不下来），请用摄像头自己的抓图功能。'
    status.value = error.value
    return
  }
  a.download = `摄像头截图-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`
  a.click()
  status.value = '截图已保存为 PNG。'
}

// 普通/圆形、镜像、头像大小随时可调：没预览、窗口模式、独立窗口都行；独立窗口打开时同步过去
watch([mode, mirror, circleSize], () => {
  if (!isPopout && popoutActive.value) {
    window.api?.controlPopout?.('display', { mode: mode.value, mirror: mirror.value, circleSize: circleSize.value }).catch(() => {})
  }
})
// 切换普通/圆形模式时 <video> 元素会重建，把同一条流重新挂上去，帧率统计也重绑
watch(running, (on) => { if (on) beginCameraSession() })
watch([running, recording, recordSeconds, cameraSeconds], () => {
  if (isPopout) window.api?.reportPopoutState?.({ running: running.value, recording: recording.value, recordSeconds: recordSeconds.value, cameraSeconds: cameraSeconds.value })
})
watch(mode, async () => {
  if (!stream && !networkMode.value) return
  if (networkMode.value) { await nextTick(); return } // img/video src 由模板绑定，重建后自动恢复
  if (fpsTimer) { clearInterval(fpsTimer); fpsTimer = null }
  if (rvfcId && videoEl.value?.cancelVideoFrameCallback) videoEl.value.cancelVideoFrameCallback(rvfcId)
  rvfcId = null
  await nextTick()
  if (videoEl.value) {
    videoEl.value.srcObject = stream
    await videoEl.value.play().catch(() => {})
    startFpsMeter()
  }
})
function onDeviceChange() { if (category.value === 'apple') pollApple(); else refreshDevices({ auto: true }) }
onMounted(async () => {
  dbg('api接口', { hasApi: !!window.api, apiVersion: window.api?.apiVersion || 0, keys: window.api ? Object.keys(window.api) : [] })
  window.addEventListener('error', e => writeLog('未捕获错误', { message: e.message || '', source: e.filename || '', line: e.lineno || 0 }))
  window.addEventListener('unhandledrejection', e => writeLog('未处理Promise拒绝', { error: String(e.reason?.message || e.reason || '') }))
  window.api?.onNativeLog?.(t => { if (t) writeLog('原生helper', String(t)) })
  if (!isPopout) loadKnownFromFile() // 已连设备从主进程文件恢复，不靠 localStorage 来源
  window.api?.onPopoutClosed?.(() => {
    const wasRunning = popoutRunning.value || popoutWasRunning
    const wasRecording = popoutRecording.value
    if (wasRecording) { // 关窗时还在录：按最后回报秒数计入总时长，不丢统计
      lastRecordSeconds.value = popoutRecordSeconds.value
      totalRecordSeconds.value += popoutRecordSeconds.value
    }
    popoutActive.value = false; popoutRunning.value = false; popoutRecording.value = false
    resumeAfterPopoutClosed(wasRunning, wasRecording)
  })
  window.api?.onPopoutState?.((st) => {
    const wasRecording = popoutRecording.value
    popoutRunning.value = !!st?.running
    popoutRecording.value = !!st?.recording
    if (typeof st?.recordSeconds === 'number') popoutRecordSeconds.value = st.recordSeconds
    if (popoutRunning.value && !popoutStoppedByUser) beginCameraSession(cameraSessionActive ? 0 : (st?.cameraSeconds || 0))
    if (wasRecording && !popoutRecording.value) { // 独立窗录制结束：计入本次打开总时长
      lastRecordSeconds.value = popoutRecordSeconds.value
      totalRecordSeconds.value += popoutRecordSeconds.value
      if (!cameraSessionActive && cameraSeconds.value > 0) {
        status.value = `已停止预览。打开相机 ${formatDuration(cameraSeconds.value)}，录制共 ${formatDuration(totalRecordSeconds.value)}。`
      }
    }
  })
  if (isPopout) window.api?.onPopoutControl?.((cmd, payload) => {
    if (cmd==='start') start()
    else if (cmd==='stop') { endCameraSession(); stopAppleWatch(); stopStream(true) }
    else if (cmd==='record') toggleRecord()
    else if (cmd==='snapshot') snapshot()
    else if (cmd==='display' && payload) { mode.value = payload.mode === 'circle' ? 'circle' : 'normal'; mirror.value = !!payload.mirror; if (payload.circleSize) circleSize.value = payload.circleSize }
  })
  window.api?.onNativeFrame?.(f => { nativeFrame.value = f.data; nativeFrameCount++; if (actual.value && f.w) { actual.value.width = f.w; actual.value.height = f.h } })
  window.api?.onNativeExit?.(t => { if (t?.error) writeLog('原生helper退出', { code: t.code, error: t.error }); if (nativeRunning.value) { const stats = endCameraSession(); nativeRunning.value=false; running.value=false; nativeConnected.value = null; status.value = `iPhone 互联摄像头已断开${t?.error ? '：'+t.error : ''}。${statsText(stats)}`; startAppleWatch() } })
  document.addEventListener('fullscreenchange', onFullscreenChange)
  window.api?.onFullscreenChange?.(on => { isFullscreen.value = !!on })
  navigator.mediaDevices?.addEventListener?.('devicechange', onDeviceChange)
  // 启动只查状态和枚举，不自动请求权限（避免权限框一闪而过）；点「获取权限」再触发
  try {
    const p = await window.api?.permission?.()
    permissionState.value = (typeof p === 'object' && p ? p.status : p) || 'unknown'
  } catch { permissionState.value = 'unknown' }
  try {
    const { list, raw } = await enumerateOnly()
    devices.value = list
    rawCount.value = raw
    checked.value = true
    rememberEnumerated(list)
    syncSelection()
    syncModel()
  } catch (e) {
    syncModel()
  }
  syncModel()
  if (!isPopout && category.value === 'apple' && permissionState.value !== 'denied' && permissionState.value !== 'restricted') startAppleWatch()
  if (isPopout) { if (category.value === 'monitor' && lanUrl.value.trim()) { await connectLan() } else { await requestPermission(); if (!running.value) await start() } return }
  if (permissionState.value === 'denied' || permissionState.value === 'restricted') {
    error.value = DENIED_TEXT
    status.value = DENIED_TEXT
  } else if (permissionState.value === 'granted') {
    setStatusFromDevices()
  } else if (rawCount.value > 0) {
    status.value = '已检测到摄像头设备。点「获取权限」，在系统弹窗中点「允许」后即可预览。'
  } else {
    status.value = CONNECT_HINT[category.value]
  }
})
onBeforeUnmount(() => {
  if (cameraTimer) { clearInterval(cameraTimer); cameraTimer = null }
  if (recordTimer) { clearInterval(recordTimer); recordTimer = null }
  document.removeEventListener('fullscreenchange', onFullscreenChange)
  navigator.mediaDevices?.removeEventListener?.('devicechange', onDeviceChange)
  stopAppleWatch()
  stopStream()
})
</script>

<template>
  <div v-if="isPopout" class="popout" :class="{ 'is-fullscreen': isFullscreen }">
    <div v-if="mode === 'normal'" class="frame pop-frame">
      <img v-if="nativeRunning && nativeFrame" class="lan-img" :src="nativeFrame" :style="{ transform: mirror ? 'scaleX(-1)' : 'none' }" />
      <img v-else-if="networkMode === 'img'" ref="lanImgEl" class="lan-img" :src="networkUrl" :style="{ transform: mirror ? 'scaleX(-1)' : 'none' }" @load="onLanImgLoad" @error="onLanImgError" />
      <video v-else ref="videoEl" autoplay playsinline muted :style="{ transform: mirror ? 'scaleX(-1)' : 'none' }" @loadedmetadata="onLanVideoMeta"></video>
      <p v-if="!running" class="placeholder">未预览</p>
      <button type="button" class="fs-btn" title="全屏预览" @click.stop="toggleFullscreen"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"/></svg></button>
    </div>
    <div v-else class="circle-wrap pop-frame">
      <div class="circle" :style="{ width: circleSize + 'px', height: circleSize + 'px' }">
        <img v-if="nativeRunning && nativeFrame" class="lan-img" :src="nativeFrame" :style="{ transform: mirror ? 'scaleX(-1)' : 'none' }" />
      <img v-else-if="networkMode === 'img'" ref="lanImgEl" class="lan-img" :src="networkUrl" :style="{ transform: mirror ? 'scaleX(-1)' : 'none' }" @load="onLanImgLoad" @error="onLanImgError" />
      <video v-else ref="videoEl" autoplay playsinline muted :style="{ transform: mirror ? 'scaleX(-1)' : 'none' }" @loadedmetadata="onLanVideoMeta"></video>
      </div>
      <p v-if="!running" class="placeholder">未预览</p>
      <button type="button" class="fs-btn" title="全屏预览" @click.stop="toggleFullscreen"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"/></svg></button>
    </div>
  </div>
  <div v-else class="page" :class="{ 'is-fullscreen': isFullscreen }">
    <h1>摄像头检测 <small>v{{ appVersion }}</small> <button type="button" class="btn small" :disabled="updateChecking" @click="checkUpdate">{{ updateChecking ? '检查中…' : '检查更新' }}</button><button v-if="updateUrl" type="button" class="btn small" @click="openUpdateDownload">打开下载</button></h1>
    <p v-if="updateMsg" class="status-line">{{ updateMsg }}</p>


    <div class="bar">
      <label class="lbl">摄像头来源
        <select v-model="category" class="sel" @change="onCategoryChange(false)">
          <option value="apple">Apple产品</option>
          <option value="camera">相机</option>
          <option value="usb">USB摄像头</option>
          <option value="monitor">监控摄像头</option>
        </select>
      </label>
      <label class="lbl model-lbl">型号
        <input class="sel model" readonly :value="modelText" :title="modelText" />
      </label>
      <div class="known">
        <span class="known-title">已连过的设备（{{ knownDevices.length }}台）</span>
        <template v-if="knownDevices.length <= 4">
          <span v-for="d in knownDevices" :key="d.type + '|' + d.label" class="known-wrap">
            <button type="button" class="btn small known-btn"
              :class="{ primary: running && actual && actual.label === d.label && actual.type === d.type }"
              :title="`一键连接 ${d.label}（${CATEGORY_LABELS[d.type]}）`"
              @click="connectKnown(d)">{{ d.label }}</button>
            <button type="button" class="known-del" :title="`删除已连过的设备 ${d.label}`"
              :aria-label="`删除已连过的设备 ${d.label}`" @click.stop="removeKnown(d)"><svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M5 5l14 14M19 5L5 19"/></svg></button>
          </span>
        </template>
        <select v-else class="sel known-select" @change="connectKnownByIndex">
          <option value="">选择一台连接…</option>
          <option v-for="(d, i) in knownDevices" :key="d.type + '|' + d.label" :value="i">{{ d.label }}（{{ CATEGORY_LABELS[d.type] }}）</option>
        </select>
      </div>
    </div>
    <div class="actions">
      <button class="btn primary" :disabled="requesting" @click="requestPermission">{{ requesting ? '请求中…' : '获取权限' }}</button>
      <button class="btn" :disabled="starting || requesting" @click="start">{{ starting ? '打开中…' : '开始预览' }}</button>
      <button class="btn" :disabled="!running && !popoutRunning && !appleWatching" @click="stopPreview">停止</button>
      <button class="btn" :class="{ primary: recording || popoutRecording }" :disabled="startingRecord || (!running && !recording && !popoutRunning && !popoutRecording)" @click="toggleRecord">{{ startingRecord ? '打开麦克风…' : (recording ? `停止录制 ${formatDuration(recordSeconds)}` : (popoutRecording ? `停止录制 ${formatDuration(popoutRecordSeconds)}` : '开始录制视频')) }}</button>
      <button class="btn" :disabled="!running && !popoutRunning" @click="snapshot">截图保存 PNG</button>
    </div>

    <div v-if="category === 'monitor'" class="lan-row">
      <input class="sel lan-input" v-model="lanUrl" placeholder="局域网画面地址，如 http://账号:密码@192.168.5.64/ISAPI/Streaming/channels/101/picture" @keyup.enter="connectLan" />
      <button class="btn" :disabled="scanning" @click="scanLan">{{ scanning ? '扫描中…' : '扫描局域网' }}</button>
      <button class="btn primary" @click="connectLan">连接网络摄像头</button>
    </div>
    <div v-if="category === 'monitor' && lanCandidates.length" class="lan-candidates">
      <button v-for="c in lanCandidates" :key="c.ip" type="button" class="btn small" @click="pickLanCandidate(c)">{{ c.ip }}（{{ c.ports.join('/') }}）</button>
    </div>



    <p class="status-line">{{ status }}</p>

    <div class="stage" ref="stageEl" :class="{ 'window-mode': windowMode, 'is-fullscreen': isFullscreen }">
      <div v-if="!isFullscreen" class="preview-bar">
        <span>预览窗口</span>
        <span class="preview-btns">
          <button type="button" class="btn small" @click="popoutPreview">拖出独立窗口</button>
          <button type="button" class="btn small" :class="{ primary: windowMode }" @click="toggleWindowMode">窗口模式</button>
        </span>
      </div>
      <div v-if="mode === 'normal'" class="frame">
        <img v-if="nativeRunning && nativeFrame" class="lan-img" :src="nativeFrame" :style="{ transform: mirror ? 'scaleX(-1)' : 'none' }" />
        <img v-else-if="networkMode === 'img'" ref="lanImgEl" class="lan-img" :src="networkUrl" :style="{ transform: mirror ? 'scaleX(-1)' : 'none' }" @load="onLanImgLoad" @error="onLanImgError" />
        <video v-else ref="videoEl" autoplay playsinline muted
          :style="{ transform: mirror ? 'scaleX(-1)' : 'none' }" @loadedmetadata="onLanVideoMeta"></video>
        <p v-if="!running" class="placeholder">未预览</p>
        <button type="button" class="fs-btn" :title="isFullscreen ? '退出全屏' : '全屏预览'" :aria-label="isFullscreen ? '退出全屏' : '全屏预览'" @click.stop="toggleFullscreen"><svg v-if="!isFullscreen" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"/></svg><svg v-if="isFullscreen" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v5H3M16 3v5h5M8 21v-5H3M16 21v-5h5"/></svg></button>
      </div>
      <div v-else class="circle-wrap">
        <div class="circle" :style="{ width: circleSize + 'px', height: circleSize + 'px' }">
          <img v-if="nativeRunning && nativeFrame" class="lan-img" :src="nativeFrame" :style="{ transform: mirror ? 'scaleX(-1)' : 'none' }" />
          <img v-else-if="networkMode === 'img'" ref="lanImgEl" class="lan-img" :src="networkUrl" :style="{ transform: mirror ? 'scaleX(-1)' : 'none' }" @load="onLanImgLoad" @error="onLanImgError" />
          <video v-else ref="videoEl" autoplay playsinline muted
            :style="{ transform: mirror ? 'scaleX(-1)' : 'none' }" @loadedmetadata="onLanVideoMeta"></video>
        </div>
        <p v-if="!running" class="placeholder">未预览</p>
        <button type="button" class="fs-btn" :title="isFullscreen ? '退出全屏' : '全屏预览'" :aria-label="isFullscreen ? '退出全屏' : '全屏预览'" @click.stop="toggleFullscreen"><svg v-if="!isFullscreen" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"/></svg><svg v-if="isFullscreen" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v5H3M16 3v5h5M8 21v-5H3M16 21v-5h5"/></svg></button>
      </div>

      <div v-if="!isFullscreen" class="stats">
        <label>实际分辨率 <input readonly :value="actual ? `${actual.width} × ${actual.height}` : ''" /></label>
        <label>实际帧率 <input readonly :value="running && networkMode !== 'img' ? `${measuredFps} fps` : ''" /></label>
        <label>打开相机时长 <input readonly :value="cameraSeconds || running || popoutRunning ? formatDuration(cameraSeconds) : ''" /></label>
        <label>录制时长 <input readonly :value="displayRecordSeconds() || recording || popoutRecording ? formatDuration(displayRecordSeconds()) : ''" /></label>
      </div>

      <div v-if="!isFullscreen" class="bar mode-bar">
        <button type="button" class="btn" :class="{ primary: mode === 'normal' }" @click="mode = 'normal'">普通画面</button>
        <button type="button" class="btn" :class="{ primary: mode === 'circle' }" @click="mode = 'circle'">圆形头像</button>
        <button type="button" class="btn" :class="{ primary: mirror }" @click="mirror = !mirror">镜像{{ mirror ? '开' : '关' }}</button>
        <label v-if="mode === 'circle'" class="lbl inline">头像大小 {{ circleSize }}px
          <input type="range" min="160" max="480" step="10" v-model.number="circleSize" />
        </label>
      </div>
    </div>

  </div>
</template>

<style>
* { box-sizing: border-box; outline: none; }
html,body,#app{height:100%}
body { margin:0; font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif; background:#f8fafc; color:#111; }
.page { padding:16px; max-width:900px; margin:0 auto; background:#f8fafc; border-radius:16px; }
h1{font-size:20px;margin:0 0 12px} h2{font-size:15px;margin:0}
.steps{margin:0 0 12px;padding:10px 14px 10px 32px;background:#fff;border:1px solid #e2e8f0;border-radius:12px;font-size:13px;line-height:1.7;color:#334155}
.bar{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.actions{display:flex;gap:10px;flex-wrap:nowrap;align-items:center;margin-top:10px;overflow-x:auto}
.actions .btn{white-space:nowrap}
.btn{padding:10px 18px;border-radius:999px;border:0;background:#e2e8f0;color:#111;font-size:14px;cursor:pointer}
.btn.primary{background:#2563eb;color:#fff}
.btn.small{padding:6px 14px;font-size:13px}
.btn:disabled{opacity:.45;cursor:not-allowed}
.sel{width:100%;padding:10px;border-radius:10px;border:1px solid #cbd5e1;background:#fff;margin:8px 0;font-size:14px}
.lbl{display:block;font-size:14px}.model{background:#fff}
.model-lbl{flex:0 1 280px;min-width:200px}
.known{display:flex;gap:8px;flex-wrap:wrap;align-items:center;flex:1;min-width:240px;padding-bottom:8px}
.known-title{font-size:14px;white-space:nowrap}
.known-btn{white-space:nowrap}
.known-wrap{position:relative;display:inline-flex}
.known-del{position:absolute;top:-7px;right:-7px;z-index:2;width:18px;height:18px;padding:0;border-radius:50%;border:1px solid #cbd5e1;background:#fff;color:#64748b;cursor:pointer;display:flex;align-items:center;justify-content:center;opacity:0;pointer-events:none;transition:opacity .15s}
.known-wrap:hover .known-del,.known-wrap:focus-within .known-del{opacity:1;pointer-events:auto}
.known-del:hover{background:#fee2e2;color:#b91c1c;border-color:#fecaca}
.known-select{width:auto;min-width:220px;margin:0}
.fs-btn{position:absolute;right:12px;bottom:12px;z-index:30;pointer-events:auto;width:40px;height:40px;border:0;border-radius:10px;background:rgba(0,0,0,.55);color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer}
.fs-btn:hover{background:rgba(0,0,0,.8)}
.fs-btn svg{pointer-events:none}
.lbl.inline{display:flex;align-items:center;gap:8px}
.request-log{display:block;width:100%;margin:10px 0;padding:10px 14px;background:#fff;border:1px solid #e2e8f0;border-radius:12px;font-size:14px;color:#111}
.err{color:#b91c1c;margin:0 0 10px;font-size:14px;line-height:1.6}
.frame{position:relative;background:#111;color:#fff;height:340px;border-radius:16px;overflow:hidden;display:flex;align-items:center;justify-content:center}
.frame video{width:100%;height:100%;object-fit:cover;pointer-events:none}
.popout{padding:12px;background:#f8fafc;min-height:100vh}.pop-frame{height:calc(100vh - 24px);min-height:240px}
.popout.is-fullscreen{padding:0}.popout.is-fullscreen .pop-frame{height:100vh;border-radius:0}
.circle-wrap{position:relative;min-height:340px;justify-content:center;display:flex;flex-direction:column;align-items:center;background:#111;border-radius:16px;padding:18px}
.circle{border-radius:50%;overflow:hidden;background:#000}
.circle video{width:100%;height:100%;object-fit:cover;pointer-events:none}
.placeholder{position:absolute;color:#fff;pointer-events:none}
.stats{display:flex;gap:12px;flex-wrap:wrap;margin-top:12px;font-size:14px}.stats label{display:flex;align-items:center;gap:6px}.stats input{width:150px;padding:7px 10px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;font-size:14px;color:#111}
.mode-bar{margin-top:12px}
.stage{position:relative}
.preview-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px;margin-bottom:8px;background:#fff;border:1px solid #cbd5e1;border-radius:12px;font-size:13px;color:#475569;user-select:none}
.preview-btns{display:flex;gap:8px}
.page:has(.stage.window-mode){max-width:none}
.stage.window-mode{width:100%}
.stage.window-mode .frame{height:calc(100vh - 330px);min-height:240px}
.stage.window-mode .circle-wrap{min-height:calc(100vh - 330px);justify-content:center}
/* 全屏（主窗原生全屏 is-fullscreen / 网页 :fullscreen 回退 / 独立窗）：
   只留画面占满整个屏幕。模板层已 v-if 移除 preview-bar/stats/mode-bar，
   这里再 display:none 兜底，任何 input/按钮/文本框都不许露出来；
   画面框宽高直接钉死 100vw/100dvh，不依赖父级高度，避免上半画面下半黑。 */
.page.is-fullscreen{max-width:none;height:100dvh;padding:0;margin:0;background:#000;border-radius:0;overflow:hidden}
.page.is-fullscreen>*:not(.stage){display:none!important}
.stage.is-fullscreen{position:fixed;inset:0;z-index:50;width:100vw!important;height:100dvh!important;transform:none!important;background:#000;padding:0;margin:0;overflow:hidden}
.stage.is-fullscreen .preview-bar,.stage.is-fullscreen .stats,.stage.is-fullscreen .mode-bar{display:none!important}
.stage.is-fullscreen .frame{width:100vw!important;height:100dvh!important;min-height:100dvh!important;border-radius:0}
.stage.is-fullscreen .frame video{width:100%;height:100%;object-fit:cover}
.stage.is-fullscreen .circle-wrap{width:100vw!important;height:100dvh!important;min-height:100dvh!important;padding:0;justify-content:center;border-radius:0}
.stage.is-fullscreen .circle{width:min(100dvh,100vw)!important;height:min(100dvh,100vw)!important}
.stage:fullscreen{width:100vw!important;height:100dvh!important;background:#000;padding:0;margin:0;overflow:hidden}
.stage:fullscreen .preview-bar,.stage:fullscreen .stats,.stage:fullscreen .mode-bar{display:none!important}
.stage:fullscreen .frame{width:100vw!important;height:100dvh!important;min-height:100dvh!important;border-radius:0}
.stage:fullscreen .frame video{width:100%;height:100%;object-fit:cover}
.stage:fullscreen .circle-wrap{width:100vw!important;height:100dvh!important;min-height:100dvh!important;padding:0;justify-content:center;border-radius:0}
.stage:fullscreen .circle{width:min(100dvh,100vw)!important;height:min(100dvh,100vw)!important}
.popout.is-fullscreen{height:100dvh;padding:0;background:#000;overflow:hidden}
.popout.is-fullscreen .pop-frame{width:100vw!important;height:100dvh!important;min-height:100dvh!important;border-radius:0}
.popout.is-fullscreen .frame video,.popout.is-fullscreen .circle video{width:100%;height:100%;object-fit:cover}
.popout.is-fullscreen .circle-wrap{height:100dvh!important;border-radius:0;padding:0;justify-content:center}
.popout.is-fullscreen .circle{width:min(100dvh,100vw)!important;height:min(100dvh,100vw)!important}
.hint{color:#64748b;font-size:13px;line-height:1.6}
.lan-row{display:flex;gap:10px;align-items:center;margin-top:10px}
.lan-input{flex:1;margin:0}
.lan-candidates{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
.status-line{margin:0 0 10px;font-size:14px;line-height:1.6;color:#334155}
.log-line{margin:0 0 10px;font-size:12px;line-height:1.6;color:#64748b;word-break:break-all}
/* 连接回执 + 手动选相机 */
.connect-feedback{margin:0 0 10px;display:flex;flex-direction:column;gap:8px}
.conn-ok,.conn-wait{display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-radius:10px;border:1px solid}
.conn-ok{background:#ecfdf5;border-color:#6ee7b7}
.conn-wait{background:#f8fafc;border-color:#e2e8f0}
.conn-dot{width:10px;height:10px;border-radius:50%;margin-top:4px;flex-shrink:0;background:#22c55e;box-shadow:0 0 0 4px rgba(34,197,94,.18)}
.conn-dot.gray{background:#cbd5e1;box-shadow:none}
.conn-txt{display:flex;flex-direction:column;gap:2px}
.conn-txt strong{font-size:14px;color:#111827}
.conn-sub{font-size:12px;color:#475569;line-height:1.5}
</style>
