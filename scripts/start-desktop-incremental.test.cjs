const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { outputExists, resolveLaunchPlan, runBuildTasks } = require('./start-desktop-incremental.cjs');
const { buildPlan } = require('./desktop-build.cjs');

function createWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'guyantools-start-incremental-'));
  const stateFile = path.join(root, '.cache', 'build-state.json');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'input.ts'), 'initial');

  return { root, stateFile };
}

function createTask(id = 'sample') {
  return {
    id,
    inputPaths: ['src'],
    outputPaths: ['dist/index.js'],
    commands: [['pnpm', ['build']]],
  };
}

function writeOutput(root) {
  const output = path.join(root, 'dist', 'index.js');
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, 'built');
}

test('builds on first run and skips when inputs and outputs are unchanged', async () => {
  const { root, stateFile } = createWorkspace();
  const calls = [];
  const execute = (task) => {
    calls.push(task.id);
    writeOutput(root);
  };

  const first = await runBuildTasks({ root, stateFile, tasks: [createTask()], execute, log() {} });
  const second = await runBuildTasks({ root, stateFile, tasks: [createTask()], execute, log() {} });

  assert.deepEqual(first.built, ['sample']);
  assert.deepEqual(second.skipped, ['sample']);
  for (const [result, cached] of [
    [first, false],
    [second, true],
  ]) {
    assert.equal(result.timings.length, 1);
    assert.equal(result.timings[0].id, 'sample');
    assert.equal(result.timings[0].cached, cached);
    assert.ok(result.timings[0].ms >= 0);
  }
  assert.deepEqual(calls, ['sample']);
});

test('retries a transient Windows lock when publishing the build state', {
  skip: process.platform !== 'win32',
}, async (t) => {
  const { root, stateFile } = createWorkspace();
  const rename = fs.renameSync;
  let blocked = false;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === stateFile && !blocked) {
      blocked = true;
      throw Object.assign(new Error('file in use'), { code: 'EPERM' });
    }
    return rename(from, to);
  });
  const run = () => runBuildTasks({
    root, stateFile, tasks: [createTask()], execute: () => writeOutput(root), log() {},
  });
  assert.deepEqual((await run()).built, ['sample']);
  assert.ok(blocked);
  assert.deepEqual((await run()).skipped, ['sample']);
});

test('rebuilds only the task whose input fingerprint changed', async () => {
  const { root, stateFile } = createWorkspace();
  const firstTask = createTask('first');
  const secondTask = { ...createTask('second'), inputPaths: ['other'] };
  fs.mkdirSync(path.join(root, 'other'));
  fs.writeFileSync(path.join(root, 'other', 'input.ts'), 'stable');
  const calls = [];
  const execute = (task) => {
    calls.push(task.id);
    const output = path.join(root, 'dist', `${task.id}.js`);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, task.id);
  };
  firstTask.outputPaths = ['dist/first.js'];
  secondTask.outputPaths = ['dist/second.js'];

  await runBuildTasks({ root, stateFile, tasks: [firstTask, secondTask], execute, log() {} });
  fs.writeFileSync(path.join(root, 'src', 'input.ts'), 'changed');
  const result = await runBuildTasks({
    root,
    stateFile,
    tasks: [firstTask, secondTask],
    execute,
    log() {},
  });

  assert.deepEqual(result.built, ['first']);
  assert.deepEqual(result.skipped, ['second']);
  assert.deepEqual(calls, ['first', 'second', 'first']);
});

test('rebuilds when a required output is missing', async () => {
  const { root, stateFile } = createWorkspace();
  const calls = [];
  const execute = (task) => {
    calls.push(task.id);
    writeOutput(root);
  };

  await runBuildTasks({ root, stateFile, tasks: [createTask()], execute, log() {} });
  fs.rmSync(path.join(root, 'dist', 'index.js'));
  const result = await runBuildTasks({ root, stateFile, tasks: [createTask()], execute, log() {} });

  assert.deepEqual(result.built, ['sample']);
  assert.deepEqual(calls, ['sample', 'sample']);
});

