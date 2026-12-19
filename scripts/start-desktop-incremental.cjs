const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { catalog } = require('./native-app.cjs');

const root = path.resolve(__dirname, '..');
const stateFile = path.join(root, '.cache', 'guyantools-start-desktop.json');
const stateVersion = 1;
const command = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

const defaultIgnoredDirectories = new Set([
  '.git',
  '.cache',
  '.stencil',
  '.vite',
  'coverage',
  'dist',
  'node_modules',
  'target',
]);

const nativePlugins = catalog();
const tasks = [
  {
    id: 'ui-vue',
    label: 'UI Core, Vue, and React packages',
    inputPaths: ['packages/ui-core', 'packages/ui-vue', 'packages/plugin-ui', 'pnpm-lock.yaml'],
    outputPaths: [
      'packages/ui-core/dist/loader.js',
      'packages/ui-core/dist/tokens.css',
      'packages/ui-vue/dist/index.js',
      'packages/plugin-ui/dist/vue.js',
      'packages/plugin-ui/dist/react.js',
    ],
    commands: [['pnpm', ['run', 'build:ui-vue']]],
  },
  {
    id: 'image-enhancement-ui',
    label: 'image enhancement plugin UI',
    inputPaths: [
      'desktop/resources/model-plugins/image-enhancement',
      'packages/plugin-ui',
      'packages/plugin-cli',
      'packages/plugin-vite',
      'pnpm-lock.yaml',
    ],
    outputPaths: ['desktop/resources/model-plugins/image-enhancement/dist/worker.js','desktop/resources/model-plugins/image-enhancement/dist/worker.bundle.json'],
    commands: [['pnpm', ['run', 'build:image-enhancement']]],
  },
  {
    id: 'knowledge-plugins',
    label: 'knowledge plugins',
    inputPaths: [
      'scripts/build-knowledge-plugins.cjs',
      'examples/knowledge-excalidraw',
      'examples/knowledge-drawio',
      'examples/knowledge-text',
      'packages/plugin-sdk',
      'packages/plugin-ui',
      'packages/plugin-vite',
      'packages/plugin-cli',
      'packages/ui-core',
      'packages/ui-vue',
      'pnpm-lock.yaml',
    ],
    outputPaths: [
      'packages/plugin-sdk/dist/index.js',
      'packages/plugin-sdk/dist/index.d.ts',
      'desktop/resources/knowledge-plugins/knowledge-excalidraw/guyantools.plugin.json',
      'desktop/resources/knowledge-plugins/knowledge-excalidraw/dist/worker.js',
      'desktop/resources/knowledge-plugins/knowledge-excalidraw/dist/worker.bundle.json',
      'desktop/resources/knowledge-plugins/knowledge-drawio/guyantools.plugin.json',
      'desktop/resources/knowledge-plugins/knowledge-drawio/dist/worker.js',
      'desktop/resources/knowledge-plugins/knowledge-drawio/dist/worker.bundle.json',
      'desktop/resources/knowledge-plugins/knowledge-text/guyantools.plugin.json',
      'desktop/resources/knowledge-plugins/knowledge-text/dist/worker.js',
      'desktop/resources/knowledge-plugins/knowledge-text/dist/worker.bundle.json',
    ],
    commands: [['pnpm', ['run', 'build:knowledge-plugins']]],
  },
  {
    id: 'plugin-development-demo',
    label: 'plugin development demo runtime',
    inputPaths: [
      'scripts/build-plugin-development-demo.cjs',
      'examples/hello-plugin',
      'packages/plugin-sdk',
      'packages/plugin-ui',
      'packages/plugin-vite',
      'packages/plugin-cli',
      'packages/ui-core',
      'packages/ui-vue',
      'pnpm-lock.yaml',
    ],
    outputPaths: [
      'desktop/resources/plugin-development-demo/guyantools.plugin.json',
      'desktop/resources/plugin-development-demo/dist/worker.js',
      'desktop/resources/plugin-development-demo/dist/worker.bundle.json',
    ],
    commands: [['pnpm', ['run', 'build:plugin-development-demo']]],
  },
  {
    id: 'native-core',
    label: 'native core and terminal broker',
    inputPaths: [
      'multi_platform_core/src',
      'multi_platform_core/migrations',
      'multi_platform_core/native',
      'multi_platform_core/scripts',
      'multi_platform_core/vendor',
      'multi_platform_core/build.rs',
      'multi_platform_core/Cargo.toml',
      'multi_platform_core/Cargo.lock',
      'multi_platform_core/package.json',
    ],
    outputPaths: [
      'multi_platform_core/*.node',
      'multi_platform_core/index.js',
      'multi_platform_core/index.d.ts',
      'desktop/node_modules/@guyantools/core/*.node',
      'desktop/node_modules/@guyantools/core/index.js',
      'desktop/node_modules/@guyantools/core/index.d.ts',
      'desktop/resources/guyantools-terminal-broker.exe',
    ],
    commands: [
      ['pnpm', ['--dir', 'multi_platform_core', 'run', 'build:debug']],
      [
        'cargo.exe',
        [
          'build',
          '--manifest-path',
          'multi_platform_core/Cargo.toml',
          '--bin',
          'guyantools_terminal_broker',
          '--features',
          'desktop-native',
        ],
      ],
      [process.execPath, ['multi_platform_core/scripts/sync-desktop-artifacts.cjs']],
      [process.execPath, ['multi_platform_core/scripts/sync-terminal-broker.cjs', 'debug']],
    ],
  },
  {
    id: 'native-apps',
    label: 'built-in native apps',
    inputPaths: [
      'scripts/native-app.cjs',
      'desktop/resources/native-plugins/catalog.json',
      'native_apps/Cargo.toml',
      'native_apps/crates',
      ...nativePlugins.flatMap(({ app, id }) => [
        `native_apps/apps/${app}`,
        `desktop/resources/native-plugins/${id}/guyantools.plugin.json`,
      ]),
    ],
    outputPaths: nativePlugins.flatMap(({ app, id }) => [
      `desktop/resources/native-plugins/${id}/bin/${app}.exe`,
      `desktop/resources/native-plugins/${id}/bin/integrity.json`,
    ]),
    commands: [['pnpm', ['--dir', 'desktop', 'run', 'build:native-apps:debug']]],
  },
];

