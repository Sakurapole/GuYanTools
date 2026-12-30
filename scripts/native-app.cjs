// Repository shortcuts. The distributable plugin CLI owns all Rust builds.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const apps = path.resolve(__dirname, '../native_apps/apps');
const cli = path.resolve(__dirname, '../packages/plugin-cli/dist/index.js');

function project(name) {
  if (
    typeof name !== 'string' ||
    !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name) ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(name)
  )
    throw new Error('Invalid native app: ' + name);
  const dir = path.join(apps, name);
  if (fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink())
    throw new Error('Unexpected link: ' + dir);
  return dir;
}

async function main(args, execute) {
  if (!execute) {
    if (!fs.existsSync(cli)) throw new Error('请先运行 pnpm run build:guyantools-plugin');
    execute = (await import(pathToFileURL(cli).href)).main;
  }
  const [command, name, ...flags] = args;
  if (command === 'build-all' && (!name || name === '--release') && !flags.length) {
    return execute(['native', 'build-all', '--root', apps, ...(name ? [name] : [])]);
  }
  if (command === 'create') {
    project(name);
    return execute(['native', 'create', name, '--root', apps, ...flags]);
  }
  if (['dev', 'test', 'preview', 'build', 'package'].includes(command) && !flags.length)
    return execute(['native', command, '--root', project(name)]);
  throw new Error(
    'native-app create|dev|preview|test|build|package <name> | build-all [--release]'
  );
}

if (require.main === module)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
module.exports = { main };