test('packaging builds the release core and stages the matching Windows broker', () => {
  for (const mode of ['dist', 'package', 'release', 'debug']) {
    const plan = buildPlan(mode);
    assert.ok(plan.targets.includes('native-core'));
    const task = plan.tasks.find((item) => item.id === 'native-core');
    assert.equal(task.cache, false);
    const debug = mode === 'debug';
    assert.deepEqual(task.commands[0], [
      'pnpm', ['--dir', 'multi_platform_core', 'run', debug ? 'build:debug' : 'build'],
    ]);
    if (process.platform === 'win32') {
      assert.ok(task.commands[1][1].includes('guyantools_terminal_broker'));
      assert.equal(task.commands[1][1].includes('--release'), !debug);
      assert.deepEqual(task.commands[2][1], [
        'multi_platform_core/scripts/sync-terminal-broker.cjs', debug ? 'debug' : 'release',
      ]);
    }
  }
});

test('Windows startup and packaging prepare both built-in native features without building standalone plugins', () => {
  for (const mode of ['dev', 'app', 'package', 'dist']) {
    const plan = buildPlan(mode);
    assert.doesNotMatch(JSON.stringify(plan), /native-app\.cjs|native-plugins/);
    assert.doesNotMatch(
      JSON.stringify(plan),
      /desktop-plugins|examples[\\/]desktop-|wallpaper-engine|desktop-lyrics/
    );
    assert.equal(plan.targets.includes('desktop-widgets'), process.platform === 'win32');
    assert.equal(plan.targets.includes('screenshot-native'), process.platform === 'win32');
    if (process.platform === 'win32') {
      const task = plan.tasks.find((task) => task.id === 'desktop-widgets');
      assert.ok(task.inputPaths.includes('desktop/src/windows/main/assets/theme.scss'));
      assert.match(JSON.stringify(task.commands), /stage-builtin-desktop-widgets/);
      assert.ok(task.inputPaths.includes('native_apps/apps/desktop-widgets/src'));
      assert.ok(!task.inputPaths.includes('native_apps/apps/desktop-widgets/bin'));
      const capture = plan.tasks.find((task) => task.id === 'screenshot-native');
      assert.deepEqual(capture.deps, ['plugin-cli', 'ui-core']);
      assert.match(JSON.stringify(capture.commands), /stage-builtin-screenshot-native/);
      assert.equal(Boolean(capture.always), mode !== 'dev');
      assert.ok(!capture.inputPaths.includes('native_apps/apps/screenshot-native/bin'));
      assert.ok(!plan.targets.includes('image-viewer'));
    }
  }
  for (const mode of ['ui', 'tools', 'test-main']) {
    assert.ok(!buildPlan(mode).targets.includes('screenshot-native'));
  }
});

test('screenshot startup detects source, UI, model and contract changes and restores missing outputs',
  { skip: process.platform !== 'win32' }, async (t) => {
    const { root, stateFile } = createWorkspace();
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const { tasks } = buildPlan('dev');
    const task = tasks.find((item) => item.id === 'screenshot-native');
    const write = (name) => {
      const file = path.join(root, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'fixture');
    };
    const run = () => runBuildTasks({
      root,
      stateFile,
      tasks: [{ ...task, deps: [] }],
      execute: async () => task.outputPaths.forEach(write),
      log() {},
    });
    const rebuilt = async () => assert.deepEqual((await run()).built, [task.id]);
    await rebuilt();
    write('native_apps/apps/screenshot-native/bin/screenshot-native.exe');
    assert.deepEqual((await run()).skipped, [task.id]);
    for (const input of [
      'native_apps/apps/screenshot-native/src/main.rs',
      'native_apps/apps/screenshot-native/ui/toolbar.slint',
      'native_apps/apps/screenshot-native/models/ocr/det/inference.onnx',
      'native_apps/apps/screenshot-native/models/ocr/rec-tiny/inference.onnx',
      'native_apps/apps/screenshot-native/models/ocr/rec/inference.yml',
      'native_apps/apps/screenshot-native/guyantools.plugin.json',
      'native_apps/crates/native-screenshot-contract/src/lib.rs',
      'native_apps/crates/native-ui-kit-slint/ui/base.slint',
      'scripts/stage-builtin-native.cjs',
    ]) {
      write(input);
      await rebuilt();
    }
    fs.unlinkSync(path.join(root, 'desktop/resources/screenshot-native/bin/screenshot-native.exe'));
    await rebuilt();
    assert.deepEqual((await run()).skipped, [task.id]);
  }
);

