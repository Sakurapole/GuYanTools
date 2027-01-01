// Use the desktop ZIP installer and native pipe implementation. No changes to an installed app.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import ts from 'typescript';
import { validatePlugin } from '../../../packages/plugin-cli/dist/index.js';
import { inspectPackage } from '../../../scripts/marketplace/package.mjs';
import { unpackPluginZip } from '../../../desktop/src/main/plugin-host/zip_installer.ts';

const root = path.resolve(import.meta.dirname, '..');
const pin = JSON.parse(
  await fs.readFile(path.join(process.env.GT_LINK_CANDIDATE ?? root, 'upstream.lock.json'), 'utf8')
);
const current = JSON.parse(
  await fs.readFile(
    path.join(process.env.GT_LINK_CANDIDATE ?? path.join(root, 'build'), 'current.json'),
    'utf8'
  )
);
assert(current.sha256, 'Run pack first');
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'gt-ld-'));

async function hostTransport() {
  for (const name of ['protocol', 'local_endpoint']) {
    const file = path.join(root, '../../desktop/src/main/native-runtime', name + '.ts');
    const { outputText } = ts.transpileModule(await fs.readFile(file, 'utf8'), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        esModuleInterop: true,
      },
    });
    await fs.writeFile(path.join(temp, name + '.js'), outputText);
  }
  return import(pathToFileURL(path.join(temp, 'local_endpoint.js')).href);
}

async function exercise(dir, manifest, unrestricted, run) {
  const { LocalEndpoint } = await hostTransport();
  const info = { pluginId: manifest.id, generation: 1, tokensVersion: '1.0.0' };
  const pending = new Map();
  let seq = 0;
  const ready = Promise.withResolvers();
  const endpoint = new LocalEndpoint({
    ...info,
    onAuthenticated: () => ready.resolve(),
    onMessage(message) {
      if (message.type === 'request') {
        assert.equal(message.channel, 'runtime.host.network.is-unrestricted');
        endpoint.send({
          version: 1,
          type: 'response',
          id: message.id,
          ok: true,
          payload: unrestricted,
        });
      } else if (message.type === 'response') {
        pending.get(message.id)?.resolve(message);
      } else {
        assert.equal(message.channel, 'link.changed');
      }
    },
  });
  const connection = await endpoint.start();
  const bin = manifest.nativeCore.artifacts['win32-x64-msvc'].path;
  const child = spawn(path.join(dir, bin), [], {
    cwd: dir,
    windowsHide: true,
    env: {
      SystemRoot: process.env.SystemRoot,
      WINDIR: process.env.WINDIR,
      PATH: process.env.PATH,
      TEMP: temp,
      TMP: temp,
      USERPROFILE: temp,
      APPDATA: temp,
      LOCALAPPDATA: temp,
      QT_QPA_PLATFORM: 'offscreen',
    },
    stdio: ['pipe', 'ignore', 'inherit'],
  });
  const exit = once(child, 'exit');
  child.stdin.end(JSON.stringify({ version: 1, ...info, ...connection }));
  async function call(method, payload = {}) {
    const id = String(++seq);
    const response = Promise.withResolvers();
    pending.set(id, response);
    const timer = setTimeout(() => response.reject(Error('Timeout: ' + method)), 30000);
    try {
      endpoint.send({
        version: 1,
        type: 'request',
        id,
        channel: 'native-core:link.' + method,
        payload,
      });
      return await response.promise;
    } finally {
      clearTimeout(timer);
      pending.delete(id);
    }
  }
  const timeout = setTimeout(() => ready.reject(Error('Handshake timeout')), 10000);
  try {
    await ready.promise;
    await run(call);
  } finally {
    clearTimeout(timeout);
    await endpoint.close();
    const kill = setTimeout(() => child.kill(), 14000);
    const [code] = await exit;
    clearTimeout(kill);
    assert.equal(code, 0);
  }
}

