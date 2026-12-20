#!/bin/bash
# 打包前在 Mac 上编译原生连续互通 helper；无 swiftc 时明确报错，不假装打包成功
set -e
cd "$(dirname "$0")/.."
if ! command -v swiftc >/dev/null 2>&1; then
  echo "缺少 swiftc：先装 Xcode 命令行工具 xcode-select --install" >&2
  exit 1
fi
mkdir -p native
# 裸二进制没有 Info.plist，NSCameraUseContinuityCameraDeviceType opt-in 对 helper 不可见；
# 链接时把 native/Info.plist 嵌入 __TEXT,__info_plist 段，Bundle.main 才能读到
swiftc -O -o native/continuity-helper native/continuity-helper.swift \
  -framework AVFoundation -framework CoreImage -framework CoreMedia \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker native/Info.plist
chmod +x native/continuity-helper
# ad-hoc 签名带摄像头 entitlement（hardened runtime 下 TCC 需要）
codesign --force --sign - --options runtime \
  --entitlements build/entitlements.mac.plist native/continuity-helper 2>/dev/null \
  || codesign --force --sign - native/continuity-helper
echo "[native] continuity-helper 已编译（Info.plist 已嵌入）"
./native/continuity-helper list 2 || true