test('staging preserves loaded images and rolls back a failed replacement', async (t) => {
  const { stageExecutable } = require('./stage-builtin-desktop-widgets.cjs');
  const { root } = createWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const exe = path.join(root, 'staged.exe');
  const source = path.join(root, 'release.exe');
  const cache = path.join(root, '.cache');
  fs.writeFileSync(source, 'new');
  fs.writeFileSync(exe, 'old');
  const rename = fs.promises.rename;
  let attempts = 0;
  t.mock.method(fs.promises, 'rename', async (from, to) => {
    if (from.endsWith('.tmp') && ++attempts === 1)
      throw Object.assign(new Error('in use'), { code: 'EPERM' });
    return rename(from, to);
  });
  await stageExecutable(source, exe, cache);
  expectFile(exe, 'new');
  const [directory] = fs.readdirSync(cache);
  expectFile(path.join(cache, directory, 'staged.exe'), 'old');
  await stageExecutable(source, exe, cache);
  assert.equal(attempts, 2, 'identical content is not replaced');
  t.mock.restoreAll();
  fs.writeFileSync(source, 'next');
  t.mock.method(fs.promises, 'rename', async (from, to) => {
    if (from.endsWith('.tmp')) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    return rename(from, to);
  });
  await assert.rejects(stageExecutable(source, exe, cache), /busy/);
  expectFile(exe, 'new');
  function expectFile(file, content) {
    assert.equal(fs.readFileSync(file, 'utf8'), content);
  }
});

test('recognizes wildcard output paths', async () => {
  const { root } = createWorkspace();
  const output = path.join(root, 'native', 'artifact.node');
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, 'native');

  assert.equal(outputExists(root, 'native/*.node'), true);
  assert.equal(outputExists(root, 'native/*.dll'), false);
});

test('does not persist a successful fingerprint when a build fails', async () => {
  const { root, stateFile } = createWorkspace();

  await assert.rejects(
    runBuildTasks({
      root,
      stateFile,
      tasks: [createTask()],
      execute() {
        throw new Error('build failed');
      },
      log() {},
    }),
    /build failed/
  );
  assert.equal(fs.existsSync(stateFile), false);
});

test('content keys survive mtime-only writes and invalidate changed files and descendants', async () => {
  const { root, stateFile } = createWorkspace();
  const source = path.join(root, 'src/input.ts');
  const parent = createTask('parent');
  const child = {
    ...createTask('child'),
    inputPaths: [],
    deps: ['parent'],
    outputPaths: ['dist/child.js'],
  };
  const other = {
    ...createTask('other'),
    inputPaths: [],
    after: ['parent'],
    outputPaths: ['dist/other.js'],
  };
  const execute = (task) => {
    fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(root, task.outputPaths[0]), task.id);
  };
  const run = (force) =>
    runBuildTasks({ root, stateFile, tasks: [parent, child, other], execute, force, log() {} });
  assert.equal((await run()).built.length, 3);
  fs.utimesSync(source, 1, 1);
  assert.equal((await run()).skipped.length, 3);
  fs.writeFileSync(source, 'changed');
  fs.utimesSync(source, 1, 1);
  assert.deepEqual((await run()).built, ['parent', 'child']);
  parent.context = ['release'];
  assert.deepEqual((await run()).built, ['parent', 'child']);
  assert.equal((await run(true)).built.length, 3);
});

