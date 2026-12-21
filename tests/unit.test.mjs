import fs from 'node:fs';
function extract(src,name){const i=src.indexOf('function '+name+'(');if(i<0)throw new Error('missing '+name);let d=0;for(let j=src.indexOf('{',i);j<src.length;j++){if(src[j]==='{')d++;if(src[j]==='}'&&--d===0)return src.slice(i,j+1)}throw new Error('unbalanced '+name)}
function load(file,names){const src=fs.readFileSync(new URL(file,import.meta.url),'utf8');return new Function(names.map(n=>extract(src,n)).join('\n')+';return {'+names.join(',')+'}')()}

import test from 'node:test'; import assert from 'node:assert';
const f=load('../src/App.vue',['formatDuration','formatLogSize','scrubLog','classify','parseUsbIds','cleanLabel']);
test('duration/log size',()=>{assert.equal(f.formatDuration(3661),'01:01:01');assert.equal(f.formatDuration(-5),'00:00:00');assert.equal(f.formatLogSize(0),'0.00MB');assert.equal(f.formatLogSize(1048576),'1.00MB')});
test('scrub credentials',()=>assert.equal(f.scrubLog('http://admin:pw@192.168.1.2/x'),'http://***:***@192.168.1.2/x'));
test('classify',()=>{assert.equal(f.classify('iPhone'),'apple');assert.equal(f.classify('Hikvision'),'monitor');assert.equal(f.classify('DJI Action'),'camera');assert.equal(f.classify('2K USB Camera'),'usb')});
test('usb ids dedupe name',()=>{assert.deepEqual(f.parseUsbIds('2K USB Camera (2BDF:028A)'),{vendorId:'2bdf',productId:'028a'});assert.equal(f.cleanLabel('2K USB Camera (2bdf:028a)'),'2K USB Camera')});

// 检查更新：版本号比对 + GitHub Release 404/新版/最新版判定（假 fetch，不联网）
const _uc = fs.readFileSync(new URL('../src/update-check.js', import.meta.url), 'utf8')
const _extract = (src, name) => { const i = src.indexOf('function ' + name + '('); let d = 0; for (let j = src.indexOf('{', i); j < src.length; j++) { if (src[j] === '{') d++; if (src[j] === '}' && --d === 0) return src.slice(i, j + 1) } }
const _cmp = new Function(_extract(_uc, 'compareVersion') + ';return compareVersion')()
const _check = new Function('compareVersion', 'APP_VERSION', 'return async ' + _extract(_uc, 'checkForUpdate'))(_cmp, '1.0.0')
test('compareVersion', () => { assert.equal(_cmp('1.3.0','1.2.9'),1); assert.equal(_cmp('v2.0.0','2.0.0'),0); assert.equal(_cmp('1.0','1.0.1'),-1) })
test('checkForUpdate no-release 404 honest', async () => { const r = await _check('X','1.0.0', async () => ({ status: 404, ok: false })); assert.equal(r.status,'no-release') })
test('checkForUpdate available picks dmg', async () => { const r = await _check('X','1.0.0', async () => ({ status: 200, ok: true, json: async () => ({ tag_name: 'v1.1.0', html_url: 'h', assets: [{ name: 'a.zip', browser_download_url: 'z' }, { name: 'a.dmg', browser_download_url: 'd' }] }) })); assert.equal(r.status,'available'); assert.equal(r.url,'d') })
test('checkForUpdate latest', async () => { const r = await _check('X','1.0.0', async () => ({ status: 200, ok: true, json: async () => ({ tag_name: 'v1.0.0', assets: [] }) })); assert.equal(r.status,'latest') })