function collectFiles(rootPath, relativePath) {
  const absolutePath = path.resolve(rootPath, relativePath);
  if (!fs.existsSync(absolutePath)) return [{ path: relativePath, missing: true }];

  const stat = fs.statSync(absolutePath);
  if (stat.isFile()) {
    return [{ path: relativePath, size: stat.size, mtimeMs: stat.mtimeMs }];
  }

  const files = [];
  const visit = (directory, directoryRelativePath) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory() && defaultIgnoredDirectories.has(entry.name)) continue;
      const entryPath = path.join(directory, entry.name);
      const entryRelativePath = path.join(directoryRelativePath, entry.name);
      if (entry.isDirectory()) visit(entryPath, entryRelativePath);
      else if (entry.isFile()) {
        const entryStat = fs.statSync(entryPath);
        files.push({ path: entryRelativePath, size: entryStat.size, mtimeMs: entryStat.mtimeMs });
      }
    }
  };
  visit(absolutePath, relativePath);
  return files;
}

function fingerprintTask(task, workspaceRoot) {
  const entries = task.inputPaths
    .flatMap((inputPath) => collectFiles(workspaceRoot, inputPath))
    .sort((left, right) => left.path.localeCompare(right.path));
  const hash = crypto.createHash('sha256');
  hash.update('state-version:' + stateVersion + '\n');
  hash.update('task:' + task.id + '\n');
  hash.update('commands:' + JSON.stringify(task.commands) + '\n');
  for (const entry of entries) hash.update(JSON.stringify(entry) + '\n');
  return hash.digest('hex');
}

function globToRegExp(pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp('^' + escaped + '$', 'i');
}