test('checks generated files and invalidates the old state after a failed forced build', async () => {
  const { root, stateFile } = createWorkspace();
  const task = { ...createTask(), outputDirs: ['dist'] };
  const build = () => {
    writeOutput(root);
    fs.writeFileSync(path.join(root, 'dist/part.js'), 'part');
  };
  const run = (execute = build, force = false) =>
    runBuildTasks({ root, stateFile, tasks: [task], log() {}, execute, force });
  await run();
  fs.unlinkSync(path.join(root, 'dist/part.js'));
  assert.deepEqual((await run()).built, ['sample']);
  await assert.rejects(
    run(() => {
      throw Error('failed');
    }, true),
    /failed/
  );
  assert.deepEqual((await run()).built, ['sample']);
});

test('app builds each package and target exactly once after its dependencies', async () => {
  const { root, stateFile } = createWorkspace();
  const done = new Set();
  const plan = buildPlan('app');
  await runBuildTasks({
    ...plan,
    root,
    stateFile,
    log() {},
    async execute(task) {
      for (const dep of task.deps || []) assert.ok(done.has(dep));
      assert.ok(!done.has(task.id));
      for (const output of task.outputPaths || []) {
        const dest = path.resolve(root, output);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, task.id);
      }
      done.add(task.id);
    },
  });
  assert.equal(done.size, process.platform === 'win32' ? 18 : 16);
  for (const id of [
    'plugin-sdk',
    'plugin-cli',
    'ui-core',
    'demo',
    'renderer',
    'preload-plugin',
    'preload-splash',
    'preload-recording',
    'preload-desktop-widget',
  ]) {
    assert.ok(done.has(id));
  }
});

function windowsBinary(machine) {
  const bytes = Buffer.alloc(70);
  bytes.write('MZ');
  bytes.writeUInt32LE(64, 0x3c);
  bytes.write('PE', 64);
  bytes.writeUInt16LE(machine, 68);
  return bytes;
}

test('release packaging isolates desktop bundles and checks every native resource', async (t) => {
  const { Arch } = require('electron-builder');
  const builder = require('../desktop/electron-builder.config.cjs');
  assert.equal(builder.publish[0].channel, 'latest');
  const { bundles } = require('./desktop-build.cjs');
  const staged = builder.files.filter((file) => typeof file === 'object');
  for (const target of bundles) {
    assert.ok(
      staged.some(
        (file) =>
          file.from.endsWith(path.join('.vite', 'package', target)) &&
          file.to === (target === 'renderer' ? '.vite/renderer/main_window' : '.vite/build')
      )
    );
  }
  assert.ok(
    builder.win.extraResources.some((item) => item.to === 'guyantools-terminal-broker.exe')
  );
  const { root: appOutDir } = createWorkspace();
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(appOutDir)), fs.realpathSync(os.tmpdir()));
    fs.rmSync(appOutDir, { recursive: true });
  });
  const check = (arch = Arch.x64) =>
    builder.afterPack({ appOutDir, electronPlatformName: 'win32', arch });
  const write = (file, contents = /\.(exe|node)$/.test(file) ? windowsBinary(0x8664) : '{}') => {
    const dest = path.join(appOutDir, 'resources', file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, contents);
  };
  await assert.rejects(check, /guyantools-terminal-broker/);
  write('guyantools-terminal-broker.exe');
  await assert.rejects(check, /multi-platform-core/);
  write('app.asar.unpacked/node_modules/@guyantools/core/multi-platform-core.win32-x64-msvc.node');
  assert.ok(builder.win.extraResources.some((item) => item.to === 'desktop-widgets'));
  await assert.rejects(check, /guyantools\.plugin\.json/);
  write('desktop-widgets/guyantools.plugin.json');
  write('desktop-widgets/windows.manifest');
  await assert.rejects(check, /desktop-widgets\.exe/);
  write('desktop-widgets/bin/desktop-widgets.exe');
  const capture = builder.win.extraResources.find((item) => item.to === 'screenshot-native');
  assert.ok(capture.from.endsWith(path.join('resources', 'screenshot-native')));
  assert.deepEqual(capture.filter, [
    'guyantools.plugin.json',
    'THIRD_PARTY_NOTICES.md',
    'bin/screenshot-native.exe',
  ]);
  await assert.rejects(check, /screenshot-native[\\/]guyantools\.plugin\.json/);
  write('screenshot-native/guyantools.plugin.json');
  await assert.rejects(check, /THIRD_PARTY_NOTICES/);
  write('screenshot-native/THIRD_PARTY_NOTICES.md');
  await assert.rejects(check, /screenshot-native\.exe/);
  write('screenshot-native/bin/screenshot-native.exe');
  fs.writeFileSync(path.join(appOutDir, 'GuYanTools.exe'), windowsBinary(0x8664));
  assert.doesNotMatch(JSON.stringify(builder), /native-plugins/);
  await check();
  await assert.rejects(() => check(Arch.arm64), /Expected a Windows arm64 binary/);
  write(
    'arbitrary/third-party/guyantools.plugin.json',
    JSON.stringify({ contributes: { desktopWidgets: [{ id: 'example', render: 'card' }] } })
  );
  await assert.rejects(check, /Desktop plugins must be distributed separately/);
  write('arbitrary/third-party/guyantools.plugin.json');
  write('desktop-plugins/legacy.zip');
  await assert.rejects(check, /Unexpected bundled plugin directory/);
});

