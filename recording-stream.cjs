// 长录制流式落盘：MediaRecorder 每 1 秒 chunk 经 IPC 直接 append 到磁盘 .part 文件，
// 不在渲染进程堆 Blob（50 分钟/1 小时约 2.3-2.7GB，堆内存必爆/卡死）。
// 每 chunk write+fsync，断电/崩溃最多丢最后 1 秒；sidecar .json 记状态，
// 下次启动扫描到未完成录制可一键恢复转 MP4。停录后 ffmpeg 硬件转 MP4 只交付 MP4。
const fs = require('fs')
const path = require('path')
const { safeBase, transcodeFileToMp4 } = require('./recording-save.cjs')

function diskFree(dir) {
  try { const st = fs.statfsSync(dir); return Number(st.bavail) * Number(st.bsize) } catch { return 0 }
}
function createRecordingStream({ recoveryDir, downloadsDir, ffmpegPath, resourcesPath, dirname, execFileImpl, log = () => {} }) {
  const sessions = new Map()
  let seq = 0
  const metaPath = id => path.join(recoveryDir, `${id}.json`)
  const partPath = id => path.join(recoveryDir, `${id}.part.webm`)
  // 渲染层传入的 id 只允许单段安全文件名，防止 ../ 越出恢复目录
  const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 200 && !/[\/\\\0]/.test(id) && !id.includes('..') && path.basename(id) === id
  function writeMeta(s) {
    fs.mkdirSync(recoveryDir, { recursive: true })
    const tmp = metaPath(s.id) + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify({ id: s.id, filename: s.filename, mimeType: s.mimeType, state: s.state, startedAt: s.startedAt, bytes: s.bytes, chunks: s.chunks }))
    fs.renameSync(tmp, metaPath(s.id))
  }
  function start({ filename, mimeType } = {}) {
    fs.mkdirSync(recoveryDir, { recursive: true })
    const base = safeBase(filename)
    const id = `${base}-${Date.now()}-${++seq}`
    const s = { id, filename: base, mimeType: mimeType || 'video/webm', state: 'recording', startedAt: Date.now(), bytes: 0, chunks: 0, fd: fs.openSync(partPath(id), 'w') }
    sessions.set(id, s); writeMeta(s)
    log('长录制流式开始', { id, file: partPath(id), freeBytes: diskFree(recoveryDir) })
    return { ok: true, id, file: partPath(id), bytes: 0, freeBytes: diskFree(recoveryDir) }
  }
  function append(id, data) {
    const s = sessions.get(id)
    if (!s) return { ok: false, error: '录制会话不存在（可能已结束）' }
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data || [])
    if (buf.length) { fs.writeSync(s.fd, buf); fs.fsyncSync(s.fd); s.bytes += buf.length; s.chunks += 1 }
    if (s.chunks % 10 === 0) writeMeta(s) // 每 10 秒刷新 sidecar，崩溃恢复能看到进度
    return { ok: true, bytes: s.bytes, chunks: s.chunks, freeBytes: diskFree(recoveryDir) }
  }
  async function finish(id) {
    const s = sessions.get(id)
    if (!s) return { ok: false, error: '录制会话不存在（可能已结束）' }
    sessions.delete(id)
    try { fs.fsyncSync(s.fd) } catch {}
    fs.closeSync(s.fd)
    s.state = 'stopped'; writeMeta(s)
    log('长录制流式停止', { id, bytes: s.bytes, chunks: s.chunks, seconds: Math.round((Date.now() - s.startedAt) / 1000) })
    if (!s.bytes) { try { fs.unlinkSync(partPath(id)) } catch {}; try { fs.unlinkSync(metaPath(id)) } catch {}; return { ok: false, error: '录制没有数据，未保存', bytes: 0 } }
    const r = await transcodeFileToMp4({ input: partPath(id), filename: s.filename, downloadsDir, ffmpegPath, resourcesPath, dirname, execFileImpl, log })
    try { fs.unlinkSync(metaPath(id)) } catch {}
    return { ...r, inputBytes: s.bytes, chunks: s.chunks }
  }
  function abort(id) { // 编码回退丢弃这一试：关文件删 .part/sidecar，不转码
    if (!validId(id)) return { ok: false, error: '录制记录无效' }
    const s = sessions.get(id); if (!s) return { ok: true }
    sessions.delete(id); try { fs.closeSync(s.fd) } catch {}
    for (const f of [partPath(id), metaPath(id)]) try { fs.unlinkSync(f) } catch {}
    return { ok: true }
  }
  function listOrphans() {
    let names = []
    try { names = fs.readdirSync(recoveryDir) } catch { return [] }
    const out = []
    for (const n of names) {
      if (!n.endsWith('.json')) continue
      try {
        const m = JSON.parse(fs.readFileSync(path.join(recoveryDir, n), 'utf8'))
        if (!m || !validId(m.id)) continue
        if (sessions.has(m.id)) continue // 正在录的不是孤儿
        const f = partPath(m.id)
        const bytes = fs.existsSync(f) ? fs.statSync(f).size : 0
        if (bytes > 0) out.push({ id: m.id, filename: m.filename, startedAt: m.startedAt, bytes, state: m.state })
        else {
          // 空录制：sidecar 和 0 字节 .part 一起清掉，避免残留文件越积越多
          try { fs.unlinkSync(path.join(recoveryDir, n)) } catch {}
          try { fs.unlinkSync(f) } catch {}
        }
      } catch {}
    }
    return out.sort((a, b) => a.startedAt - b.startedAt)
  }
  async function recover(id) {
    if (!validId(id) || sessions.has(id)) return { ok: false, error: '录制记录无效或仍在录制中' }
    let m
    try { m = JSON.parse(fs.readFileSync(metaPath(id), 'utf8')) } catch { return { ok: false, error: '录制记录不存在或已损坏' } }
    log('长录制恢复开始', { id, bytes: fs.existsSync(partPath(id)) ? fs.statSync(partPath(id)).size : 0 })
    const r = await transcodeFileToMp4({ input: partPath(id), filename: m.filename, downloadsDir, ffmpegPath, resourcesPath, dirname, execFileImpl, log })
    try { fs.unlinkSync(metaPath(id)) } catch {}
    return r
  }
  function discard(id) {
    if (!validId(id)) return { ok: false, error: '录制记录无效' }
    if (sessions.has(id)) return { ok: false, error: '正在录制，不能丢弃' }
    for (const f of [partPath(id), metaPath(id)]) try { fs.unlinkSync(f) } catch {}
    log('长录制恢复丢弃', { id })
    return { ok: true }
  }
  return { start, append, finish, abort, listOrphans, recover, discard, disk: () => ({ ok: true, freeBytes: diskFree(recoveryDir) }) }
}
module.exports = { createRecordingStream, diskFree }
