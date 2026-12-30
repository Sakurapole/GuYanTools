const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const stateFile = path.join(root, '.cache', 'guyantools-start-desktop.json');
const stateVersion = 2;
const ignored = new Set([
  '.git',
  '.cache',
  '.stencil',
  '.vite',
  'coverage',
  'dist',
  'node_modules',
  'target',
  '__pycache__',
]);

function collectFiles(workspace, relative, outputs = false) {
  const files = [];
  function visit(name) {
    const full = path.resolve(workspace, name);
    const stat = fs.statSync(full, { throwIfNoEntry: false });
    if (!stat) return;
    if (stat.isFile()) {
      files.push(name);
      return;
    }
    for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || (!outputs && ignored.has(entry.name))) continue;
      visit(path.join(name, entry.name));
    }
  }
  visit(relative);
  return files.sort();
}

function digest(workspace, files, binaryMetadata = false) {
  const hash = crypto.createHash('sha256');
  for (const name of files) {
    const file = path.resolve(workspace, name);
    const stat = fs.statSync(file);
    hash.update(JSON.stringify([name, stat.size]));
    if (binaryMetadata && /\.(node|exe)$/i.test(name)) hash.update(String(stat.mtimeMs));
    else hash.update(fs.readFileSync(file));
  }
  return hash.digest('hex');
}

function fingerprintTask(task, workspace, dependencies = []) {
  const files = task.inputPaths.flatMap((p) => collectFiles(workspace, p));
  const inputs = [
    process.platform,
    process.arch,
    process.version,
    task.id,
    task.commands,
    task.context,
    dependencies,
    digest(workspace, files),
  ];
  return crypto.createHash('sha256').update(JSON.stringify(inputs)).digest('hex');
}

function outputExists(workspace, file) {
  if (!file.includes('*'))
    return fs.statSync(path.resolve(workspace, file), { throwIfNoEntry: false })?.isFile() ?? false;
  const dir = path.resolve(workspace, path.dirname(file));
  const pattern = path
    .basename(file)
    .replace(/[.+^$(){}|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  const regex = new RegExp('^' + pattern + '$', 'i');
  return fs.existsSync(dir) && fs.readdirSync(dir).some((name) => regex.test(name));
}

function outputSignature(task, workspace) {
  if (!task.outputPaths.every((p) => outputExists(workspace, p))) return null;
  // Stencil tests can remove custom elements without touching the loader.
  const files = [
    ...task.outputPaths.filter((p) => !p.includes('*')),
    ...(task.outputDirs || []).flatMap((p) => collectFiles(workspace, p, true)),
  ];
  return digest(workspace, files, true);
}

function readState(file) {
  try {
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (state?.version === stateVersion && state.tasks && typeof state.tasks === 'object')
      return state;
  } catch {
    // Missing or incomplete state means a cold build.
  }
  return { version: stateVersion, tasks: {} };
}

function writeState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const pending = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(pending, JSON.stringify(state, null, 2) + '\n');
  // Windows can briefly hold the previous state open. Keep replacement atomic
  // and synchronous so parallel build completions cannot publish older state.
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(pending, file);
      return;
    } catch (error) {
      if (
        process.platform !== 'win32' ||
        !['EPERM', 'EACCES', 'EBUSY'].includes(error.code) ||
        attempt >= 5
      ) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * (attempt + 1));
    }
  }
}

