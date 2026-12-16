const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { outputExists, runBuildTasks, tasks } = require('./start-desktop-incremental.cjs');
const { plugins } = require('../desktop/resources/native-plugins/catalog.json');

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

test('builds on first run and skips when inputs and outputs are unchanged', () => {
  const { root, stateFile } = createWorkspace();
  const calls = [];
  const execute = (task) => {
    calls.push(task.id);
    writeOutput(root);
  };

  const first = runBuildTasks({ root, stateFile, tasks: [createTask()], execute, log() {} });
  const second = runBuildTasks({ root, stateFile, tasks: [createTask()], execute, log() {} });

  assert.deepEqual(first.built, ['sample']);
  assert.deepEqual(second.skipped, ['sample']);
  assert.deepEqual(calls, ['sample']);
});

test('rebuilds only the task whose input fingerprint changed', () => {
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

  runBuildTasks({ root, stateFile, tasks: [firstTask, secondTask], execute, log() {} });
  fs.writeFileSync(path.join(root, 'src', 'input.ts'), 'changed');
  const result = runBuildTasks({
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

test('rebuilds when a required output is missing', () => {
  const { root, stateFile } = createWorkspace();
  const calls = [];
  const execute = (task) => {
    calls.push(task.id);
    writeOutput(root);
  };

  runBuildTasks({ root, stateFile, tasks: [createTask()], execute, log() {} });
  fs.rmSync(path.join(root, 'dist', 'index.js'));
  const result = runBuildTasks({ root, stateFile, tasks: [createTask()], execute, log() {} });

  assert.deepEqual(result.built, ['sample']);
  assert.deepEqual(calls, ['sample', 'sample']);
});

test('incremental startup requires every catalog app and tracks its source and manifest', () => {
  const { root, stateFile } = createWorkspace();
  const task = tasks.find(({ id }) => id === 'native-apps');
  assert.deepEqual(task.commands, [['pnpm', ['--dir', 'desktop', 'run', 'build:native-apps:debug']]]);
  const write = (file) => {
    const dest = path.join(root, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, 'test');
  };
  const run = () =>
    runBuildTasks({
      root,
      stateFile,
      tasks: [task],
      log() {},
      execute: () => task.outputPaths.forEach(write),
    });

  assert.deepEqual(run().built, [task.id]);
  assert.deepEqual(run().skipped, [task.id]);
  for (const { app, id } of plugins) {
    const resource = `desktop/resources/native-plugins/${id}`;
    fs.rmSync(path.join(root, resource, 'bin', app + '.exe'));
    assert.deepEqual(run().built, [task.id]);
    write(`native_apps/apps/${app}/src/main.rs`);
    assert.deepEqual(run().built, [task.id]);
    write(`${resource}/guyantools.plugin.json`);
    assert.deepEqual(run().built, [task.id]);
  }
  write('native_apps/crates/app-sdk/src/lib.rs');
  assert.deepEqual(run().built, [task.id]);
  assert.deepEqual(run().skipped, [task.id]);
});

test('recognizes wildcard output paths', () => {
  const { root } = createWorkspace();
  const output = path.join(root, 'native', 'artifact.node');
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, 'native');

  assert.equal(outputExists(root, 'native/*.node'), true);
  assert.equal(outputExists(root, 'native/*.dll'), false);
});

test('does not persist a successful fingerprint when a build fails', () => {
  const { root, stateFile } = createWorkspace();

  assert.throws(
    () =>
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
