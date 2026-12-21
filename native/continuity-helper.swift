// 原生 AVFoundation 连续互通相机 helper（绕开 Chromium enumerateDevices 不枚举 iPhone 的问题）
// Apple 手册要点（2026-12-21 debug.log 实测 devices=[] 后修正）：
// 1. DiscoverySession 必须含 .continuityCamera（macOS 14+），且进程自己的 Info.plist
//    需 NSCameraUseContinuityCameraDeviceType=true。本 helper 是裸二进制，靠链接时
//    -sectcreate __TEXT __info_plist 嵌入 native/Info.plist，否则 opt-in 对它不可见。
// 2. 连续互通发现是异步的：iPhone 要被蓝牙/Wi-Fi 唤醒后才宣告。创建 session 后
//    立刻读 devices 必然是空的，必须保留 session 并跑 RunLoop 等待（KVO/通知）。
//    旧版每秒新起进程瞬间读完就退出，永远等不到 iPhone。
// 用法：continuity-helper list [等待秒数] | stream <uniqueID>
// list 输出一行 JSON（含 optIn/waitedMs 证据）；stream 输出帧头+JPEG 字节
import AVFoundation
import CoreImage
import Foundation

func makeSessions() -> [AVCaptureDevice.DiscoverySession] {
    var types: [AVCaptureDevice.DeviceType] = [.builtInWideAngleCamera, .external]
    if #available(macOS 14.0, *) { types.append(.continuityCamera) }
    return [
        AVCaptureDevice.DiscoverySession(deviceTypes: types, mediaType: .video, position: .unspecified),
        AVCaptureDevice.DiscoverySession(deviceTypes: types, mediaType: .muxed, position: .unspecified),
    ]
}
func isContinuity(_ d: AVCaptureDevice) -> Bool {
    if #available(macOS 14.0, *) { return d.isContinuityCamera }
    let n = d.localizedName.lowercased()
    return n.contains("iphone") || n.contains("ipad")
}
// 保留 discovery session 等待设备宣告；找到连续互通设备立即返回，否则等满 waitSec
func waitDevices(waitSec: Double) -> (devices: [AVCaptureDevice], waitedMs: Int, connectedEvents: Int) {
    let sessions = makeSessions()
    var connectedEvents = 0
    let obs = NotificationCenter.default.addObserver(
        forName: AVCaptureDevice.wasConnectedNotification, object: nil, queue: .main
    ) { _ in connectedEvents += 1 }
    defer { NotificationCenter.default.removeObserver(obs) }
    func snapshot() -> [AVCaptureDevice] {
        var seen = Set<String>(); var out: [AVCaptureDevice] = []
        for s in sessions { for d in s.devices where seen.insert(d.uniqueID).inserted { out.append(d) } }
        return out
    }
    let start = Date()
    let deadline = start.addingTimeInterval(waitSec)
    var devs = snapshot()
    while !devs.contains(where: isContinuity) && Date() < deadline {
        RunLoop.main.run(mode: .default, before: Date().addingTimeInterval(0.25))
        devs = snapshot()
    }
    return (devs, Int(Date().timeIntervalSince(start) * 1000), connectedEvents)
}


// 设备字典：除基本信息外补 position/deviceType 和 activeFormat（当前格式宽高/帧率），
// 供日志判断 iPhone 后置到底系统给的是什么。
// 注意：macOS 不可用 API 不要加（编译期直接报错，try-catch 抓不到）：
// videoFieldOfView、constituentDevices、isVirtualDevice、AVCaptureSessionInterruptionReasonKey
// 均 API_UNAVAILABLE(macos)（仅 iOS/macCatalyst）。连续互通在 Mac 侧只暴露一个合成摄像头，
// 系统不给具体镜头构成，不假装知道。
func deviceDict(_ d: AVCaptureDevice) -> [String: Any] {
    let maxFmt = d.formats.map { CMVideoFormatDescriptionGetDimensions($0.formatDescription) }
        .max { Int($0.width) * Int($1.height) < Int($1.width) * Int($1.height) }
    let pos: String
    switch d.position {
    case .back: pos = "back"
    case .front: pos = "front"
    default: pos = "unspecified"
    }
    let af = d.activeFormat
    let afDims = CMVideoFormatDescriptionGetDimensions(af.formatDescription)
    let maxFps = af.videoSupportedFrameRateRanges.map { $0.maxFrameRate }.max() ?? 0
    return [
        "uniqueID": d.uniqueID, "label": d.localizedName, "modelID": d.modelID,
        "manufacturer": d.manufacturer, "isContinuity": isContinuity(d),
        "isConnected": d.isConnected,
        "maxWidth": maxFmt.map { Int($0.width) } ?? 0,
        "maxHeight": maxFmt.map { Int($0.height) } ?? 0,
        "position": pos, "deviceType": d.deviceType.rawValue,
        "activeFormat": ["width": Int(afDims.width), "height": Int(afDims.height),
                         "maxFps": maxFps],
    ]
}

