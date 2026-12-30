const path = require('node:path');
const { runBuildTasks } = require('./start-desktop-incremental.cjs');
const { builtinApps, nativeResources, windowsArch } = require('./stage-builtin-native.cjs');

const desktop = path.resolve(__dirname, '../desktop');
const ui = ['plugin-ui', 'ui-vue'];
const tools = [...ui, 'plugin-cli'];
const plugins = ['image', 'knowledge', 'demo'];
const bundles = [
  'main', 'sync-worker', 'plugin-worker', 'preload', 'preload-plugin',
  'preload-splash', 'preload-recording', 'preload-desktop-widget', 'renderer',
];
const shared = [
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'scripts/desktop-build.cjs',
  'scripts/start-desktop-incremental.cjs',
];
const image = 'desktop/resources/model-plugins/image-enhancement';
const knowledge = ['knowledge-excalidraw', 'knowledge-drawio', 'knowledge-text'];

function packageTask(id, deps = [], outputs = []) {
  const dir = 'packages/' + id;
  return {
    id,
    deps,
    inputPaths: [dir, ...shared],
    outputPaths: [dir + '/dist/index.js', dir + '/dist/index.d.ts', ...outputs],
    outputDirs: [dir + '/dist'],
    commands: [['pnpm', ['--dir', dir, 'run', 'build']]],
  };
}

function pluginTask(id, script, sources, destinations) {
  const entry = 'scripts/build-' + script + '.cjs';
  return {
    id,
    deps: tools,
    inputPaths: [entry, ...shared, ...sources],
    outputPaths: destinations.flatMap((dir) => [
      dir + '/guyantools.plugin.json',
      dir + '/dist/worker.js',
      dir + '/dist/worker.bundle.json',
    ]),
    outputDirs: destinations.map((dir) => dir + '/dist'),
    commands: [[process.execPath, [entry, '--prepared']]],
  };
}

function builtinNativeTask(id) {
  const { files, entry } = builtinApps[id];
  const script = 'scripts/stage-builtin-' + id + '.cjs';
  const source = 'native_apps/apps/' + id;
  const destination = nativeResources + '/' + id;
  const screenshot = id === 'screenshot-native';
  const inputs = ['src', 'ui', 'build.rs', 'Cargo.toml', 'Cargo.lock', ...files];
  if (screenshot) inputs.push('models');
  return {
    id,
    context: windowsArch,
    deps: ['plugin-cli', 'ui-core'],
    inputPaths: [
      ...inputs.map((file) => source + '/' + file),
      ...(id === 'desktop-widgets' ? ['desktop/src/windows/main/assets/theme.scss'] : []),
      screenshot ? 'native_apps/crates/native-screenshot-contract' : 'native_apps/crates/app-sdk',
      'native_apps/crates/runtime-sdk',
      'native_apps/crates/runtime-protocol',
      'native_apps/crates/ui-tokens',
      'native_apps/crates/native-ui-contract',
      'native_apps/crates/native-ui-kit-slint',
      'native_apps/Cargo.toml',
      'scripts/stage-builtin-native.cjs',
      script,
      ...shared,
    ],
    outputPaths: [...files, entry].map((file) => destination + '/' + file),
    outputDirs: [destination],
    commands: [[process.execPath, [script]]],
  };
}

function nativeCoreTask(debug) {
  const commands = [
    ['pnpm', ['--dir', 'multi_platform_core', 'run', debug ? 'build:debug' : 'build']],
  ];
  if (process.platform === 'win32') {
    commands.push(
      [
        'cargo',
        [
          'build', '--locked', '--manifest-path', 'multi_platform_core/Cargo.toml',
          '--bin', 'guyantools_terminal_broker', '--features', 'desktop-native',
          ...(debug ? [] : ['--release']),
        ],
      ],
      [process.execPath, ['multi_platform_core/scripts/sync-terminal-broker.cjs', debug ? 'debug' : 'release']]
    );
  }
  // Cargo tracks its own inputs. A cached .node file may come from a debug build.
  return { id: 'native-core', cache: false, commands };
}