async function runBuildTasks({
  root: workspace = root,
  stateFile: file = stateFile,
  tasks,
  targets = tasks.map((t) => t.id),
  execute = executeTask,
  log = console.log,
  force = false,
}) {
  const state = readState(file);
  const index = new Map(tasks.map((t) => [t.id, t]));
  const running = new Map();
  const timings = new Map();
  const built = [];
  const skipped = [];

  function schedule(id, ancestors = []) {
    if (ancestors.includes(id)) throw new Error('Cyclic build dependency: ' + id);
    if (running.has(id)) return running.get(id);
    const task = index.get(id);
    if (!task) throw new Error('Unknown build task: ' + id);
    const deps = [...(task.deps || []), ...(task.after || [])].map((dep) =>
      schedule(dep, [...ancestors, id])
    );
    const work = Promise.all(deps).then(async (keys) => {
      const started = performance.now();
      const cached = task.cache !== false;
      const key = cached && fingerprintTask(task, workspace, keys.slice(0, task.deps?.length || 0));
      const previous = state.tasks[id];
      if (
        cached &&
        !force &&
        !task.always &&
        previous?.key === key &&
        previous.outputs &&
        previous.outputs === outputSignature(task, workspace)
      ) {
        skipped.push(id);
        timings.set(id, { id, cached: true, ms: performance.now() - started });
        log('[build] skip ' + id);
        return key;
      }
      if (previous) {
        delete state.tasks[id];
        writeState(file, state);
      }
      log('[build] run ' + id);
      await execute(task);
      built.push(id);
      if (cached) {
        const outputs = outputSignature(task, workspace);
        if (!outputs) throw new Error('BUILD_OUTPUT_MISSING: ' + id);
        state.tasks[id] = { key, outputs };
        writeState(file, state);
      }
      const ms = performance.now() - started;
      timings.set(id, { id, cached: false, ms });
      log('[build] done ' + id + ' ' + Math.round(ms) + 'ms');
      return key;
    });
    running.set(id, work);
    return work;
  }
  targets.forEach((id) => schedule(id));
  // Allow sibling writers to finish before returning a failure to the next command.
  const results = await Promise.allSettled(running.values());
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
  // Dependency order stays stable even when parallel tasks finish in different orders.
  return { built, skipped, timings: Array.from(running.keys(), (id) => timings.get(id)) };
}

function runCommand(program, args, cwd = root, env = process.env) {
  if (
    program === 'pnpm' &&
    process.env.npm_execpath &&
    /pnpm\.[cm]?js$/i.test(process.env.npm_execpath)
  ) {
    args = [process.env.npm_execpath, ...args];
    program = process.execPath;
  }
  const useCmd = program === 'pnpm' && process.platform === 'win32';
  if (useCmd && !args.every((arg) => /^[\w:./@-]+$/.test(arg)))
    throw new Error('Unsupported pnpm argument');
  return new Promise((resolve, reject) => {
    const child = spawn(
      useCmd ? 'cmd.exe' : program,
      useCmd ? ['/d', '/c', 'pnpm', ...args] : args,
      { cwd, env, stdio: 'inherit', windowsHide: true }
    );
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(program + ' ' + args.join(' ') + ' failed (' + (signal || code) + ')'));
    });
  });
}

async function executeTask(task) {
  for (const [program, args, cwd] of task.commands) await runCommand(program, args, cwd);
}

function validateInspectTarget(value, flag) {
  if (/^\d{1,5}$/.test(value)) {
    const port = Number(value);
    if (port >= 1 && port <= 65535) return value;
  } else {
    const hostPortMatch = /^([\w.-]+):(\d{1,5})$/.exec(value);
    if (hostPortMatch) {
      const port = Number(hostPortMatch[2]);
      if (port >= 1 && port <= 65535) return value;
    }
  }
  throw new Error(`Invalid ${flag} target: ${value}. Expected <port> or <host>:<port> (1-65535).`);
}

function appendUnique(target, items) {
  for (const item of items) {
    if (!target.includes(item)) target.push(item);
  }
}