func snapshotJSON(sessions: [AVCaptureDevice.DiscoverySession], waitedMs: Int, connectedEvents: Int) -> String {
    var seen = Set<String>(); var devs: [AVCaptureDevice] = []
    for s in sessions { for d in s.devices where seen.insert(d.uniqueID).inserted { devs.append(d) } }
    let devDicts: [[String: Any]] = devs.map(deviceDict)
    var defaultContinuity = ""
    if #available(macOS 14.0, *) {
        defaultContinuity = AVCaptureDevice.default(.continuityCamera, for: .video, position: .unspecified)?.localizedName ?? ""
    }
    let out: [String: Any] = [
        "ok": true,
        "auth": String(AVCaptureDevice.authorizationStatus(for: .video).rawValue),
        "devices": devDicts,
        "optIn": (Bundle.main.object(forInfoDictionaryKey: "NSCameraUseContinuityCameraDeviceType") as? Bool) ?? false,
        "bundleId": Bundle.main.bundleIdentifier ?? "",
        "waitedMs": waitedMs,
        "connectedEvents": connectedEvents,
        "defaultContinuity": defaultContinuity,
    ]
    let data = try! JSONSerialization.data(withJSONObject: out)
    return String(data: data, encoding: .utf8)!
}

let args = CommandLine.arguments
let mode = args.count > 1 ? args[1] : "list"

// watch：长驻发现会话。旧版每约 7 秒新起进程、等 6 秒就退出，DiscoverySession
// 被反复拆掉重建，iPhone 还没被蓝牙/Wi-Fi 唤醒宣告会话就没了，手机上连连接
// 提示都不出现（debug 实测 connectedEvents=0、waitedMs≈6100 只有 USB 摄像头）。
// 长驻后会话一直活着，iPhone 宣告即 KVO/通知触发，立即输出一行 JSON；
// 另每 5 秒心跳一行，waitedMs 为会话已存活毫秒数。
if mode == "watch" {
    if AVCaptureDevice.authorizationStatus(for: .video) == .notDetermined {
        AVCaptureDevice.requestAccess(for: .video) { _ in }
    }
    let sessions = makeSessions()
    let start = Date()
    var connectedEvents = 0
    func emit() {
        let line = snapshotJSON(sessions: sessions,
                                waitedMs: Int(Date().timeIntervalSince(start) * 1000),
                                connectedEvents: connectedEvents) + "\n"
        FileHandle.standardOutput.write(line.data(using: .utf8)!)
    }
    var observations: [NSKeyValueObservation] = []
    for s in sessions {
        observations.append(s.observe(\.devices, options: [.new]) { _, _ in
            DispatchQueue.main.async { emit() }
        })
    }
    let nc = NotificationCenter.default
    let obsC = nc.addObserver(forName: AVCaptureDevice.wasConnectedNotification, object: nil, queue: .main) { _ in
        connectedEvents += 1; emit()
    }
    let obsD = nc.addObserver(forName: AVCaptureDevice.wasDisconnectedNotification, object: nil, queue: .main) { _ in emit() }
    let timer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { _ in emit() }
    emit()
    RunLoop.main.run()
    _ = (observations, obsC, obsD, timer)
    exit(0)
}

if mode == "list" {
    let waitSec = args.count > 2 ? (Double(args[2]) ?? 6) : 6
    let (devs, waitedMs, connectedEvents) = waitDevices(waitSec: waitSec)
    let devDicts: [[String: Any]] = devs.map(deviceDict)
    var defaultContinuity = ""
    if #available(macOS 14.0, *) {
        defaultContinuity = AVCaptureDevice.default(.continuityCamera, for: .video, position: .unspecified)?.localizedName ?? ""
    }
    let out: [String: Any] = [
        "ok": true,
        "auth": String(AVCaptureDevice.authorizationStatus(for: .video).rawValue),
        "devices": devDicts,
        "optIn": (Bundle.main.object(forInfoDictionaryKey: "NSCameraUseContinuityCameraDeviceType") as? Bool) ?? false,
        "bundleId": Bundle.main.bundleIdentifier ?? "",
        "waitedMs": waitedMs,
        "connectedEvents": connectedEvents,
        "defaultContinuity": defaultContinuity,
    ]
    let data = try! JSONSerialization.data(withJSONObject: out)
    print(String(data: data, encoding: .utf8)!)
    exit(0)
}

// ===== 原生录制 record <摄像头uniqueID或名字> <麦克风名字或-> <输出.mp4> =====
// 为什么不用 Chromium MediaRecorder：真机实测（2026-12-21 20:43:41 开始、20:44:44 停止，
// 墙钟 63 秒）MP4 四种 mime 各 3 秒无数据，VP9 软件编码 2K 画面 CPU 顶满，
// 70,800,496 字节 WebM 转出 MP4 只有 2.998 秒/75 帧，画面卡住、无声、模糊。
// 改 AVFoundation 采集 + AVAssetWriter 硬件 H.264（VideoToolbox）+ AAC 直接写 MP4：
// 编码走硬件、文件边录边落盘（10 秒一个 fragment，崩溃/断电已写部分可播），
// 不堆内存、不转码。录制同时 stdout 回送 15fps JPEG 预览帧，界面不停画面。
// stdin 收到 STOP 一行（或 EOF）停录并 finishWriting，stderr 输出 RECORDING/DONE/ERROR JSON。
func normName(_ s: String) -> String {
    var t = s.lowercased().trimmingCharacters(in: .whitespaces)
    if t.hasPrefix("default - ") { t = String(t.dropFirst("default - ".count)) }
    if let r = t.range(of: " (", options: .backwards) { t = String(t[..<r.lowerBound]) }
    return t.trimmingCharacters(in: .whitespaces)
}
func nameMatches(_ deviceName: String, _ wanted: String) -> Bool {
    let a = normName(deviceName), b = normName(wanted)
    return !b.isEmpty && (a == b || a.contains(b) || b.contains(a))
}
func emitErr(_ tag: String, _ obj: [String: Any]) {
    if let d = try? JSONSerialization.data(withJSONObject: obj),
       let s = String(data: d, encoding: .utf8) {
        FileHandle.standardError.write("\(tag) \(s)\n".data(using: .utf8)!)
    }
}

