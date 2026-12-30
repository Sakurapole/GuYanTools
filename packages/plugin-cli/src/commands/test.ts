import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { doctor } from './doctor.js';
import { testNativePlugin } from './native_cargo.js';

/** Tests run locally under Node and only on an explicit test command. */
export async function testPlugin(root = process.cwd()) {
  const report = await doctor(root, undefined, true);
  if (report.errors.length) throw new Error(report.errors.join('\n'));
  if ('runtime' in report && report.runtime === 'native-ui') return testNativePlugin(root);
  const tests = (await fs.readdir(path.join(root, 'tests'), { withFileTypes: true }))
    .filter((entry) => entry.isFile() && /\.test\.[cm]?js$/.test(entry.name))
    .map((entry) => path.join('tests', entry.name))
    .sort();
  if (!tests.length) throw new Error('Expected tests/*.test.mjs, .cjs or .js');
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, ['--test', ...tests], {
      cwd: root,
      stdio: 'inherit',
      shell: false,
    });
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0 ? resolve() : reject(new Error('PLUGIN_TEST_FAILED'))
    );
  });
}
