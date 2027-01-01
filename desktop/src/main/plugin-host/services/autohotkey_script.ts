import { createHash } from 'node:crypto';
import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import {
  AUTOHOTKEY_SCRIPT_LIMIT,
  AUTOHOTKEY_SCRIPT_PATH,
  validateAutoHotkeySource,
  type AutoHotkeyScript,
} from '@guyantools/plugin-sdk';

/** Used both at install time and immediately before passing these exact bytes to AutoHotkey. */
export async function readAutoHotkeyScript(packageRoot: string, script: AutoHotkeyScript) {
  const root = await realpath(packageRoot);
  if (!AUTOHOTKEY_SCRIPT_PATH.test(script.path)) throw new Error('PLUGIN_AUTOHOTKEY_PATH_DENIED');
  let file = root;
  for (const segment of script.path.split('/')) {
    file = path.join(file, segment);
    if ((await lstat(file)).isSymbolicLink()) throw new Error('PLUGIN_AUTOHOTKEY_SYMLINK');
  }
  if (!(await lstat(file)).isFile() || path.relative(file, await realpath(file)))
    throw new Error('PLUGIN_AUTOHOTKEY_PATH_DENIED');
  const handle = await open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || !stat.size || stat.size > AUTOHOTKEY_SCRIPT_LIMIT)
      throw new Error('PLUGIN_AUTOHOTKEY_SIZE_INVALID');
    const bytes = await handle.readFile();
    validateAutoHotkeySource(bytes);
    if (createHash('sha256').update(bytes).digest('hex') !== script.sha256.toLowerCase())
      throw new Error('PLUGIN_AUTOHOTKEY_HASH_MISMATCH');
    return { bytes, cwd: path.dirname(file) };
  } finally {
    await handle.close();
  }
}