if mode == "record" {
    guard args.count > 4 else {
        emitErr("ERROR", ["error": "usage: continuity-helper record <cameraUniqueIDOrName> <micNameOrDash> <output.mp4>"])
        exit(2)
    }
    let wantCamera = args[2], wantMic = args[3], outPath = args[4]
    if AVCaptureDevice.authorizationStatus(for: .video) == .notDetermined {
        let sem = DispatchSemaphore(value: 0)
        AVCaptureDevice.requestAccess(for: .video) { _ in sem.signal() }
        _ = sem.wait(timeout: .now() + 30)
    }
    if AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined {
        let sem = DispatchSemaphore(value: 0)
        AVCaptureDevice.requestAccess(for: .audio) { _ in sem.signal() }
        _ = sem.wait(timeout: .now() + 30)
    }
    let discovery = makeSessions() // 录制期间保留发现会话，连续互通设备不被系统回收
    let videoDevices = discovery.flatMap { $0.devices }
    var seenIDs = Set<String>()
    let cameras = videoDevices.filter { seenIDs.insert($0.uniqueID).inserted }
    guard let camera = cameras.first(where: { $0.uniqueID == wantCamera })
        ?? cameras.first(where: { nameMatches($0.localizedName, wantCamera) }) else {
        emitErr("ERROR", ["error": "找不到摄像头「\(wantCamera)」", "cameras": cameras.map { $0.localizedName }])
        exit(3)
    }
    let micSession = AVCaptureDevice.DiscoverySession(
        deviceTypes: [.microphone, .external], mediaType: .audio, position: .unspecified)
    let mics = micSession.devices
    var mic: AVCaptureDevice? = nil
    if wantMic != "-" && !wantMic.isEmpty {
        mic = mics.first(where: { nameMatches($0.localizedName, wantMic) })
        if mic == nil {
            // 指定了 DJI 却找不到：明说失败，绝不静默换摄像头麦录出用户不要的声音
            emitErr("ERROR", ["error": "找不到麦克风「\(wantMic)」", "mics": mics.map { $0.localizedName }])
            exit(3)
        }
    } else {
        mic = AVCaptureDevice.default(for: .audio)
    }

    // 按摄像头原生最高格式录（2K 摄像头就录 2560x1440，不降到 1080 把清晰度砍掉一半像素）；
    // 真机实测降 1080 后用户反馈不清楚。没有 2K 就退 1080，再退最大可用格式。
    func dims(_ f: AVCaptureDevice.Format) -> (Int, Int) {
        let d = CMVideoFormatDescriptionGetDimensions(f.formatDescription)
        return (Int(d.width), Int(d.height))
    }
    func maxFps(_ f: AVCaptureDevice.Format) -> Double {
        f.videoSupportedFrameRateRanges.map { $0.maxFrameRate }.max() ?? 0
    }
    func subtype(_ f: AVCaptureDevice.Format) -> String {
        let t = CMFormatDescriptionGetMediaSubType(f.formatDescription)
        let chars: [UInt8] = [UInt8((t >> 24) & 0xff), UInt8((t >> 16) & 0xff), UInt8((t >> 8) & 0xff), UInt8(t & 0xff)]
        return String(bytes: chars, encoding: .ascii) ?? ""
    }
    // MJPEG 格式要 CPU 解码再编码，长录制白耗电/发热；同尺寸优先 YUV/BGRA 原始格式。
    // 帧率范围必须真包含 30（min<=30<=max）：只看 max>=29 会选到实际只能跑 25fps 的格式
    // （真机实测录出 25fps/811帧），范围不含 30 的排后面。
    func fps30(_ f: AVCaptureDevice.Format) -> Bool {
        f.videoSupportedFrameRateRanges.contains { $0.minFrameRate <= 30.5 && $0.maxFrameRate >= 29 }
    }
    func pickFormat(_ list: [AVCaptureDevice.Format]) -> AVCaptureDevice.Format? {
        list.sorted { a, b in
            let am = ["MJPG", "jpeg", "JPEG"].contains(subtype(a)), bm = ["MJPG", "jpeg", "JPEG"].contains(subtype(b))
            if am != bm { return bm }
            if fps30(a) != fps30(b) { return fps30(a) }
            return maxFps(a) > maxFps(b)
        }.first
    }
    let fmtNative = pickFormat(camera.formats.filter { dims($0).0 <= 2560 && dims($0).1 <= 1440 && dims($0).0 >= 1920 && maxFps($0) >= 24 }
        .sorted { dims($0).0 * dims($0).1 > dims($1).0 * dims($1).1 }
        .prefix(8).map { $0 })
    // 上面取像素最大的几个再挑非 MJPEG/含30fps；但不能为了非 MJPEG 降到 1080：
    // 若挑出的不是最大尺寸且最大尺寸含 30fps，宁可 MJPEG 也保原生分辨率。
    let maxDims = camera.formats.filter { dims($0).0 <= 2560 && dims($0).1 <= 1440 && maxFps($0) >= 24 }
        .map { dims($0).0 * dims($0).1 }.max() ?? 0
    let fmtMax = pickFormat(camera.formats.filter { dims($0).0 * dims($0).1 == maxDims && maxFps($0) >= 24 })
    let fmt1080 = pickFormat(camera.formats.filter { dims($0) == (1920, 1080) && maxFps($0) >= 24 })
    let fmtFallback = camera.formats.filter { dims($0).0 <= 1920 && dims($0).1 <= 1080 && maxFps($0) >= 24 }
        .max { dims($0).0 * dims($0).1 < dims($1).0 * dims($1).1 }
    // 优先 16:9：iPhone 最大面积格式是 1920x1440(4:3/60fps)，录出来预览框里
    // 两边黑边、显示不全（真机 22:24 实测 actual 1920x1440）；16:9 里取最大，
    // USB 2K 仍是 2560x1440，iPhone 退到 1920x1080。
    func is169(_ f: AVCaptureDevice.Format) -> Bool { let d = dims(f); return d.1 > 0 && abs(Double(d.0) / Double(d.1) - 16.0 / 9.0) < 0.05 }
    let fmt169 = pickFormat(camera.formats.filter { is169($0) && dims($0).0 <= 2560 && dims($0).1 <= 1440 && dims($0).0 >= 1920 && maxFps($0) >= 24 }
        .sorted { dims($0).0 * dims($0).1 > dims($1).0 * dims($1).1 }.prefix(8).map { $0 })
    let chosenFormat = fmt169 ?? ((fmtMax != nil && fps30(fmtMax!)) ? fmtMax : (fmtNative ?? fmt1080 ?? fmtFallback))
    var recW = 1920, recH = 1080
    var configLocked = false
    // 选定格式的设置抽成闭包：加进 session 后预设可能把 activeFormat 改掉，
    // commit 后要再应用一次。macOS 没有 inputPriority 预设，session 在
    // startRunning 时会按预设（.high）把 activeFormat 改回 1920x1080——
    // 真机 22:09 实测：选了 2560x1440 格式、writer 也配 2560，实际帧却是
    // 1920x1080，第二帧 writer 就 -11800 failed、文件 0 字节，连录 7 次全失败。
    // Apple 文档：macOS 要在 startRunning 前 lockForConfiguration 并持有锁，
    // session 才不会自动改格式。所以最后一次应用时 holdLock 不解锁，
    // 录制结束 finishRecording 里再 unlock。
    func applyChosenFormat(holdLock: Bool = false) throws {
        guard let f = chosenFormat else { return }
            if !configLocked { try camera.lockForConfiguration(); configLocked = true }
            camera.activeFormat = f
            // 不能硬设 1/30：2K USB 摄像头支持范围是精确的 1000000/30000030，
            // 1/30 不在范围内，AVFoundation 抛 NSInvalidArgumentException 崩溃（code=null/SIGABRT）。
            // 用设备自己报告的帧率范围端点钳制目标时长。
            if let range = f.videoSupportedFrameRateRanges.min(by: { abs($0.maxFrameRate - 30) < abs($1.maxFrameRate - 30) }),
               range.maxFrameRate >= 24 {
                let target = CMTime(value: 1, timescale: 30)
                var dur = target
                if CMTimeCompare(target, range.minFrameDuration) < 0 { dur = range.minFrameDuration }
                if CMTimeCompare(target, range.maxFrameDuration) > 0 { dur = range.maxFrameDuration }
                camera.activeVideoMinFrameDuration = dur
                camera.activeVideoMaxFrameDuration = dur
            }
            if !holdLock { camera.unlockForConfiguration(); configLocked = false }
            let d = dims(f)
            recW = d.0 & ~1; recH = d.1 & ~1 // H.264 要求偶数尺寸，奇数直接让 writer 失败
    }
    do { try applyChosenFormat() } catch {
        emitErr("ERROR", ["error": "摄像头格式设置失败：\(error.localizedDescription)"])
        exit(3)
    }

    let outURL = URL(fileURLWithPath: outPath)
    try? FileManager.default.removeItem(at: outURL)
    // writer 不再预先按选定格式尺寸创建：预设可能把实际帧改小（2560 选定、
    // 实际 1920），writer 尺寸与帧尺寸不一致时 append 第二帧就 -11800 failed。
    // 改为首帧到达时按实际帧尺寸创建 writer，尺寸永远对得上；
    // 持有配置锁后实际应为 2560x1440，万一仍被改小也退回 1920 正常录，不失败。
    final class RecordSink: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate, AVCaptureAudioDataOutputSampleBufferDelegate {
        let outURL: URL
        var writer: AVAssetWriter? = nil
        var videoInput: AVAssetWriterInput? = nil
        var audioInput: AVAssetWriterInput? = nil
        var recW = 0, recH = 0 // writer 实际尺寸（首帧定）
        let ctx = CIContext()
        var started = false, startPts = CMTime.zero, lastPts = CMTime.zero
        var frames = 0, audioBuffers = 0, droppedVideo = 0, droppedAudio = 0
        var lastPreview = Date.distantPast
        var failed = ""
        var actualW = 0, actualH = 0
        var audioStartOffsetMs = -1.0
        // 真机实测（2K USB Camera + Wireless Mic Rx）：首帧视频 pts 接近 0，
        // 后续视频/音频 pts 却是主机时钟（开机以来秒数），直接 startSession(atSourceTime: 首帧pts)
        // 后第二帧就跳了 20964 秒，writer 立即 failed、文件 0 字节。
        // 因此音视频各自重定时间轴到从 0 开始，pts 跳变（>2 秒或倒退）时吸收跳变只前进一帧时长。
        var videoRawBase: CMTime? = nil, audioRawBase: CMTime? = nil
        var lastVideoRaw = CMTime.zero, lastAudioRaw = CMTime.zero
        var lastVideoOut = CMTime.zero, lastAudioOut = CMTime.zero
        var firstVideoRawPts = -1.0, firstAudioRawPts = -1.0, ptsJumps = 0
        func retimed(_ sampleBuffer: CMSampleBuffer, isVideo: Bool) -> CMSampleBuffer? {
            let raw = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
            let dur = CMSampleBufferGetDuration(sampleBuffer)
            let stepSec = dur.isValid && CMTimeGetSeconds(dur) > 0 ? CMTimeGetSeconds(dur) : (isVideo ? 1.0 / 30.0 : 1024.0 / 48000.0)
            let step = CMTime(seconds: stepSec, preferredTimescale: 60000)
            var base = isVideo ? videoRawBase : audioRawBase
            let hadBase = base != nil
            var lastRaw = isVideo ? lastVideoRaw : lastAudioRaw
            var lastOut = isVideo ? lastVideoOut : lastAudioOut
            if base == nil {
                base = raw
                if isVideo { firstVideoRawPts = CMTimeGetSeconds(raw) } else { firstAudioRawPts = CMTimeGetSeconds(raw) }
            } else {
                let delta = CMTimeGetSeconds(CMTimeSubtract(raw, lastRaw))
                if !delta.isFinite || delta > 2.0 || delta < 0 {
                    // 时钟纪元切换/跳变：把基线平移掉跳变，输出只前进一帧
                    base = CMTimeSubtract(raw, CMTimeAdd(lastOut, step))
                    ptsJumps += 1
                }
            }
            var out = CMTimeSubtract(raw, base!)
            if hadBase && CMTimeCompare(out, lastOut) <= 0 {
                out = CMTimeAdd(lastOut, step)
                base = CMTimeSubtract(raw, out)
            }
            if isVideo { videoRawBase = base; lastVideoRaw = raw; lastVideoOut = out }
            else { audioRawBase = base; lastAudioRaw = raw; lastAudioOut = out }
            lastRaw = raw; lastOut = out
            let shift = CMTimeSubtract(out, raw)
            var count: CMItemCount = 0
            CMSampleBufferGetSampleTimingInfoArray(sampleBuffer, entryCount: 0, arrayToFill: nil, entriesNeededOut: &count)
            var infos = [CMSampleTimingInfo](repeating: CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: .invalid, decodeTimeStamp: .invalid), count: max(1, count))
            CMSampleBufferGetSampleTimingInfoArray(sampleBuffer, entryCount: infos.count, arrayToFill: &infos, entriesNeededOut: &count)
            for i in infos.indices {
                if infos[i].presentationTimeStamp.isValid { infos[i].presentationTimeStamp = CMTimeAdd(infos[i].presentationTimeStamp, shift) }
                if infos[i].decodeTimeStamp.isValid { infos[i].decodeTimeStamp = CMTimeAdd(infos[i].decodeTimeStamp, shift) }
            }
            var copy: CMSampleBuffer? = nil
            let st = CMSampleBufferCreateCopyWithNewTiming(allocator: nil, sampleBuffer: sampleBuffer,
                sampleTimingEntryCount: infos.count, sampleTimingArray: &infos, sampleBufferOut: &copy)
            return st == noErr ? copy : nil
        }
        func writerErrorText() -> String {
            guard let e = writer?.error as NSError? else { return "AVAssetWriter 失败（无 error）" }
            return "\(e.localizedDescription) [\(e.domain) \(e.code)]"
        }
        // 首帧按实际尺寸建 writer 并 startWriting；失败写 failed 并返回 false
        func makeWriter(actualW aw: Int, actualH ah: Int) -> Bool {
            recW = aw & ~1; recH = ah & ~1 // H.264 偶数尺寸
            do {
                let w = try AVAssetWriter(url: outURL, fileType: .mp4)
                w.movieFragmentInterval = CMTime(seconds: 10, preferredTimescale: 600) // 边录边落盘，崩溃最多丢最后一片
                let v = AVAssetWriterInput(mediaType: .video, outputSettings: [
                    AVVideoCodecKey: AVVideoCodecType.h264,
                    AVVideoWidthKey: recW, AVVideoHeightKey: recH,
                    AVVideoCompressionPropertiesKey: [
                        AVVideoAverageBitRateKey: recW >= 2560 ? 20_000_000 : 12_000_000,
                        AVVideoMaxKeyFrameIntervalKey: 30,
                        AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
                    ],
                ])
                v.expectsMediaDataInRealTime = true
                let a = AVAssetWriterInput(mediaType: .audio, outputSettings: [
                    AVFormatIDKey: kAudioFormatMPEG4AAC,
                    AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 160000,
                ])
                a.expectsMediaDataInRealTime = true
                guard w.canAdd(v), w.canAdd(a) else {
                    failed = "AVAssetWriter 不接受 H.264/AAC 输入"
                    return false
                }
                w.add(v); w.add(a)
                writer = w; videoInput = v; audioInput = a
                return true
            } catch {
                failed = "创建 MP4 失败：\(error.localizedDescription)"
                return false
            }
        }
        var onFirstFrame: ((Int, Int) -> Void)? = nil
        // writer 一失败就立刻收尾退出，绝不挂着假录制：真机实测 writer 当秒 failed 后
        // helper 还跑了 12.5 秒，界面冻住显示录制中，用户停录才知道只录了 5 帧。
        var onWriterFailed: (() -> Void)? = nil
        // 预览 JPEG 编码绝不能占录制队列：1080p 编码十几毫秒会堵住 writer append，
        // 背压丢帧、长录制越录越卡。独立队列 + 忙就丢预览帧（预览可丢，录制帧不可丢）。
        let previewQueue = DispatchQueue(label: "record-preview")
        var previewBusy = false
        let stdoutLock = NSLock()
        init(outURL: URL) { self.outURL = outURL }
        // 预览帧回送与 writer 状态彻底解耦：旧版 writer failed 时 captureOutput 提前 return，
        // 预览帧再也不发，点录制画面立刻卡住不动（真机 21:56 实测冻结 12.5 秒）。
        func sendPreview(_ sampleBuffer: CMSampleBuffer) {
            if Date().timeIntervalSince(lastPreview) >= 0.066, !previewBusy,
               let pb = CMSampleBufferGetImageBuffer(sampleBuffer) {
                lastPreview = Date(); previewBusy = true
                let w = CVPixelBufferGetWidth(pb), h = CVPixelBufferGetHeight(pb)
                var ci = CIImage(cvPixelBuffer: pb)
                if w > 1280 { ci = ci.transformed(by: CGAffineTransform(scaleX: 1280.0 / Double(w), y: 1280.0 / Double(w))) } // 960 宽预览在窗口里拉伸明显糊，升 1280
                previewQueue.async { [self] in
                    defer { previewBusy = false }
                    guard let jpeg = ctx.jpegRepresentation(of: ci, colorSpace: CGColorSpaceCreateDeviceRGB(),
                        options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.85]) else { return }
                    let head = "FRAME \(jpeg.count) \(w) \(h)\n".data(using: .utf8)!
                    stdoutLock.lock()
                    FileHandle.standardOutput.write(head)
                    FileHandle.standardOutput.write(jpeg)
                    stdoutLock.unlock()
                }
            }
        }
        func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
            let isVideo = output is AVCaptureVideoDataOutput
            if isVideo { sendPreview(sampleBuffer) } // 画面先行，录制成败都不许冻住预览
            if writer?.status == .failed {
                if failed.isEmpty {
                    failed = writerErrorText()
                    emitErr("ERROR", ["error": "录制写入失败：\(failed)"])
                    onWriterFailed?() // 立刻收尾退出，界面马上恢复预览并显示错误
                }
                return
            }
            if isVideo {
                if !started {
                    if let pb0 = CMSampleBufferGetImageBuffer(sampleBuffer) {
                        actualW = CVPixelBufferGetWidth(pb0); actualH = CVPixelBufferGetHeight(pb0)
                    }
                    // 按实际帧尺寸建 writer（选定 2560 但预设改小到 1920 时也不失败）
                    guard actualW > 0, makeWriter(actualW: actualW, actualH: actualH), let w = writer else {
                        if failed.isEmpty { failed = "首帧无图像，无法创建录制文件" }
                        emitErr("ERROR", ["error": "录制启动失败：\(failed)"])
                        onWriterFailed?()
                        return
                    }
                    guard w.startWriting() else {
                        failed = writerErrorText()
                        emitErr("ERROR", ["error": "录制启动失败：\(failed)"])
                        onWriterFailed?()
                        return
                    }
                    w.startSession(atSourceTime: .zero) // 重定时间轴后从 0 开始，见 retimed
                    started = true; startPts = .zero
                }
                guard let timed = retimed(sampleBuffer, isVideo: true) else { droppedVideo += 1; return }
                lastPts = lastVideoOut
                if videoInput?.isReadyForMoreMediaData == true {
                    if videoInput?.append(timed) == true {
                        frames += 1
                        // 首帧真写进 writer 才算录制开始；此前报 RECORDING 是假成功
                        if frames == 1 { onFirstFrame?(actualW, actualH) }
                    } else { droppedVideo += 1 }
                } else { droppedVideo += 1 }
            } else {
                if !started { return } // 等第一帧视频定会话起点
                guard let timed = retimed(sampleBuffer, isVideo: false) else { droppedAudio += 1; return }
                if audioStartOffsetMs < 0 { audioStartOffsetMs = CMTimeGetSeconds(lastAudioOut) * 1000 }
                if audioInput?.isReadyForMoreMediaData == true {
                    if audioInput?.append(timed) == true { audioBuffers += 1 } else { droppedAudio += 1 }
                } else { droppedAudio += 1 }
            }
        }
    }

    let session = AVCaptureSession()
    session.beginConfiguration()
    // inputPriority 预设在 macOS 不可用（iOS 专属，swiftc 直接 error）；用 macOS 可用预设，
    // 1080p 优先 hd1920x1080 与所选 activeFormat 对齐，避免会话把格式改小/改大与 writer 尺寸不一致。
    if recW == 1920 && recH == 1080 && session.canSetSessionPreset(.hd1920x1080) {
        session.sessionPreset = .hd1920x1080
    } else if session.canSetSessionPreset(.high) {
        session.sessionPreset = .high
    } else if session.canSetSessionPreset(.medium) {
        session.sessionPreset = .medium
    }
    do {
        let camInput = try AVCaptureDeviceInput(device: camera)
        guard session.canAddInput(camInput) else { throw NSError(domain: "helper", code: 11, userInfo: [NSLocalizedDescriptionKey: "摄像头 canAddInput=false（可能被别的 App 占用）"]) }
        session.addInput(camInput)
        if let mic = mic {
            let micInput = try AVCaptureDeviceInput(device: mic)
            guard session.canAddInput(micInput) else { throw NSError(domain: "helper", code: 12, userInfo: [NSLocalizedDescriptionKey: "麦克风 canAddInput=false"]) }
            session.addInput(micInput)
        }
    } catch {
        emitErr("ERROR", ["error": "打开录制设备失败：\(error.localizedDescription)"])
        exit(3)
    }
    let sink = RecordSink(outURL: outURL)
    let queue = DispatchQueue(label: "record")
    let vOut = AVCaptureVideoDataOutput()
    vOut.alwaysDiscardsLateVideoFrames = true
    vOut.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
    vOut.setSampleBufferDelegate(sink, queue: queue)
    let aOut = AVCaptureAudioDataOutput()
    aOut.setSampleBufferDelegate(sink, queue: queue)
    guard session.canAddOutput(vOut), session.canAddOutput(aOut) else {
        emitErr("ERROR", ["error": "录制输出 canAddOutput=false"])
        exit(3)
    }
    session.addOutput(vOut); session.addOutput(aOut)
    session.commitConfiguration()
    try? applyChosenFormat(holdLock: true) // 预设可能改掉 activeFormat（2K 会被 .high 改小），再钉一次并持有配置锁过 startRunning
    let startedAt = Date()
    sink.onFirstFrame = { aw, ah in
        emitErr("RECORDING", [
            "camera": camera.localizedName, "mic": mic?.localizedName ?? "",
            "width": aw, "height": ah, "actualWidth": aw, "actualHeight": ah, "chosenWidth": recW, "chosenHeight": recH, "file": outPath,
            "codec": "h264+aac", "bitrate": aw >= 2560 ? 20_000_000 : 12_000_000,
            "formatSubtype": chosenFormat.map { subtype($0) } ?? "", "formatMaxFps": chosenFormat.map { maxFps($0) } ?? 0,
        ])
    }
    // session.startRunning() 挪到收尾回调全部接好之后（见下），否则 writer 在接线前
    // 失败时 onWriterFailed 还是 nil，又会挂着假录制冻住画面。
    // 收尾只执行一次：STOP、设备断开、会话中断/运行时错误都走这里，
    // 保证已录部分 finishWriting 落盘成可播 MP4，而不是挂着假录制/被杀丢尾。
    let finishLock = NSLock(); var finishing = false
    func finishRecording() {
        finishLock.lock()
        if finishing { finishLock.unlock(); return }
        finishing = true; finishLock.unlock()
        session.stopRunning()
        if configLocked { camera.unlockForConfiguration(); configLocked = false }
        queue.sync {} // 等队列里最后一批帧写完
        if sink.started {
            sink.videoInput?.markAsFinished(); sink.audioInput?.markAsFinished()
            let sem = DispatchSemaphore(value: 0)
            sink.writer?.finishWriting { sem.signal() }
            if sem.wait(timeout: .now() + 15) == .timedOut, sink.failed.isEmpty {
                sink.failed = "finishWriting 超时（15 秒），文件可能不完整"
            }
        }
        let seconds = sink.started ? CMTimeGetSeconds(CMTimeSubtract(sink.lastPts, sink.startPts)) : 0
        let bytes = ((try? FileManager.default.attributesOfItem(atPath: outPath))?[.size] as? NSNumber)?.intValue ?? 0
        emitErr("DONE", [
            "file": outPath, "bytes": bytes,
            "seconds": seconds.isFinite ? seconds : 0,
            "wallSeconds": Date().timeIntervalSince(startedAt),
            "frames": sink.frames, "audioBuffers": sink.audioBuffers,
            "droppedVideo": sink.droppedVideo, "droppedAudio": sink.droppedAudio,
            "camera": camera.localizedName, "mic": mic?.localizedName ?? "",
            "width": sink.recW, "height": sink.recH, "chosenWidth": recW, "chosenHeight": recH, "actualWidth": sink.actualW, "actualHeight": sink.actualH,
            "audioStartOffsetMs": sink.audioStartOffsetMs,
            "firstVideoRawPts": sink.firstVideoRawPts, "firstAudioRawPts": sink.firstAudioRawPts,
            "ptsJumps": sink.ptsJumps,
            "writerStatus": sink.writer?.status.rawValue ?? 0,
            "error": sink.failed,
        ])
        exit(sink.failed.isEmpty && sink.frames > 0 ? 0 : 4)
    }
    // 录制中设备断开/会话中断/运行时错误：明说并收尾保文件（旧版无观察者，
    // 画面停了界面还显示录制中，停录才发现只录了一截且无原因）
    let ncRec = NotificationCenter.default
    var recObservers: [NSObjectProtocol] = []
    func failAndFinish(_ msg: String) {
        if sink.failed.isEmpty { sink.failed = msg }
        emitErr("ERROR", ["error": msg])
        DispatchQueue.global().async { finishRecording() }
    }
    // writer 失败：sink 已 emit ERROR 并写好 failed，这里只负责立刻收尾退出
    // （finishRecording 里 queue.sync，不能在录制队列上直接调，会死锁）
    sink.onWriterFailed = { DispatchQueue.global().async { finishRecording() } }
    session.startRunning()
    recObservers.append(ncRec.addObserver(forName: AVCaptureSession.wasInterruptedNotification, object: session, queue: .main) { _ in
        failAndFinish("录制会话被中断（摄像头可能被占用/断开），已保存已录部分")
    })
    recObservers.append(ncRec.addObserver(forName: AVCaptureSession.runtimeErrorNotification, object: session, queue: .main) { n in
        let err = n.userInfo?[AVCaptureSessionErrorKey] as? NSError
        failAndFinish("录制会话运行时错误：\(err?.localizedDescription ?? "?")，已保存已录部分")
    })
    recObservers.append(ncRec.addObserver(forName: AVCaptureDevice.wasDisconnectedNotification, object: camera, queue: .main) { _ in
        failAndFinish("摄像头录制中断开，已保存已录部分")
    })
    if let mic = mic {
        recObservers.append(ncRec.addObserver(forName: AVCaptureDevice.wasDisconnectedNotification, object: mic, queue: .main) { _ in
            failAndFinish("麦克风录制中断开（大疆接收器），已保存已录部分")
        })
    }
    // stdin STOP/EOF 停录；读不到就一直录（主进程杀进程兜底，fragment 已落盘）
    DispatchQueue.global().async {
        while let line = readLine(strippingNewline: true) {
            if line.trimmingCharacters(in: .whitespaces).uppercased() == "STOP" { break }
        }
        finishRecording()
    }
    _ = recObservers
    RunLoop.main.run()
    _ = discovery
    exit(0)
}

