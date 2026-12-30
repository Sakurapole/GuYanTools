import { cp, mkdir, copyFile } from 'node:fs/promises';
import path from 'node:path';

await cp('src/templates', 'dist/templates', { recursive: true });
const from = '../../native_apps/templates';
const to = 'dist/templates/native';
await mkdir(to, { recursive: true });
await copyFile(path.join(from, 'guyantools.plugin.json'), path.join(to, 'guyantools.plugin.json'));
for (const backend of ['slint', 'gpui', 'wgpu']) {
  const name = 'native-' + backend;
  await mkdir(path.join(to, name, 'src'), { recursive: true });
  for (const file of ['Cargo.toml', 'Cargo.lock', 'src/main.rs']) {
    await copyFile(path.join(from, name, file), path.join(to, name, file));
  }
}
