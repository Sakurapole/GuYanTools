import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const matrix = JSON.parse(
  fs.readFileSync(
    path.join(root, 'packages/ui-core/native-components/component-matrix.json'),
    'utf8'
  )
);
for (const id of matrix.priority.p0) {
  const fixture = JSON.parse(
    fs.readFileSync(
      path.join(root, 'packages/ui-core/native-components/fixtures', id + '.json'),
      'utf8'
    )
  );
  assert.equal(fixture.component, id);
}
const commands = [
  ['web', 'node', ['packages/ui-core/scripts/check-native-component-contracts.mjs']],
  [
    'contract',
    'cargo.exe',
    ['test', '--manifest-path', 'native_apps/crates/native-ui-contract/Cargo.toml', '--locked'],
  ],
  [
    'slint',
    'cargo.exe',
    [
      'test',
      '--manifest-path',
      'native_apps/crates/native-ui-kit-slint/Cargo.toml',
      '--offline',
      '--locked',
    ],
  ],
  [
    'wgpu',
    'cargo.exe',
    [
      'test',
      '--manifest-path',
      'native_apps/crates/native-ui-kit-wgpu/Cargo.toml',
      '--offline',
      '--locked',
    ],
  ],
  [
    'gpui',
    'cargo.exe',
    [
      'test',
      '--manifest-path',
      'native_apps/crates/native-ui-kit-gpui/Cargo.toml',
      '--offline',
      '--locked',
    ],
  ],
];
let failed = false;
for (const [name, command, args] of commands) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  console.log(
    JSON.stringify({
      backend: name,
      status: result.status === 0 ? 'pass' : 'fail',
      command: [command, ...args].join(' '),
    })
  );
  if (result.status !== 0) {
    failed = true;
    console.error(((result.stdout || '') + (result.stderr || '')).slice(-2000));
  }
}
process.exitCode = failed ? 1 : 0;