let found = mode == "stream" && args.count > 2
    ? waitDevices(waitSec: 6).devices.first(where: { $0.uniqueID == args[2] }) : nil
guard mode == "stream", args.count > 2,
      let device = found ?? AVCaptureDevice(uniqueID: args[2]) else {
    FileHandle.standardError.write("usage: continuity-helper list [waitSec] | stream <uniqueID> | record <camera> <mic|-> <out.mp4>\n".data(using: .utf8)!)
    exit(2)
}

final class FrameSink: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    let ctx = CIContext()
    var last = Date.distantPast
    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        // 限到约 15fps JPEG，够预览/截图，IPC 不堵
        if Date().timeIntervalSince(last) < 0.066 { return }
        last = Date()
        guard let pb = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        var ci = CIImage(cvPixelBuffer: pb)
        let w = CVPixelBufferGetWidth(pb), h = CVPixelBufferGetHeight(pb)
        if w > 1280 { ci = ci.transformed(by: CGAffineTransform(scaleX: 1280.0 / Double(w), y: 1280.0 / Double(w))) } // 全幅 JPEG+base64 IPC 太重，预览降 1280 防卡
        guard let jpeg = ctx.jpegRepresentation(of: ci, colorSpace: CGColorSpaceCreateDeviceRGB(),
            options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.85]) else { return }
        let head = "FRAME \(jpeg.count) \(w) \(h)\n".data(using: .utf8)!
        FileHandle.standardOutput.write(head)
        FileHandle.standardOutput.write(jpeg)
    }
}