function outputExists(workspaceRoot, outputPath) {
  if (!outputPath.includes('*')) return fs.existsSync(path.resolve(workspaceRoot, outputPath));

  const separatorIndex = Math.max(outputPath.lastIndexOf(path.sep), outputPath.lastIndexOf('/'));
  const directory = separatorIndex >= 0 ? outputPath.slice(0, separatorIndex) : '.';
  const pattern = separatorIndex >= 0 ? outputPath.slice(separatorIndex + 1) : outputPath;
  const absoluteDirectory = path.resolve(workspaceRoot, directory);
  if (!fs.existsSync(absoluteDirectory)) return false;
  const matcher = globToRegExp(pattern);
  return fs.readdirSync(absoluteDirectory).some((name) => matcher.test(name));
}

function outputsExist(task, workspaceRoot) {
  return task.outputPaths.every((outputPath) => outputExists(workspaceRoot, outputPath));
}

function readState(filePath) {
  if (!fs.existsSync(filePath)) return { version: stateVersion, tasks: {} };
  try {
    const state = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (state.version !== stateVersion || !state.tasks || typeof state.tasks !== 'object') {
      return { version: stateVersion, tasks: {} };
    }
    return state;
  } catch {
    return { version: stateVersion, tasks: {} };
  }
}

function writeState(filePath, state) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporaryPath = filePath + '.' + process.pid + '.tmp';
  fs.writeFileSync(temporaryPath, JSON.stringify(state, null, 2) + '\n');
  fs.renameSync(temporaryPath, filePath);
}

function runBuildTasks({
  root: workspaceRoot,
  stateFile: statePath,
  tasks: buildTasks,
  execute,
  log,
  force = false,
}) {
  const state = readState(statePath);
  const built = [];
  const skipped = [];

  for (const task of buildTasks) {
    const fingerprint = fingerprintTask(task, workspaceRoot);
    const previous = state.tasks[task.id];
    const canSkip =
      !force && previous?.fingerprint === fingerprint && outputsExist(task, workspaceRoot);
    if (canSkip) {
      skipped.push(task.id);
      log('[incremental] skip ' + task.label);
      continue;
    }

    log('[incremental] build ' + task.label);
    execute(task);
    if (!outputsExist(task, workspaceRoot)) throw new Error('BUILD_OUTPUT_MISSING: ' + task.id);
    state.tasks[task.id] = { fingerprint, builtAt: new Date().toISOString() };
    writeState(statePath, state);
    built.push(task.id);
  }

  return { built, skipped };
}

function runCommand(program, args) {
  const result = spawnSync(program === 'pnpm' ? command : program, args, {
    cwd: root,
    env: process.env,
    shell: process.platform === 'win32',
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error('BUILD_COMMAND_FAILED: ' + program + ' ' + args.join(' '));
}

function executeTask(task) {
  for (const commandEntry of task.commands) runCommand(commandEntry[0], commandEntry[1]);
}

function main() {
  const taskOrder = [
    'ui-vue',
    'image-enhancement-ui',
    'knowledge-plugins',
    'plugin-development-demo',
    'native-core',
    'native-apps',
  ];
  const withPluginBuilds = process.argv.includes('--with-plugin-builds');
  const startupTasks = withPluginBuilds
    ? tasks
    : tasks.filter(
        ({ id }) =>
          !['image-enhancement-ui', 'knowledge-plugins', 'plugin-development-demo'].includes(id)
      );
  runBuildTasks({
    root,
    stateFile,
    tasks: [...startupTasks].sort(
      (left, right) => taskOrder.indexOf(left.id) - taskOrder.indexOf(right.id)
    ),
    execute: executeTask,
    log: console.log,
    force: process.argv.includes('--force'),
  });
  if (!process.argv.includes('--no-start')) {
    runCommand('pnpm', ['--dir', 'desktop', 'exec', 'electron-forge', 'start']);
  }
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

module.exports = {
  tasks,
  collectFiles,
  fingerprintTask,
  outputExists,
  outputsExist,
  runBuildTasks,
};