test('Windows ARM64 packaging isolates native outputs from the x64 build', (t) => {
  if (process.platform !== 'win32') return t.skip('Windows packaging');
  const { execFileSync } = require('node:child_process');
  const result = execFileSync(
    process.execPath,
    [
      '-e',
      `const builder = require('./desktop/electron-builder.config.cjs');
       const { tasks } = require('./scripts/desktop-build.cjs').buildPlan('dist');
       console.log(JSON.stringify({
         arch: builder.win.target[0].arch,
         channel: builder.publish[0].channel,
         filter: builder.files.find(f => f.to === 'node_modules/@guyantools/core').filter,
         inputs: builder.win.extraResources.map(r => r.from),
         outputs: tasks.filter(t => t.context === 'arm64').flatMap(t => t.outputDirs),
         output: builder.directories.output,
       }));`,
    ],
    {
      cwd: path.resolve(__dirname, '..'),
      env: { ...process.env, CARGO_BUILD_TARGET: 'aarch64-pc-windows-msvc' },
      encoding: 'utf8',
    }
  );
  const { arch, channel, filter, inputs, outputs, output } = JSON.parse(result);
  assert.deepEqual(arch, ['arm64']);
  assert.equal(channel, 'latest-arm64');
  assert.deepEqual(
    filter.filter((name) => name.endsWith('.node')),
    ['multi-platform-core.win32-arm64-msvc.node']
  );
  assert.equal(output, 'out/v${version}/arm64');
  assert.equal(outputs.length, 2);
  for (const dir of outputs) {
    assert.ok(dir.startsWith('desktop/.vite/package/win32-arm64/'));
    assert.ok(inputs.includes(path.resolve(__dirname, '..', dir)));
  }
  assert.ok(inputs.every((input) => input.includes(path.join('.vite', 'package', 'win32-arm64'))));
});

