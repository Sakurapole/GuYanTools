import fs from 'node:fs';
import path from 'node:path';
import { runCommand } from '../../../scripts/start-desktop-incremental.cjs';

const root = path.resolve(import.meta.dirname, '..', '..', '..');
for (const [tool, outputs] of [
  ['plugin-sdk', ['index.d.ts', 'index.js', 'vue.js']],
  ['plugin-vite', ['index.d.ts', 'index.js']],
  ['plugin-cli', ['index.js']],
]) {
  const directory = 'packages/' + tool;
  if (
    tool === 'plugin-cli' ||
    outputs.some((file) => !fs.existsSync(path.join(root, directory, 'dist', file)))
  )
    await runCommand('pnpm', ['--dir', directory, 'run', 'build'], root);
}

const cliEntry = path.join(root, 'packages', 'plugin-cli', 'dist', 'index.js');
await runCommand(
  process.execPath,
  [cliEntry, ...process.argv.slice(2)],
  path.resolve(import.meta.dirname, '..')
);
