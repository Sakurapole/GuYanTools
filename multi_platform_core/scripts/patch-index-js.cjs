const fs = require('node:fs');
const path = require('node:path');

const packageRoot = path.resolve(__dirname, '..');
const target = path.join(packageRoot, 'index.js');

if (!fs.existsSync(target)) {
  throw new Error(`Missing generated native index: ${target}`);
}

let source = fs.readFileSync(target, 'utf8');
source = source.replace(/const \{ ([^}]+) \} = nativeBinding/, (_match, names) => {
  const required = [
    'recognizeScreenshotUiBlocks',
    'windowsInputStart',
    'windowsInputStop',
    'windowsInputGetCursor',
    'windowsInputSetCursor',
    'windowsInputSetBlocked',
    'captureScreenshotFrameNative',
    'writeScreenshotFrameNative',
    'clearScreenshotFrameNative',
    'captureScreenshotRegionNative',
    'captureScreenshotRegionNativeToFile',
    'listVisibleWindowsNative',
  ];
  const current = names.split(',').map((item) => item.trim()).filter(Boolean);
  for (const name of required) {
    if (!current.includes(name)) current.push(name);
  }
  return `const { ${current.join(', ')} } = nativeBinding`;
});

const exportStatements = [
  'module.exports.recognizeScreenshotUiBlocks = recognizeScreenshotUiBlocks',
  'module.exports.windowsInputStart = windowsInputStart',
  'module.exports.windowsInputStop = windowsInputStop',
  'module.exports.windowsInputGetCursor = windowsInputGetCursor',
  'module.exports.windowsInputSetCursor = windowsInputSetCursor',
  'module.exports.windowsInputSetBlocked = windowsInputSetBlocked',
  'module.exports.captureScreenshotFrameNative = captureScreenshotFrameNative',
  'module.exports.writeScreenshotFrameNative = writeScreenshotFrameNative',
  'module.exports.clearScreenshotFrameNative = clearScreenshotFrameNative',
  'module.exports.captureScreenshotRegionNative = captureScreenshotRegionNative',
  'module.exports.captureScreenshotRegionNativeToFile = captureScreenshotRegionNativeToFile',
  'module.exports.listVisibleWindowsNative = listVisibleWindowsNative',
];
for (const statement of exportStatements) {
  if (!source.includes(statement)) source += `\n${statement}`;
}
source = source.trimEnd() + '\n';
fs.writeFileSync(target, source);