test('Windows releases require two complete installer and update file sets', (t) => {
  const { windowsArtifacts } = require('../desktop/scripts/publish-win.cjs');
  const { root } = createWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const arm = path.join(root, 'v1.2.3', 'arm64');
  fs.mkdirSync(arm, { recursive: true });
  for (const [dir, arch] of [
    [root, 'x64'],
    [arm, 'arm64'],
  ]) {
    const exe = `GuYanTools-1.2.3-setup-${arch}.exe`;
    for (const file of [exe, exe + '.blockmap', 'latest.yml'])
      fs.writeFileSync(path.join(dir, file), 'fixture');
  }
  assert.throws(() => windowsArtifacts(root, '1.2.3'), /latest-arm64\.yml/);
  fs.writeFileSync(path.join(arm, 'latest-arm64.yml'), 'fixture');
  const files = windowsArtifacts(root, '1.2.3');
  assert.equal(files.length, 6);
  assert.equal(new Set(files.map(({ file }) => path.basename(file))).size, 6);
  assert.deepEqual(
    files.filter(({ file }) => file.endsWith('.yml')),
    [
      { file: path.join(root, 'latest.yml'), arch: 'x64' },
      { file: path.join(arm, 'latest-arm64.yml'), arch: 'arm64' },
    ]
  );
});

test('ARM64 packaging validates the actual architecture of each executable and runtime', async (t) => {
  const { Arch } = require('electron-builder');
  const { afterPack, arm64RuntimeFiles } = require('../desktop/scripts/electron-builder-hooks.cjs');
  const { builtinApps } = require('./stage-builtin-native.cjs');
  const { root: appOutDir } = createWorkspace();
  t.after(() => fs.rmSync(appOutDir, { recursive: true }));
  const check = () => afterPack({ appOutDir, electronPlatformName: 'win32', arch: Arch.arm64 });
  const write = (name, content) => {
    const file = path.join(appOutDir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  const binaries = [
    'GuYanTools.exe',
    'resources/guyantools-terminal-broker.exe',
    'resources/app.asar.unpacked/node_modules/@guyantools/core/multi-platform-core.win32-arm64-msvc.node',
    ...arm64RuntimeFiles,
  ];
  for (const [name, { files, entry }] of Object.entries(builtinApps)) {
    for (const file of files) write(`resources/${name}/${file}`, '{}');
    binaries.push(`resources/${name}/${entry}`);
  }
  for (const file of binaries) write(file, windowsBinary(0xaa64));
  await check();
  for (const file of binaries) {
    write(file, windowsBinary(0x8664));
    await assert.rejects(check, /Expected a Windows arm64 binary/);
    write(file, windowsBinary(0xaa64));
  }
});

test('bundled OCR models, dictionaries and Windows runtimes match their manifest', () => {
  const { createHash } = require('node:crypto');
  const root = path.resolve(__dirname, '../native_apps/apps/screenshot-native/models/ocr');
  const { models } = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  for (const dir of ['det', 'rec-tiny', 'rec']) {
    for (const extension of ['onnx', 'yml']) {
      const file = dir + '/inference.' + extension;
      const entry = models.find((model) => model.path === file);
      assert.ok(entry, file);
      const source = fs.readFileSync(path.join(root, file));
      // Git may check text files out with CRLF on Windows.
      const bytes =
        extension === 'yml'
          ? Buffer.from(source.toString('utf8').replaceAll('\r\n', '\n'))
          : source;
      assert.equal(bytes.length, entry.bytes, file);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256, file);
    }
  }
  for (const [arch, machine] of [
    ['arm64', 0xaa64],
    ['x64', 0x8664],
  ]) {
    const runtime = models.find((model) => model.id === 'onnxruntime-win-' + arch);
    const bytes = fs.readFileSync(path.join(root, runtime.path));
    assert.equal(bytes.length, runtime.bytes);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), runtime.sha256);
    assert.equal(bytes.readUInt16LE(bytes.readUInt32LE(0x3c) + 4), machine);
  }
});

test('resolveLaunchPlan enables on-demand network inspection on default launch and strips build-only flags', () => {
  const plan = resolveLaunchPlan(['--force', '--with-plugin-builds', '--no-start']);
  assert.deepEqual(plan, {
    forgeArgs: ['--', '--experimental-network-inspection'],
    envOverrides: {},
    inspect: {
      enabled: false,
      brk: false,
      target: '127.0.0.1:9229',
      workers: false,
    },
  });
});