function buildPlan(mode, args = []) {
  const includeNative =
    process.platform === 'win32' && ['dev', 'app', 'package', 'dist'].includes(mode);
  const nativeTargets = includeNative ? Object.keys(builtinApps) : [];
  const tasks = [
    nativeCoreTask(mode === 'debug'),
    ...nativeTargets.map(builtinNativeTask),
    packageTask(
      'ui-core',
      [],
      [
        'packages/ui-core/dist/loader.js',
        'packages/ui-core/dist/tokens.css',
        'packages/ui-core/dist/custom-elements/gt-button.js',
        'packages/ui-vue/src/generated/stencil-proxies.ts',
        'packages/plugin-ui/src/generated/vue.ts',
        'packages/plugin-ui/src/generated/react/components.ts',
        'native_apps/crates/ui-tokens/src/lib.rs',
      ]
    ),
    packageTask(
      'plugin-ui',
      ['ui-core'],
      ['packages/plugin-ui/dist/vue.js', 'packages/plugin-ui/dist/react.js']
    ),
    packageTask('ui-vue', ['ui-core']),
    packageTask('plugin-sdk'),
    packageTask('plugin-vite', ['plugin-sdk']),
    {
      ...packageTask(
        'plugin-cli',
        ['plugin-vite'],
        ['packages/plugin-cli/dist/templates/native/guyantools.plugin.json']
      ),
      inputPaths: ['packages/plugin-cli', 'native_apps/templates', ...shared],
    },
    pluginTask(
      'demo',
      'plugin-development-demo',
      ['examples/hello-plugin'],
      ['desktop/resources/plugin-development-demo']
    ),
    pluginTask(
      'knowledge',
      'knowledge-plugins',
      knowledge.map((n) => 'examples/' + n),
      knowledge.map((n) => 'desktop/resources/knowledge-plugins/' + n)
    ),
    pluginTask('image', 'image-enhancement', [image], [image]),
    {
      id: 'fixture',
      inputPaths: ['desktop/src/main/plugin-host/fixtures/valid/worker.js'],
      outputPaths: ['desktop/src/main/plugin-host/fixtures/valid/dist/worker.js'],
      commands: [[process.execPath, ['scripts/prepare-plugin-fixture.cjs']]],
    },
    ...bundles.map((id) => ({
      id,
      deps: tools,
      cache: false,
      commands: [
        [
          process.execPath,
          ['scripts/build-electron-vite.mjs', id, ...(mode === 'dist' ? ['--stage'] : [])],
          desktop,
        ],
      ],
    })),
  ];
  const targets = {
    dev: [...tools, ...nativeTargets, ...(args.includes('--with-plugin-builds') ? plugins : [])],
    ui,
    tools,
    'test-main': ['image', 'fixture'],
    image: ['image'],
    knowledge: ['knowledge'],
    demo: ['demo'],
    app: ['demo', ...nativeTargets, ...bundles],
    package: ['native-core', ...plugins, ...nativeTargets],
    dist: ['native-core', ...plugins, ...nativeTargets, ...bundles],
    debug: ['native-core'],
    release: ['native-core'],
  }[mode];
  if (!Array.isArray(targets)) throw new Error('Unknown desktop build mode: ' + mode);
  // Production builds always prepare packages once, but can warm the next development run.
  if (['ui', 'app', 'package', 'dist', ...plugins].includes(mode)) {
    for (const task of tasks) task.always = true;
  }
  return { tasks, targets, force: args.includes('--force') };
}

function prepare(mode, args) {
  return runBuildTasks(buildPlan(mode, args));
}

module.exports = { buildPlan, prepare, bundles };

if (require.main === module) {
  prepare(process.argv[2], process.argv.slice(3)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
