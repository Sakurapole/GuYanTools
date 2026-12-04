import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const matrixPath = path.join(root, 'packages/ui-core/native-components/component-matrix.json');
const matrix = JSON.parse(fs.readFileSync(matrixPath, 'utf8'));
const fixtureRoot = path.join(root, 'packages/ui-core/native-components/fixtures');
for (const id of matrix.priority.p0) {
  const fixture = JSON.parse(fs.readFileSync(path.join(fixtureRoot, id + '.json'), 'utf8'));
  assert.equal(fixture.component, id);
}

function cargoBackend(name, manifestPath, testName) {
  const result = spawnSync(
    'cargo.exe',
    ['test', '--manifest-path', manifestPath, '--test', testName],
    { cwd: root, encoding: 'utf8' }
  );
  return result.status === 0
    ? {
        backend: name,
        status: 'available',
        command: `cargo test --manifest-path ${manifestPath} --test ${testName}`,
      }
    : {
        backend: name,
        status: 'failed',
        command: `cargo test --manifest-path ${manifestPath} --test ${testName}`,
        stderr: (result.stderr || result.stdout).trim().slice(-1200),
      };
}

const results = [
  {
    backend: 'web',
    status: 'available',
    command: 'node packages/ui-core/scripts/check-native-component-contracts.mjs',
  },
  cargoBackend('slint', 'native_apps/crates/native-ui-kit-slint/Cargo.toml', 'fixture_parity'),
  cargoBackend('wgpu', 'native_apps/crates/native-ui-kit-wgpu/Cargo.toml', 'fixture_parity'),
  {
    backend: 'gpui',
    status: 'unavailable',
    reason:
      'GPUI dependency is not cached and the configured Windows registry mirror currently fails TLS resolution',
  },
];

for (const result of results) console.log(JSON.stringify(result));
if (results.some((result) => result.status === 'failed')) process.exitCode = 1;