test('preview contain no crop',()=>{const s=fs.readFileSync(new URL('../src/App.vue',import.meta.url),'utf8');assert.match(s,/\.frame\{[^}]*aspect-ratio:16\/9/);assert.match(s,/\.frame video,\.frame \.lan-img\{[^}]*object-fit:contain/);assert.doesNotMatch(s,/\.frame video\{[^}]*object-fit:cover/);assert.doesNotMatch(s,/fullscreen \.frame video[^{]*\{[^}]*object-fit:cover/);assert.match(s,/\.circle video,\.circle \.lan-img\{[^}]*object-fit:cover/)});

test('focus capability log + continuous/manual/click',()=>{const s=fs.readFileSync(new URL('../src/App.vue',import.meta.url),'utf8');assert.match(s,/getCapabilities/);assert.match(s,/writeLog\('摄像头能力'/);assert.match(s,/focusMode: 'continuous'/);assert.match(s,/focusMode: 'manual', focusDistance/);assert.match(s,/pointsOfInterest/);assert.match(s,/自动对焦/);assert.match(s,/手动对焦/);assert.match(s,/定焦（设备不支持对焦）/);assert.match(s,/实际分辨率/)});
test('iphone helper lens info fields',()=>{const s=fs.readFileSync(new URL('../native/continuity-helper.swift',import.meta.url),'utf8');for(const k of ['position','deviceType','activeFormat','DEVICE_INFO'])assert.ok(s.includes(k),k);const a=fs.readFileSync(new URL('../src/App.vue',import.meta.url),'utf8');for(const k of ['af.videoFieldOfView','maxFov','.constituentDevices','.isVirtualDevice','AVCaptureSessionInterruptionReasonKey]'])assert.ok(!s.includes(k),'macOS unavailable '+k);assert.match(a,/iPhone镜头信息/)});
test('record direct webm vp8 first, no mp4 trial, no canvas scale',()=>{const s=fs.readFileSync(new URL('../src/App.vue',import.meta.url),'utf8');assert.ok(s.indexOf('codecs=vp8,opus')<s.indexOf('codecs=vp9,opus'));assert.doesNotMatch(s,/mp4MimeCandidates\(hasAudio\)/);assert.doesNotMatch(s,/mp4Stream/);assert.doesNotMatch(s,/recordScaleTimer = setInterval/);assert.match(s,/录制降载/);assert.match(s,/applyConstraints\(\{ width: \{ ideal: 1920 \}/);assert.match(s,/录制停止/);const f2=load('../src/App.vue',['recordSize']);assert.deepEqual(f2.recordSize(2560,1440),{width:1920,height:1080})});

test('preview success clears stale error, late failure cannot overwrite',()=>{const s=fs.readFileSync(new URL('../src/App.vue',import.meta.url),'utf8');assert.match(s,/function markPreviewSuccess\(text\) \{ error\.value = ''; status\.value = text \}/);assert.match(s,/markPreviewSuccess\(`预览中：\$\{device/);assert.match(s,/迟到打开失败已忽略/);assert.match(s,/枚举失败已忽略\(预览中\)/)});

test('mic priority DJI first, camera fallback, actual source logged',()=>{const f=load('../src/App.vue',['pickMicInput']);const cam={deviceId:'c',label:'Default - 2K USB Camera-Audio',groupId:'g'};const dji={deviceId:'d',label:'Wireless Mic Rx',groupId:'x'};assert.equal(f.pickMicInput([cam,dji],'g').device.deviceId,'d');assert.equal(f.pickMicInput([cam],'g').device.deviceId,'c');assert.equal(f.pickMicInput([cam],'').device,null);const s=fs.readFileSync(new URL('../src/App.vue',import.meta.url),'utf8');assert.match(s,/录制麦克风选择/);assert.match(s,/录制麦克风实际来源/);assert.match(s,/来源：\$\{audioLabel\}/)});
test('webm auto transcode save, no audio resample burden',()=>{const s=fs.readFileSync(new URL('../src/App.vue',import.meta.url),'utf8');assert.doesNotMatch(s,/createMediaStreamDestination/);assert.match(s,/saveRecordingMp4/);assert.match(s,/正在自动转码为 MP4/);const m=fs.readFileSync(new URL('../main.js',import.meta.url),'utf8');assert.match(m,/record:save-mp4/);const p=fs.readFileSync(new URL('../preload.js',import.meta.url),'utf8');assert.match(p,/saveRecordingMp4/);const pkg=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8'));assert.ok(pkg.build.files.includes('recording-save.cjs'));assert.ok(JSON.stringify(pkg.build.extraResources).includes('ffmpeg-bin'))});
test('recording-save webm converts to mp4 and deletes temp webm',async()=>{const {saveRecordingMp4,buildFfmpegArgs}=await import('../recording-save.cjs');const os=await import('node:os');const dir=fs.mkdtempSync(os.tmpdir()+'/camrec-');const bin=pathJoin(dir,'ffmpeg');fs.writeFileSync(bin,'x',{mode:0o755});const r=await saveRecordingMp4({data:Buffer.from('webmdata'),filename:'摄像头录制-test.webm',mimeType:'video/webm',downloadsDir:dir+'/dl',tmpDir:dir+'/tmp',ffmpegPath:bin,execFileImpl:(b,args,opts,cb)=>{assert.ok(args.includes('libx264')&&args.includes('aac'));fs.writeFileSync(args.at(-1),'mp4data');cb(null,'','')}});assert.equal(r.ok,true);assert.equal(r.converted,true);assert.ok(r.file.endsWith('.mp4'));assert.equal(fs.readdirSync(dir+'/tmp').length,0);assert.equal(fs.readdirSync(dir+'/dl').filter(x=>x.endsWith('.webm')).length,0);assert.ok(buildFfmpegArgs('a.webm','b.mp4').includes('+faststart'));assert.ok(buildFfmpegArgs('a.webm','b.mp4','h264_videotoolbox').includes('h264_videotoolbox'))});
function pathJoin(a,b){return a+'/'+b}

test('long record stream appends to disk, finish transcodes, no memory blob', async () => {
  const { createRecordingStream } = await import('../recording-stream.cjs')
  const os = await import('node:os')
  const dir = fs.mkdtempSync(os.tmpdir() + '/camstream-')
  const bin = dir + '/ffmpeg'; fs.writeFileSync(bin, 'x', { mode: 0o755 })
  const exec = (b, args, opts, cb) => { fs.writeFileSync(args.at(-1), 'mp4'); cb(null, '', '') }
  const st = createRecordingStream({ recoveryDir: dir + '/rec', downloadsDir: dir + '/dl', ffmpegPath: bin, execFileImpl: exec })
  const s0 = st.start({ filename: '摄像头录制-long', mimeType: 'video/webm;codecs=vp8,opus' })
  assert.equal(s0.ok, true); assert.ok(s0.freeBytes > 0)
  let last
  for (let i = 0; i < 3600; i++) last = st.append(s0.id, Buffer.alloc(1024, i % 251)) // 模拟 1 小时逐秒 chunk
  assert.equal(last.bytes, 3600 * 1024); assert.equal(last.chunks, 3600)
  assert.equal(fs.statSync(s0.file).size, 3600 * 1024) // 已在磁盘，不在内存
  const r = await st.finish(s0.id)
  assert.equal(r.ok, true); assert.ok(r.file.endsWith('.mp4')); assert.equal(r.inputBytes, 3600 * 1024)
  assert.equal(fs.readdirSync(dir + '/rec').length, 0) // .part+sidecar 清干净
  const src = fs.readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
  assert.match(src, /recordStreamAppend/); assert.match(src, /recordPendingBytes > 8 \* 1024 \* 1024/); assert.match(src, /recorder\.pause\(\)/)
  assert.match(src, /磁盘剩余/); assert.match(src, /录制文件/); assert.match(src, /恢复转 MP4/)
  const f3 = load('../src/App.vue', ['formatBytes'])
  assert.equal(f3.formatBytes(2.7 * 1024 ** 3), '2.70GB'); assert.equal(f3.formatBytes(500 * 1024 ** 2), '500.0MB')
})
test('crash orphan listed, recover transcodes, discard deletes', async () => {
  const { createRecordingStream } = await import('../recording-stream.cjs')
  const os = await import('node:os')
  const dir = fs.mkdtempSync(os.tmpdir() + '/camorphan-')
  const bin = dir + '/ffmpeg'; fs.writeFileSync(bin, 'x', { mode: 0o755 })
  const exec = (b, args, opts, cb) => { fs.writeFileSync(args.at(-1), 'mp4'); cb(null, '', '') }
  const mk = () => createRecordingStream({ recoveryDir: dir + '/rec', downloadsDir: dir + '/dl', ffmpegPath: bin, execFileImpl: exec })
  const a = mk(); const s1 = a.start({ filename: '摄像头录制-crash' }); a.append(s1.id, Buffer.from('partial-webm'))
  const s2 = a.start({ filename: '摄像头录制-drop' }); a.append(s2.id, Buffer.from('drop-me'))
  const b = mk() // 模拟重启：新实例无会话，.part+sidecar 成孤儿
  const orphans = b.listOrphans(); assert.equal(orphans.length, 2)
  const r = await b.recover(orphans[0].id); assert.equal(r.ok, true); assert.ok(r.file.endsWith('.mp4'))
  assert.equal(b.discard(orphans[1].id).ok, true); assert.equal(b.listOrphans().length, 0)
})

test('record start awaited, append captures sid, knownSave plain object', async () => {
  const src = fs.readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
  assert.match(src, /await startAttempt\(\)/)
  assert.doesNotMatch(src, /\n    startAttempt\(\)\n    recording\.value = true/)
  assert.match(src, /const sid = recordStreamId \/\/ 捕获会话 id/)
  assert.match(src, /recordStreamAppend\(\{ id: sid/)
  assert.match(src, /knownSave\?\.\(JSON\.parse\(JSON\.stringify/)
})

test('recording enabled, native AVFoundation MP4 + DJI mic', () => {
  const s = fs.readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
  assert.match(s, /const RECORDING_ENABLED = true/)
  assert.doesNotMatch(s, /RECORDING_ENABLED = false/)
  assert.match(s, /recordNativeStart/)
  assert.match(s, /startNativeRecord/)
  assert.match(s, /stopNativeRecord/)
  assert.match(s, /restorePreviewAfterNativeRecord/)
  assert.match(s, /chooseMicLabel/)
  assert.match(s, /原生 MP4/)
  const swift = fs.readFileSync(new URL('../native/continuity-helper.swift', import.meta.url), 'utf8')
  for (const k of ['AVAssetWriter', 'AVVideoCodecType.h264', 'kAudioFormatMPEG4AAC', 'movieFragmentInterval',
    'AVCaptureAudioDataOutput', 'RECORDING', 'DONE', '找不到麦克风', '1920', '1080', '12_000_000'])
    assert.ok(swift.includes(k), k)
  for (const k of ['.constituentDevices', '.isVirtualDevice', '.videoFieldOfView', 'AVCaptureSessionInterruptionReasonKey]', 'sessionPreset = .inputPriority', '.builtInMicrophone'])
    assert.ok(!swift.includes(k), 'macOS unavailable ' + k)
  const m = fs.readFileSync(new URL('../main.js', import.meta.url), 'utf8')
  assert.match(m, /record:native-start/); assert.match(m, /record:native-stop/)
  assert.match(m, /record:native-progress/)
  const pre = fs.readFileSync(new URL('../preload.js', import.meta.url), 'utf8')
  assert.match(pre, /recordNativeStart/); assert.match(pre, /recordNativeStop/)
  const plist = fs.readFileSync(new URL('../native/Info.plist', import.meta.url), 'utf8')
  assert.match(plist, /NSMicrophoneUsageDescription/)
})

test('record session preset macOS available', () => {
  const swift = fs.readFileSync(new URL('../native/continuity-helper.swift', import.meta.url), 'utf8')
  assert.ok(!swift.includes('sessionPreset = .inputPriority'), 'inputPriority unavailable on macOS')
  assert.match(swift, /canSetSessionPreset\(\.hd1920x1080\)/)
  assert.match(swift, /sessionPreset = \.hd1920x1080/)
})

test('record frame duration clamped to device range, exit signal logged', () => {
  const swift = fs.readFileSync(new URL('../native/continuity-helper.swift', import.meta.url), 'utf8')
  assert.ok(!swift.includes('activeVideoMinFrameDuration = CMTime(value: 1, timescale: 30)'), 'hard 1/30 crashes 2K USB camera')
  assert.match(swift, /videoSupportedFrameRateRanges/)
  assert.match(swift, /range\.minFrameDuration/)
  assert.match(swift, /range\.maxFrameDuration/)
  const m = fs.readFileSync(new URL('../main.js', import.meta.url), 'utf8')
  assert.match(m, /proc\.on\('exit', \(code, signal\)/)
  assert.match(m, /原生录制helper退出/)
  assert.ok(!m.includes('录制 helper 退出 code=${code}'), 'code=null hides signal')
})

test('native record audit: preview off record queue, first-frame RECORDING, disconnect finish, audio pts clamp', () => {
  const swift = fs.readFileSync(new URL('../native/continuity-helper.swift', import.meta.url), 'utf8')
  assert.match(swift, /record-preview/)
  assert.match(swift, /previewBusy/)
  assert.match(swift, /1280\.0 \/ Double\(w\)/)
  assert.match(swift, /if frames == 1 \{ onFirstFrame/)
  assert.ok(!swift.includes('session.startRunning()\n    emitErr("RECORDING"'), 'RECORDING before first frame is fake success')
  assert.match(swift, /finishRecording\(\)/)
  assert.match(swift, /wasInterruptedNotification, object: session/)
  assert.match(swift, /wasDisconnectedNotification, object: camera/)
  assert.match(swift, /wasDisconnectedNotification, object: mic/)
  assert.match(swift, /retimed\(sampleBuffer, isVideo: false\)/)
  assert.match(swift, /audioStartOffsetMs/)
  assert.match(swift, /recW = d\.0 & ~1/)
  assert.match(swift, /applyChosenFormat\(\)/)
  assert.match(swift, /MJPG/)
  const m = fs.readFileSync(new URL('../main.js', import.meta.url), 'utf8')
  assert.match(m, /帧数异常/)
  assert.match(m, /seconds \* 15/)
  const a = fs.readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
  assert.match(a, /r\.warning/)
})

test('data dir unified CameraTool/logs, legacy migrated not deleted', () => {
  const m = fs.readFileSync(new URL('../main.js', import.meta.url), 'utf8')
  assert.match(m, /DATA_DIR_NAME = 'CameraTool'/)
  assert.match(m, /logs', 'debug\.log/)
  assert.match(m, /camera-check-v2/)
  assert.match(m, /\.data-dir-migrated\.json/)
  assert.ok(!/rmSync|unlinkSync\(.*old/.test(m), 'legacy dir retained')
  const a = fs.readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
  assert.ok(a.includes('CameraTool/logs/debug.log'))
  assert.ok(!a.includes('camera-check-v2/debug.log'))
})

test('native record retimes pts epoch jump (first frame 0, then host clock)', () => {
  const swift = fs.readFileSync(new URL('../native/continuity-helper.swift', import.meta.url), 'utf8')
  assert.match(swift, /CMSampleBufferCreateCopyWithNewTiming/)
  assert.match(swift, /startSession\(atSourceTime: \.zero\)/)
  assert.ok(!swift.includes('startSession(atSourceTime: pts)'), 'session at first-frame pts breaks on epoch jump')
  assert.match(swift, /delta > 2\.0/)
  assert.match(swift, /ptsJumps/)
  assert.match(swift, /firstVideoRawPts/)
  assert.match(swift, /writerErrorText/)
})

test('native record preview never freezes on writer failure, helper exits at once', () => {
  const swift = fs.readFileSync(new URL('../native/continuity-helper.swift', import.meta.url), 'utf8')
  // 预览帧必须在 writer failed 检查之前发，旧版提前 return 让画面卡住不动
  const cap = swift.slice(swift.indexOf('func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {\n            let isVideo'))
  assert.ok(cap.indexOf('sendPreview(sampleBuffer)') >= 0 && cap.indexOf('sendPreview(sampleBuffer)') < cap.indexOf('writer?.status == .failed'), 'preview must be sent before writer-failed early return')
  assert.match(swift, /func sendPreview\(_ sampleBuffer: CMSampleBuffer\)/)
  assert.match(swift, /onWriterFailed\?\(\)/)
  assert.match(swift, /sink\.onWriterFailed = \{ DispatchQueue\.global\(\)\.async \{ finishRecording\(\) \} \}/)
  // startRunning 必须在 onWriterFailed 接线之后
  assert.ok(swift.indexOf('sink.onWriterFailed') < swift.lastIndexOf('session.startRunning()'), 'wire onWriterFailed before startRunning')
  const main = fs.readFileSync(new URL('../main.js', import.meta.url), 'utf8')
  assert.match(main, /录制中途出错/)
  assert.match(main, /rec\.proc\.kill\(\)/)
})

test('native record clarity: native 2K format, fps30 range, 1280 preview, format logged', () => {
  const swift = fs.readFileSync(new URL('../native/continuity-helper.swift', import.meta.url), 'utf8')
  assert.match(swift, /dims\(\$0\)\.0 <= 2560 && dims\(\$0\)\.1 <= 1440/)
  assert.match(swift, /func fps30/)
  assert.match(swift, /20_000_000/)
  assert.match(swift, /1280\.0 \/ Double\(w\)/)
  assert.match(swift, /formatSubtype/)
  assert.match(swift, /try\? applyChosenFormat\(holdLock: true\)/)
})

test('helper SIGKILL probe: pickHelper tries candidates, never record with dead bin', () => {
  const m = fs.readFileSync(new URL('../main.js', import.meta.url), 'utf8')
  assert.match(m, /async function pickHelper\(\)/)
  assert.match(m, /spawn\(bin, \['list', '0'\]\)/)
  assert.match(m, /helper探活被杀/)
  assert.match(m, /const bin = await pickHelper\(\)/)
  assert.match(m, /Cmd\+Q 完全退出本 App/)
})

test('native record writer sized by actual first frame, config lock held over startRunning', () => {
  const swift = fs.readFileSync(new URL('../native/continuity-helper.swift', import.meta.url), 'utf8')
  // 真机 22:09：选定 2560x1440、预设 .high 在 startRunning 把实际帧改回 1920x1080，
  // writer 预配 2560 与帧不一致，第二帧 -11800 failed 连录 7 次全 0 字节
  assert.match(swift, /func applyChosenFormat\(holdLock: Bool = false\)/)
  assert.match(swift, /if !holdLock \{ camera\.unlockForConfiguration\(\)/)
  assert.match(swift, /applyChosenFormat\(holdLock: true\)/)
  assert.match(swift, /func makeWriter\(actualW aw: Int, actualH ah: Int\) -> Bool/)
  assert.match(swift, /makeWriter\(actualW: actualW, actualH: actualH\)/)
  assert.ok(!swift.includes('let sink = RecordSink(writer:'), 'writer must not be prebuilt at chosen size')
  assert.match(swift, /chosenWidth/)
})

test('preview freeze after record: stale helper exit ignored, 16:9 format preferred', () => {
  const main = fs.readFileSync(new URL('../main.js', import.meta.url), 'utf8')
  const app = fs.readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
  const swift = fs.readFileSync(new URL('../native/continuity-helper.swift', import.meta.url), 'utf8')
  // 真机 22:25/22:27/22:29：旧 stream helper 被接管杀掉的 exit 迟到，界面误判断开 fps=0 预览冻住
  assert.match(main, /if \(nativeProc !== proc\) return/)
  assert.match(app, /nativeRecordStarting/)
  assert.match(app, /!nativeRecording\.value && !nativeRecordStarting/)
  assert.match(app, /nativeStartingId/)
  // iPhone 最大面积 1920x1440(4:3) 显示不全，优先 16:9；预览回 1080 预设并降 1280
  assert.match(swift, /func is169/)
  assert.match(swift, /let chosenFormat = fmt169 \?\?/)
  assert.match(swift, /canSetSessionPreset\(\.hd1920x1080\) \? \.hd1920x1080/)
})
