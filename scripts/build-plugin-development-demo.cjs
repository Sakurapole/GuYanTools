const fs = require('node:fs/promises');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const pluginRoot = path.join(root, 'examples', 'hello-plugin');
const outputRoot = path.join(root, 'desktop', 'resources', 'plugin-development-demo');
const allowedRoot = path.resolve(root, 'desktop', 'resources');

async function main() {
  if (!process.argv.includes('--prepared')) await require('./desktop-build.cjs').prepare('tools');
  const cli = path.join(root, 'packages', 'plugin-cli', 'dist', 'index.js');
  const built = spawnSync(process.execPath, [cli, 'build'], {
    cwd: pluginRoot,
    stdio: 'inherit',
  });
  if (built.status !== 0) throw new Error('PLUGIN_DEMO_BUILD_FAILED: hello-plugin');

  const resolvedOutput = path.resolve(outputRoot);
  if (!resolvedOutput.startsWith(allowedRoot + path.sep)) throw new Error('PLUGIN_DEMO_OUTPUT_PATH_INVALID');
  await fs.rm(resolvedOutput, { recursive: true, force: true });
  await fs.mkdir(resolvedOutput, { recursive: true });
  await fs.copyFile(path.join(pluginRoot, 'guyantools.plugin.json'), path.join(resolvedOutput, 'guyantools.plugin.json'));
  await fs.cp(path.join(pluginRoot, 'dist'), path.join(resolvedOutput, 'dist'), { recursive: true });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
