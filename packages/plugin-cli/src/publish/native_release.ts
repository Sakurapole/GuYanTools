import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { CommandSpec, CommandResult } from './publish_config.js';

// The marketplace installs the Git tree at the tag. Give it exactly the ZIP contents
// without touching the developer's branch, index, or source files.
export async function nativeReleaseCommit(
  root: string,
  staging: string,
  tag: string,
  run: (command: CommandSpec) => Promise<CommandResult>
) {
  const git = async (...args: string[]) =>
    (await run({ command: 'git', args, cwd: root })).stdout.trim();
  const top = await git('rev-parse', '--show-toplevel');
  if (path.relative(await fs.realpath(root), await fs.realpath(top)))
    throw new Error('PLUGIN_PUBLISH_ROOT: publish from the root of a separate plugin repository');
  const gitDir = await git('rev-parse', '--absolute-git-dir');
  const indexDir = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-native-index-'));
  try {
    const staged = async (...args: string[]) =>
      (
        await run({
          command: 'git',
          cwd: staging,
          gitIndexFile: path.join(indexDir, 'index'),
          args: [
            '--git-dir=' + gitDir,
            '--work-tree=' + staging,
            '-c',
            'core.autocrlf=false',
            ...args,
          ],
        })
      ).stdout.trim();
    await staged('add', '-f', '--', '.');
    const tree = await staged('write-tree');
    const commit = await git('commit-tree', tree, '-m', 'Release ' + tag);
    if (!/^[a-f0-9]{40,64}$/i.test(commit)) throw new Error('PLUGIN_RELEASE_COMMIT_INVALID');
    return commit;
  } finally {
    await fs.rm(indexDir, { recursive: true, force: true });
  }
}
