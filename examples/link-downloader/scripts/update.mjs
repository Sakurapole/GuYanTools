// Verify a candidate without switching the source pin or replacing a known-good ZIP.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const lock = path.join(root, 'upstream.lock.json');
const original = await fs.readFile(lock);
const out = path.join(root, 'build');
const pointer = path.join(out, 'current.json');
const previous = await fs.readFile(pointer, 'utf8').catch((error) => {
  if (error.code !== 'ENOENT') throw error;
  return undefined;
});
await fs.mkdir(out, { recursive: true });
const candidate = await fs.mkdtemp(path.join(out, '.upgrade-'));
const next = path.join(candidate, 'upstream.lock.json');
const pnpm = process.env.npm_execpath;
if (!pnpm) throw Error('Run via pnpm run upstream:update');

function script(name, args = []) {
  execFileSync(process.execPath, [pnpm, '--dir', root, 'run', name, ...args], {
    cwd: root,
    windowsHide: true,
    stdio: 'inherit',
    env: { ...process.env, GT_LINK_CANDIDATE: candidate },
  });
}

try {
  await fs.writeFile(next, original);
  script(
    'upstream:sync',
    process.argv.slice(2).filter((s) => s !== '--')
  );
  for (const name of ['typecheck', 'test', 'test:engine', 'pack', 'test:package']) script(name);
  assert(original.equals(await fs.readFile(lock)), 'Source pin changed during migration');
  assert.equal(
    await fs.readFile(pointer, 'utf8').catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    }),
    previous,
    'Another build completed during migration'
  );
  const info = JSON.parse(await fs.readFile(path.join(candidate, 'current.json'), 'utf8'));
  const verified = await fs.readFile(next);
  const changed = !original.equals(verified);
  if (changed) await fs.rename(next, lock);
  try {
    await fs.rename(path.join(candidate, 'current.json'), pointer);
  } catch (error) {
    if (changed && verified.equals(await fs.readFile(lock))) {
      await fs.writeFile(next, original);
      await fs.rename(next, lock);
    }
    throw error;
  }
  console.log(
    'Verified update:',
    path.join(out, info.directory, 'link-downloader.zip'),
    info.sha256
  );
} finally {
  if (path.dirname(candidate) === out && /^\.upgrade-[a-z0-9]{6}$/i.test(path.basename(candidate)))
    await fs.rm(candidate, { recursive: true, force: true });
}