// 流模式同样保留发现会话存活：会话被释放会让连续互通设备被系统回收，
// 表现为 iPhone 提示出现、视频流约一秒就中断。
let streamDiscovery = makeSessions()
let session = AVCaptureSession()
session.sessionPreset = session.canSetSessionPreset(.hd1920x1080) ? .hd1920x1080 : (session.canSetSessionPreset(.high) ? .high : .medium) // 录后 activeFormat 可能留在 1920x1440，预览必须回到 16:9
var restartCount = 0
let ncStream = NotificationCenter.default
_ = ncStream.addObserver(forName: AVCaptureSession.wasInterruptedNotification, object: session, queue: .main) { _ in
    // AVCaptureSessionInterruptionReasonKey 在 macOS 不可用（仅 iOS/macCatalyst），只记事件
    FileHandle.standardError.write("INTERRUPTED\n".data(using: .utf8)!)
}
_ = ncStream.addObserver(forName: AVCaptureSession.interruptionEndedNotification, object: session, queue: .main) { _ in
    FileHandle.standardError.write("INTERRUPTION_ENDED restarting\n".data(using: .utf8)!)
    if !session.isRunning { session.startRunning() }
}
_ = ncStream.addObserver(forName: AVCaptureSession.runtimeErrorNotification, object: session, queue: .main) { n in
    let err = n.userInfo?[AVCaptureSessionErrorKey] as? NSError
    FileHandle.standardError.write("RUNTIME_ERROR \(err?.localizedDescription ?? "?")\n".data(using: .utf8)!)
    restartCount += 1
    if restartCount <= 5 && !session.isRunning {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { session.startRunning() }
    }
}
_ = ncStream.addObserver(forName: AVCaptureDevice.wasDisconnectedNotification, object: device, queue: .main) { _ in
    FileHandle.standardError.write("DEVICE_DISCONNECTED \(device.localizedName)\n".data(using: .utf8)!)
}
do {
    let input = try AVCaptureDeviceInput(device: device)
    guard session.canAddInput(input) else { throw NSError(domain: "helper", code: 1, userInfo: [NSLocalizedDescriptionKey: "canAddInput=false"]) }
    session.addInput(input)
    let out = AVCaptureVideoDataOutput()
    out.alwaysDiscardsLateVideoFrames = true
    out.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
    let sink = FrameSink()
    out.setSampleBufferDelegate(sink, queue: DispatchQueue(label: "frames"))
    guard session.canAddOutput(out) else { throw NSError(domain: "helper", code: 2, userInfo: [NSLocalizedDescriptionKey: "canAddOutput=false"]) }
    session.addOutput(out)
    if let info = try? JSONSerialization.data(withJSONObject: deviceDict(device)),
           let infoStr = String(data: info, encoding: .utf8) {
            FileHandle.standardError.write("DEVICE_INFO \(infoStr)\n".data(using: .utf8)!)
        }
        FileHandle.standardError.write("STREAMING \(device.localizedName)\n".data(using: .utf8)!)
    session.startRunning()
    RunLoop.main.run()
    _ = streamDiscovery
} catch {
    FileHandle.standardError.write("ERROR \(error.localizedDescription)\n".data(using: .utf8)!)
    exit(3)
}
