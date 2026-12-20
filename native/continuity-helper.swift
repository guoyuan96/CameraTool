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

func snapshotJSON(sessions: [AVCaptureDevice.DiscoverySession], waitedMs: Int, connectedEvents: Int) -> String {
    var seen = Set<String>(); var devs: [AVCaptureDevice] = []
    for s in sessions { for d in s.devices where seen.insert(d.uniqueID).inserted { devs.append(d) } }
    let devDicts: [[String: Any]] = devs.map { d in
        let maxFmt = d.formats.map { CMVideoFormatDescriptionGetDimensions($0.formatDescription) }
            .max { Int($0.width) * Int($0.height) < Int($1.width) * Int($1.height) }
        return [
            "uniqueID": d.uniqueID, "label": d.localizedName, "modelID": d.modelID,
            "manufacturer": d.manufacturer, "isContinuity": isContinuity(d),
            "isConnected": d.isConnected,
            "maxWidth": maxFmt.map { Int($0.width) } ?? 0,
            "maxHeight": maxFmt.map { Int($0.height) } ?? 0,
        ]
    }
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
    let devDicts: [[String: Any]] = devs.map { d in
        let maxFmt = d.formats.map { CMVideoFormatDescriptionGetDimensions($0.formatDescription) }
            .max { Int($0.width) * Int($0.height) < Int($1.width) * Int($1.height) }
        return [
            "uniqueID": d.uniqueID, "label": d.localizedName, "modelID": d.modelID,
            "manufacturer": d.manufacturer, "isContinuity": isContinuity(d),
            "isConnected": d.isConnected,
            "maxWidth": maxFmt.map { Int($0.width) } ?? 0,
            "maxHeight": maxFmt.map { Int($0.height) } ?? 0,
        ]
    }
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

let found = mode == "stream" && args.count > 2
    ? waitDevices(waitSec: 6).devices.first(where: { $0.uniqueID == args[2] }) : nil
guard mode == "stream", args.count > 2,
      let device = found ?? AVCaptureDevice(uniqueID: args[2]) else {
    FileHandle.standardError.write("usage: continuity-helper list [waitSec] | stream <uniqueID>\n".data(using: .utf8)!)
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
        let ci = CIImage(cvPixelBuffer: pb)
        let w = CVPixelBufferGetWidth(pb), h = CVPixelBufferGetHeight(pb)
        guard let jpeg = ctx.jpegRepresentation(of: ci, colorSpace: CGColorSpaceCreateDeviceRGB(),
            options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.72]) else { return }
        let head = "FRAME \(jpeg.count) \(w) \(h)\n".data(using: .utf8)!
        FileHandle.standardOutput.write(head)
        FileHandle.standardOutput.write(jpeg)
    }
}

// 流模式同样保留发现会话存活：会话被释放会让连续互通设备被系统回收，
// 表现为 iPhone 提示出现、视频流约一秒就中断。
let streamDiscovery = makeSessions()
let session = AVCaptureSession()
session.sessionPreset = session.canSetSessionPreset(.high) ? .high : .medium
var restartCount = 0
let ncStream = NotificationCenter.default
_ = ncStream.addObserver(forName: AVCaptureSession.wasInterruptedNotification, object: session, queue: .main) { n in
    let reason = (n.userInfo?[AVCaptureSessionInterruptionReasonKey] as? NSNumber)?.intValue ?? -1
    FileHandle.standardError.write("INTERRUPTED reason=\(reason)\n".data(using: .utf8)!)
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
    FileHandle.standardError.write("STREAMING \(device.localizedName)\n".data(using: .utf8)!)
    session.startRunning()
    RunLoop.main.run()
    _ = streamDiscovery
} catch {
    FileHandle.standardError.write("ERROR \(error.localizedDescription)\n".data(using: .utf8)!)
    exit(3)
}
