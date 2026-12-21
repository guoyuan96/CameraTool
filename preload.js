// IPC 名必须与 main.js 的 ipcMain.handle 一致：camera:permission / camera:request-permission
// requestPermission 返回 { granted, status, platform, error? }，界面据此显示结果，不能丢弃返回值
const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('api', {
  apiVersion: 2,
  permission: () => ipcRenderer.invoke('camera:permission'),
  debugLog: (line) => ipcRenderer.invoke('debug:log', line),
  debugLogInfo: () => ipcRenderer.invoke('debug:info'),
  knownLoad: () => ipcRenderer.invoke('known:load'),
  knownSave: (data) => ipcRenderer.invoke('known:save', data),
  nativeList: () => ipcRenderer.invoke('native:list'),
  nativeStart: (id) => ipcRenderer.invoke('native:start', id),
  nativeStop: () => ipcRenderer.invoke('native:stop'),
  onNativeFrame: (cb) => ipcRenderer.on('native:frame', (_e, f) => cb(f)),
  onNativeLog: (cb) => ipcRenderer.on('native:log', (_e, t) => cb(t)),
  onNativeExit: (cb) => ipcRenderer.on('native:exit', (_e, t) => cb(t)),
  scanLan: () => ipcRenderer.invoke('camera:scan-lan'),
  requestPermission: () => ipcRenderer.invoke('camera:request-permission'),
  requestMicrophone: () => ipcRenderer.invoke('camera:request-microphone'),
  windowMode: (on) => ipcRenderer.invoke('window:window-mode', !!on),
  toggleFullscreen: () => ipcRenderer.invoke('window:toggle-fullscreen'),
  onFullscreenChange: (cb) => ipcRenderer.on('window:fullscreen-change', (_e, on) => cb(on)),
  popout: (category) => ipcRenderer.invoke('window:popout', category),
  onPopoutClosed: (cb) => ipcRenderer.on('window:popout-closed', () => cb()),
  controlPopout: (cmd, payload) => ipcRenderer.invoke('window:popout-control', cmd, payload),
  onPopoutControl: (cb) => ipcRenderer.on('window:popout-control', (_e, cmd, payload) => cb(cmd, payload)),
  reportPopoutState: (state) => ipcRenderer.invoke('window:popout-state', state),
  onPopoutState: (cb) => ipcRenderer.on('window:popout-state', (_e, state) => cb(state))
})
