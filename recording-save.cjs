// 录制落盘：MP4 直录成功直接保存；WebM 回退时用打包的 ffmpeg 自动转 H.264+AAC MP4，
// 成功后删除临时 WebM，用户只拿到 MP4。转码失败才保留 WebM 并明说原因，绝不假报 MP4。
const fs = require('fs')
const path = require('path')
const { execFile } = require('child_process')

function ffmpegCandidates({ resourcesPath, dirname, platform = process.platform, arch = process.arch } = {}) {
  const exe = platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  const pkg = `@ffmpeg-installer/${platform}-${arch}`
  return [
    resourcesPath && path.join(resourcesPath, 'ffmpeg-bin', pkg, exe),
    resourcesPath && path.join(resourcesPath, 'ffmpeg-bin', exe),
    dirname && path.join(dirname, 'node_modules', pkg, exe),
    dirname && path.join(dirname, 'node_modules', '@ffmpeg-installer', `${platform}-${arch}`, exe),
    '/opt/homebrew/bin/ffmpeg',
    '/usr/local/bin/ffmpeg',
    '/usr/bin/ffmpeg',
  ].filter(Boolean)
}
function findFfmpeg(opts = {}) {
  if (opts.ffmpegPath && fs.existsSync(opts.ffmpegPath)) return opts.ffmpegPath
  return ffmpegCandidates(opts).find(p => { try { fs.accessSync(p, fs.constants.X_OK); return true } catch { return false } }) || null
}
function buildFfmpegArgs(input, output, codec = process.platform === 'darwin' ? 'h264_videotoolbox' : 'libx264') {
  const video = codec === 'h264_videotoolbox'
    ? ['-c:v', 'h264_videotoolbox', '-b:v', '8M', '-allow_sw', '1']
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20']
  return ['-hide_banner', '-loglevel', 'error', '-y', '-i', input,
    '-map', '0:v:0', '-map', '0:a?', ...video,
    '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
    '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-movflags', '+faststart', output]
}
function safeBase(name) {
  return String(name || '摄像头录制').replace(/\.(mp4|webm)$/i, '').replace(/[\\/:*?"<>|]/g, '-').slice(0, 120) || '摄像头录制'
}
function uniqueFile(dir, base, ext) {
  let p = path.join(dir, `${base}.${ext}`), i = 1
  while (fs.existsSync(p)) p = path.join(dir, `${base}-${i++}.${ext}`)
  return p
}
function runExec(execImpl, bin, args) {
  return new Promise((resolve, reject) => execImpl(bin, args, { maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
    if (err) { err.stderr = String(stderr || ''); reject(err) } else resolve({ stdout, stderr })
  }))
}

// 把已落盘的 WebM 文件转 MP4（流式长录制/崩溃恢复共用）：硬件优先，失败软件；
// 成功删源文件只交付 MP4，失败把源文件移到下载目录保留并明说。
async function transcodeFileToMp4({ input, filename, downloadsDir, ffmpegPath, resourcesPath, dirname, execFileImpl = execFile, log = () => {} }) {
  fs.mkdirSync(downloadsDir, { recursive: true })
  const base = safeBase(filename)
  const bytes = fs.existsSync(input) ? fs.statSync(input).size : 0
  if (!bytes) return { ok: false, error: '录制文件为空，未保存', bytes: 0 }
  const bin = findFfmpeg({ ffmpegPath, resourcesPath, dirname })
  if (!bin) {
    const kept = uniqueFile(downloadsDir, base, 'webm')
    try { fs.renameSync(input, kept) } catch { fs.copyFileSync(input, kept); fs.unlinkSync(input) }
    log('录制转MP4失败无ffmpeg', { file: kept, bytes })
    return { ok: false, converted: false, file: kept, bytes, error: '打包内 ffmpeg 不存在，已保留 WebM' }
  }
  const out = uniqueFile(downloadsDir, base, 'mp4')
  try {
    log('录制WebM转MP4开始', { ffmpeg: bin, inputBytes: bytes, output: out })
    try { await runExec(execFileImpl, bin, buildFfmpegArgs(input, out)) }
    catch (e1) { log('录制硬件转码失败改软件转码', { error: String(e1.stderr || e1.message || e1).slice(-300) }); await runExec(execFileImpl, bin, buildFfmpegArgs(input, out, 'libx264')) }
    const size = fs.existsSync(out) ? fs.statSync(out).size : 0
    if (!size) throw new Error('转码后 MP4 为空')
    fs.unlinkSync(input)
    log('录制WebM转MP4成功', { file: out, bytes: size, inputBytes: bytes })
    return { ok: true, converted: true, file: out, bytes: size, inputBytes: bytes }
  } catch (e) {
    try { if (fs.existsSync(out)) fs.unlinkSync(out) } catch {}
    const kept = uniqueFile(downloadsDir, base, 'webm')
    try { fs.renameSync(input, kept) } catch { try { fs.copyFileSync(input, kept); fs.unlinkSync(input) } catch {} }
    const detail = String(e.stderr || e.message || e).trim().slice(-500)
    log('录制WebM转MP4失败', { file: kept, error: detail })
    return { ok: false, converted: false, file: kept, bytes, error: `转 MP4 失败，已保留 WebM：${detail}` }
  }
}
async function saveRecordingMp4({ data, filename, mimeType, downloadsDir, tmpDir, ffmpegPath, resourcesPath, dirname, execFileImpl = execFile, log = () => {} }) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data || [])
  if (!buf.length) return { ok: false, error: '录制数据为空，未保存' }
  fs.mkdirSync(downloadsDir, { recursive: true })
  const base = safeBase(filename)
  const isMp4 = String(mimeType || '').includes('mp4') || /\.mp4$/i.test(String(filename || ''))
  if (isMp4) {
    const out = uniqueFile(downloadsDir, base, 'mp4')
    fs.writeFileSync(out, buf)
    log('录制MP4直录保存', { file: out, bytes: buf.length })
    return { ok: true, converted: false, file: out, bytes: buf.length }
  }
  fs.mkdirSync(tmpDir, { recursive: true })
  const tmpInput = path.join(tmpDir, `${base}-${Date.now()}.webm`)
  fs.writeFileSync(tmpInput, buf)
  const bin = findFfmpeg({ ffmpegPath, resourcesPath, dirname })
  if (!bin) {
    const kept = uniqueFile(downloadsDir, base, 'webm')
    fs.renameSync(tmpInput, kept)
    log('录制转MP4失败无ffmpeg', { file: kept, bytes: buf.length })
    return { ok: false, converted: false, file: kept, bytes: buf.length, error: '打包内 ffmpeg 不存在，已保留 WebM' }
  }
  const out = uniqueFile(downloadsDir, base, 'mp4')
  try {
    log('录制WebM转MP4开始', { ffmpeg: bin, inputBytes: buf.length, output: out })
    try { await runExec(execFileImpl, bin, buildFfmpegArgs(tmpInput, out)) }
    catch (e1) { log('录制硬件转码失败改软件转码', { error: String(e1.stderr || e1.message || e1).slice(-300) }); await runExec(execFileImpl, bin, buildFfmpegArgs(tmpInput, out, 'libx264')) }
    const size = fs.existsSync(out) ? fs.statSync(out).size : 0
    if (!size) throw new Error('转码后 MP4 为空')
    fs.unlinkSync(tmpInput) // 成功只留 MP4，不留 WebM 困扰
    log('录制WebM转MP4成功', { file: out, bytes: size, inputBytes: buf.length })
    return { ok: true, converted: true, file: out, bytes: size }
  } catch (e) {
    try { if (fs.existsSync(out)) fs.unlinkSync(out) } catch {}
    const kept = uniqueFile(downloadsDir, base, 'webm')
    try { fs.renameSync(tmpInput, kept) } catch { try { fs.copyFileSync(tmpInput, kept); fs.unlinkSync(tmpInput) } catch {} }
    const detail = String(e.stderr || e.message || e).trim().slice(-500)
    log('录制WebM转MP4失败', { file: kept, error: detail })
    return { ok: false, converted: false, file: kept, bytes: buf.length, error: `转 MP4 失败，已保留 WebM：${detail}` }
  }
}
module.exports = { buildFfmpegArgs, ffmpegCandidates, findFfmpeg, safeBase, saveRecordingMp4, transcodeFileToMp4, uniqueFile }
