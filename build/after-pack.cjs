const fs = require('fs');
const path = require('path');

const KEY = 'NSCameraUseContinuityCameraDeviceType';
// 录制声音要麦克风授权：用途说明缺失时 macOS 不弹授权框、直接拒，录出来没声音。
const MIC_KEY = 'NSMicrophoneUsageDescription';
const MIC_TEXT = '摄像头检测录制视频时需要访问麦克风，把声音录进视频。';

function collectInfoPlists(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectInfoPlists(full, out);
    } else if (entry.isFile() && entry.name === 'Info.plist') {
      out.push(full);
    }
  }
  return out;
}

function patchPlist(file) {
  const before = fs.readFileSync(file, 'utf8');
  if (!before.includes('<plist') || !before.includes('</dict>')) {
    throw new Error(`不是可识别的 XML Info.plist: ${file}`);
  }

  let after;
  const existing = new RegExp(`(<key>${KEY}</key>\\s*)<(?:true|false)\\s*/>`);
  if (existing.test(before)) {
    after = before.replace(existing, `$1<true/>`);
  } else {
    const closing = before.lastIndexOf('</dict>');
    after = `${before.slice(0, closing)}\t<key>${KEY}</key>\n\t<true/>\n${before.slice(closing)}`;
  }

  if (!after.includes(`<key>${MIC_KEY}</key>`)) {
    const closing = after.lastIndexOf('</dict>');
    after = `${after.slice(0, closing)}\t<key>${MIC_KEY}</key>\n\t<string>${MIC_TEXT}</string>\n${after.slice(closing)}`;
  }

  if (after !== before) fs.writeFileSync(file, after);

  const verify = fs.readFileSync(file, 'utf8');
  if (!new RegExp(`<key>${KEY}</key>\\s*<true\\s*/>`).test(verify)) {
    throw new Error(`写入后校验失败: ${file}`);
  }
  return after !== before;
}

// electron-builder 的 mac.extendInfo 只写主 App 的 Info.plist，不写 Helper。
// Chromium 采集视频走 Helper 进程，连续互通相机键必须主 App + 每个 Helper 都有，
// 否则系统可能不把 iPhone 暴露给采集进程，或枚举到了却没有画面帧。
module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;

  const appBundles = fs
    .readdirSync(context.appOutDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.endsWith('.app'))
    .map((entry) => path.join(context.appOutDir, entry.name));

  if (appBundles.length === 0) {
    throw new Error(`afterPack 没找到 .app: ${context.appOutDir}`);
  }

  let total = 0;
  let changed = 0;
  for (const bundle of appBundles) {
    for (const plist of collectInfoPlists(bundle)) {
      total += 1;
      if (patchPlist(plist)) changed += 1;
    }
  }

  if (total === 0) throw new Error('afterPack 没找到任何 Info.plist');
  console.log(`[after-pack] ${KEY}=true + ${MIC_KEY} 已写入 ${total} 个 Info.plist（本次改动 ${changed} 个，主 App + Helper）`);
};