test('resolveLaunchPlan configures inspect and inspect-brk with network inspection and source maps', () => {
  const defaultPlan = resolveLaunchPlan(['--inspect']);
  assert.deepEqual(defaultPlan, {
    forgeArgs: ['--', '--inspect', '--experimental-network-inspection', '--enable-source-maps'],
    envOverrides: {
      GUYANTOOLS_DEV_INSPECT: '1',
      GUYANTOOLS_DEV_INSPECT_WORKERS: '1',
    },
    inspect: {
      enabled: true,
      brk: false,
      target: '127.0.0.1:9229',
      workers: true,
    },
  });

  const customPlan = resolveLaunchPlan(['--inspect=9235']);
  assert.deepEqual(customPlan, {
    forgeArgs: ['--', '--inspect=9235', '--experimental-network-inspection', '--enable-source-maps'],
    envOverrides: {
      GUYANTOOLS_DEV_INSPECT: '1',
      GUYANTOOLS_DEV_INSPECT_WORKERS: '1',
    },
    inspect: {
      enabled: true,
      brk: false,
      target: '127.0.0.1:9235',
      workers: true,
    },
  });

  const brkPlan = resolveLaunchPlan(['--inspect-brk']);
  assert.deepEqual(brkPlan, {
    forgeArgs: ['--', '--inspect-brk', '--experimental-network-inspection', '--enable-source-maps'],
    envOverrides: {
      GUYANTOOLS_DEV_INSPECT: '1',
      GUYANTOOLS_DEV_INSPECT_WORKERS: '1',
    },
    inspect: {
      enabled: true,
      brk: true,
      target: '127.0.0.1:9229',
      workers: true,
    },
  });

  const brkCustomPlan = resolveLaunchPlan(['--inspect-brk=9236']);
  assert.deepEqual(brkCustomPlan, {
    forgeArgs: [
      '--',
      '--inspect-brk=9236',
      '--experimental-network-inspection',
      '--enable-source-maps',
    ],
    envOverrides: {
      GUYANTOOLS_DEV_INSPECT: '1',
      GUYANTOOLS_DEV_INSPECT_WORKERS: '1',
    },
    inspect: {
      enabled: true,
      brk: true,
      target: '127.0.0.1:9236',
      workers: true,
    },
  });
});

test('resolveLaunchPlan supports disabling worker inspection and merges Forge and Electron args', () => {
  const noWorkers = resolveLaunchPlan(['--inspect', '--no-inspect-workers']);
  assert.equal(noWorkers.inspect.workers, false);
  assert.equal(noWorkers.envOverrides.GUYANTOOLS_DEV_INSPECT_WORKERS, '0');

  const merged = resolveLaunchPlan([
    '--enable-logging',
    '--inspect=127.0.0.1:9240',
    '--force',
    '--',
    '--custom-flag',
    '--enable-source-maps',
  ]);
  assert.deepEqual(merged.forgeArgs, [
    '--enable-logging',
    '--',
    '--custom-flag',
    '--enable-source-maps',
    '--inspect=127.0.0.1:9240',
    '--experimental-network-inspection',
  ]);
  assert.equal(merged.forgeArgs.filter((arg) => arg === '--').length, 1);
  assert.equal(merged.inspect.target, '127.0.0.1:9240');
});

test('resolveLaunchPlan rejects invalid inspect targets', () => {
  assert.throws(() => resolveLaunchPlan(['--inspect=abc']), /Invalid --inspect target/);
  assert.throws(() => resolveLaunchPlan(['--inspect=99999']), /Invalid --inspect target/);
  assert.throws(() => resolveLaunchPlan(['--inspect-brk=0']), /Invalid --inspect-brk target/);
  assert.throws(
    () => resolveLaunchPlan(['--inspect=127.0.0.1:70000']),
    /Invalid --inspect target/
  );
});