async function fixture(dir, call) {
  const ffmpeg = path.join(dir, 'dist/assets/engine/ffmpeg/ffmpeg.exe');
  const sample = path.join(temp, 'fixture.mp4');
  execFileSync(
    ffmpeg,
    [
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:s=320x180:r=5:d=2',
      '-an',
      '-c:v',
      'mpeg4',
      sample,
    ],
    { windowsHide: true }
  );
  const bytes = await fs.readFile(sample);
  const padding = Buffer.alloc(4 * 1024 * 1024);
  padding.writeUInt32BE(padding.length);
  padding.write('free', 4); // Valid optional MP4 padding, no external media.
  const large = Buffer.concat([bytes, padding]);
  const host = createServer((req, res) => {
    const body = req.url === '/fixture.mp4' ? bytes : large;
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    let start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(body.length, Number(range[2]) + 1) : body.length;
    if (start >= end) return res.writeHead(416).end();
    res.writeHead(range ? 206 : 200, {
      'Content-Type': 'video/mp4',
      'Content-Length': end - start,
      'Accept-Ranges': 'bytes',
      ...(range && { 'Content-Range': 'bytes ' + start + '-' + (end - 1) + '/' + body.length }),
    });
    if (req.method === 'HEAD') return res.end();
    const timer = setInterval(() => {
      const chunk = body.subarray(start, Math.min(end, start + 32768));
      res.write(chunk);
      start += chunk.length;
      if (start === end) {
        clearInterval(timer);
        res.end();
      }
    }, 32);
    res.once('close', () => clearInterval(timer));
  });
  host.listen(0, '127.0.0.1');
  await once(host, 'listening');
  const action = async (...args) => {
    const reply = await call(...args);
    assert.equal(reply.ok, true, JSON.stringify(reply.error));
    return reply.payload;
  };
  async function waitFor(view, predicate) {
    const deadline = Date.now() + 30000;
    while (true) {
      const state = await action('state', { view });
      assert.equal(state.running, true);
      assert(!JSON.stringify(state).includes('127.0.0.1'));
      if (predicate(state)) return state;
      if (Date.now() > deadline) assert.fail(JSON.stringify(state));
      await delay(250);
    }
  }
  try {
    assert.deepEqual(await action('state'), { running: false });
    assert.equal((await call('not-allowed')).error.code, 'INVALID_INPUT');
    assert.equal(
      (await call('directory', { directoryGrantId: 'unresolved' })).error.code,
      'INVALID_INPUT'
    );
    const out = path.join(temp, '下载');
    await fs.mkdir(out);
    await action('directory', { directory_path: out });
    const start = await waitFor('results', (s) => s.pan === 'ready');
    assert.equal(start.version, pin.version);
    assert(start.ffmpeg && !start.visible);
    const url = 'http://127.0.0.1:' + host.address().port + '/fixture.mp4';
    const submitted = await action('submit', { text: '分享 ' + url + '\n' + url });
    assert.equal(submitted.added, 1);
    const {
      items: [row],
    } = await waitFor('results', (s) => s.items[0]?.options.length);
    const choice = row.options[0];
    assert.equal(
      (await call('result', { action: 'select', id: row.id, index: choice.index, title: 'stale' }))
        .ok,
      false
    );
    await action('result', { action: 'select', id: row.id, ...choice });
    await action('result', { action: 'download', id: row.id, ...choice });
    await waitFor('tasks', (s) => s.items[0]?.state === 'done');
    const files = (await fs.readdir(out, { recursive: true })).filter((x) => x.endsWith('.mp4'));
    assert.equal(files.length, 1);
    assert.deepEqual(await fs.readFile(path.join(out, files[0])), bytes);
    for (const name of ['resume', 'cancel']) {
      await action('submit', { text: url.replace('fixture', name) });
      const ready = await waitFor('results', (s) =>
        s.items.some((r) => r.title === name && r.options.length)
      );
      const selected = ready.items.find((r) => r.title === name);
      await action('result', { action: 'download', id: selected.id, ...selected.options[0] });
      const running = await waitFor('tasks', (s) =>
        s.items.some((t) => t.title === name && t.state === 'running' && t.done > 0)
      );
      const { id } = running.items.find((t) => t.title === name);
      const changed = (state) =>
        waitFor('tasks', (s) => s.items.some((t) => t.id === id && t.state === state));
      if (name === 'resume') {
        await action('task', { action: 'pause', id });
        await changed('paused');
        await action('task', { action: 'resume', id });
        await changed('done');
        const saved = (await fs.readdir(out, { recursive: true })).find((n) =>
          n.endsWith('resume.mp4')
        );
        assert(saved);
        assert.deepEqual(await fs.readFile(path.join(out, saved)), large);
      } else {
        await action('task', { action: 'cancel', id });
        await changed('canceled');
        assert(!(await fs.readdir(out, { recursive: true })).some((n) => n.endsWith('cancel.mp4')));
      }
    }
    console.log('Paused, resumed and cancelled real HTTP transfers');
    await action('open', { target: 'tasks' });
    assert.equal((await action('state')).visible, true);
    console.log('Verified packaged engine', start.version, 'and local MP4', bytes.length, 'bytes');
  } finally {
    host.closeAllConnections();
    host.close();
  }
}

try {
  const file = path.join(root, 'build', current.directory, 'link-downloader.zip');
  const unpacked = await unpackPluginZip(file, temp, current.sha256);
  const manifest = await validatePlugin(unpacked.root);
  assert.equal(manifest.id, 'guyantools.link-downloader');
  const entries = await inspectPackage(unpacked.root, ['win32-x64']);
  for (const zip of ['adapter', 'upstream', 'sdk'])
    assert(entries.includes('dist/assets/' + zip + '.zip'));
  const assets = path.join(unpacked.root, 'dist/assets');
  const embedded = execFileSync(
    path.join(process.env.SystemRoot, 'System32/tar.exe'),
    ['-xOf', path.join(assets, 'adapter.zip'), 'upstream.lock.json'],
    { encoding: 'utf8', windowsHide: true }
  );
  assert.deepEqual(JSON.parse(embedded), pin);
  const stamp = await fs.readFile(path.join(assets, 'engine/_internal/build-info.txt'), 'utf8');
  assert.equal(stamp, 'GuYanTools ' + pin.commit);
  await exercise(unpacked.root, manifest, false, async (call) => {
    const result = await call('state', { start: true });
    assert.equal(result.error.code, 'LINK_NETWORK_REQUIRED');
  });
  await exercise(unpacked.root, manifest, true, (call) => fixture(unpacked.root, call));
  await fs.writeFile(path.join(unpacked.root, 'dist/assets/engine/unexpected.dll'), 'test', {
    flag: 'wx',
  });
  await exercise(unpacked.root, manifest, true, async (call) => {
    const result = await call('state', { start: true });
    assert.equal(result.error.code, 'LINK_ENGINE_INVALID');
  });
  console.log('ZIP integrity, permission denial, lifecycle and tamper checks passed');
} finally {
  if (path.dirname(temp) === os.tmpdir() && /^gt-ld-[\w-]{6}$/.test(path.basename(temp)))
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 });
}
