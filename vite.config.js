import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
// renderer-dist 与 electron-builder 输出 release 分开：同用 dist 时 builder 会把
// dist/mac-arm64 正在生成的 .app 递归打进 app.asar（实测 asar 膨胀到 268MB），
// preload/main 可能缺失或损坏，表现为独立窗口「接口未加载」、全屏无反应。
export default defineConfig({ plugins: [vue()], base: './', build: { outDir: 'renderer-dist' } })
