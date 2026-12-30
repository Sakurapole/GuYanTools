import fs from 'node:fs/promises';
import path from 'node:path';
const out = path.resolve('dist');
await fs.rm(out, { recursive: true, force: true });
await fs.mkdir(out, { recursive: true });
for (const file of [
  'manifest.base.json',
  'service-worker.js',
  'download-adapter.js',
  'popup.html',
  'popup.js',
])
  await fs.copyFile(file, path.join(out, file.replace('manifest.base.json', 'manifest.json')));
