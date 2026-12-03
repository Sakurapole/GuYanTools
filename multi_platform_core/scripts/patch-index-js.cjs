const fs = require('node:fs');
const path = require('node:path');

const packageRoot = path.resolve(__dirname, '..');
const target = path.join(packageRoot, 'index.js');

if (!fs.existsSync(target)) {
  throw new Error(`Missing generated native index: ${target}`);
}

let source = fs.readFileSync(target, 'utf8');

source = source.replace(
  /const \{ ([^}]+) \} = nativeBinding/,
  (_match, names) =>
    'const { ' +
    (names.includes('captureScreenshotRegionNative')
      ? names
      : names + ', captureScreenshotRegionNative') +
    ' } = nativeBinding',
);

if (!source.includes('module.exports.recognizeScreenshotUiBlocks = recognizeScreenshotUiBlocks')) {
  source += '\nmodule.exports.recognizeScreenshotUiBlocks = recognizeScreenshotUiBlocks\n';
}

if (!source.includes('module.exports.captureScreenshotRegionNative = captureScreenshotRegionNative')) {
  source += '\nmodule.exports.captureScreenshotRegionNative = captureScreenshotRegionNative\n';
}

fs.writeFileSync(target, source);