function resolveLaunchPlan(args) {
  const doubleDashIndex = args.indexOf('--');
  const beforeDash = doubleDashIndex === -1 ? args : args.slice(0, doubleDashIndex);
  const electronArgs = doubleDashIndex === -1 ? [] : args.slice(doubleDashIndex + 1);
  const forgeOptions = [];

  let inspectEnabled = false;
  let inspectBrk = false;
  let inspectValue;
  let inspectWorkers = true;

  for (const arg of beforeDash) {
    if (arg === '--force' || arg === '--with-plugin-builds' || arg === '--no-start') {
      continue;
    }
    if (arg === '--no-inspect-workers') {
      inspectWorkers = false;
      continue;
    }
    if (arg === '--inspect') {
      inspectEnabled = true;
      inspectBrk = false;
      inspectValue = undefined;
      continue;
    }
    if (arg.startsWith('--inspect=')) {
      const value = arg.slice('--inspect='.length);
      inspectEnabled = true;
      inspectBrk = false;
      inspectValue = validateInspectTarget(value, '--inspect');
      continue;
    }
    if (arg === '--inspect-brk') {
      inspectEnabled = true;
      inspectBrk = true;
      inspectValue = undefined;
      continue;
    }
    if (arg.startsWith('--inspect-brk=')) {
      const value = arg.slice('--inspect-brk='.length);
      inspectEnabled = true;
      inspectBrk = true;
      inspectValue = validateInspectTarget(value, '--inspect-brk');
      continue;
    }
    forgeOptions.push(arg);
  }

  const finalElectronArgs = [...electronArgs];
  const workers = inspectEnabled && inspectWorkers;
  const target = inspectValue
    ? inspectValue.includes(':')
      ? inspectValue
      : `127.0.0.1:${inspectValue}`
    : '127.0.0.1:9229';

  if (inspectEnabled) {
    const inspectFlag = `${inspectBrk ? '--inspect-brk' : '--inspect'}${
      inspectValue ? `=${inspectValue}` : ''
    }`;
    const debugArgs = [inspectFlag, '--experimental-network-inspection', '--enable-source-maps'];
    appendUnique(finalElectronArgs, debugArgs);
  } else {
    // Allow on-demand Inspector window in regular dev runs to capture fetch/http/https requests.
    appendUnique(finalElectronArgs, ['--experimental-network-inspection']);
  }

  const forgeArgs =
    finalElectronArgs.length > 0 ? [...forgeOptions, '--', ...finalElectronArgs] : forgeOptions;
  const envOverrides = inspectEnabled
    ? {
        GUYANTOOLS_DEV_INSPECT: '1',
        GUYANTOOLS_DEV_INSPECT_WORKERS: workers ? '1' : '0',
      }
    : {};

  return {
    forgeArgs,
    envOverrides,
    inspect: {
      enabled: inspectEnabled,
      brk: inspectBrk,
      target,
      workers,
    },
  };
}

function resolveElectronForgeCli() {
  const pkgPath = require.resolve('@electron-forge/cli/package.json', {
    paths: [path.join(root, 'desktop'), root],
  });
  return path.join(path.dirname(pkgPath), 'dist', 'electron-forge.js');
}

async function start(args) {
  const startedAt = Date.now();
  const { prepare } = require('./desktop-build.cjs');
  const { timings } = await prepare('dev', args);
  if (args.includes('--no-start')) return;
  const { forgeArgs, envOverrides, inspect } = resolveLaunchPlan(args);
  if (inspect.enabled) {
    console.log(
      [
        '[dev-inspector] 已启用开发态 Node Inspector（含网络请求与 Source Map）。',
        `[dev-inspector] 请在 Chrome 打开 chrome://inspect -> 点击 "Open dedicated DevTools for Node" 或 Remote Target 下的 inspect。`,
        `[dev-inspector] 主进程目标: ${inspect.target}${inspect.brk ? ' (启动时断点暂停)' : ''}`,
        inspect.workers
          ? '[dev-inspector] Worker 端口: 127.0.0.1:9230 (Sync), 127.0.0.1:9231+ (Plugin)'
          : '[dev-inspector] Worker Inspector 已关闭 (--no-inspect-workers)',
      ].join('\n')
    );
  }
  const env = {
    ...process.env,
    ...envOverrides,
    GUYANTOOLS_DEV_START: JSON.stringify({ startedAt, forgeAt: Date.now(), timings }),
  };
  if (
    process.platform === 'win32' &&
    !process.env.npm_execpath &&
    forgeArgs.some((arg) => arg.includes('='))
  ) {
    const forgeCli = resolveElectronForgeCli();
    await runCommand(process.execPath, [forgeCli, 'start', ...forgeArgs], path.join(root, 'desktop'), env);
    return;
  }
  await runCommand(
    'pnpm',
    ['--dir', 'desktop', 'exec', 'electron-forge', 'start', ...forgeArgs],
    root,
    env
  );
}

module.exports = { runBuildTasks, runCommand, fingerprintTask, outputExists, resolveLaunchPlan };

if (require.main === module) {
  start(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
