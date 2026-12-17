/* eslint-disable @typescript-eslint/no-require-imports -- Shared Node/Electron CommonJS entry. */
// Run with Node against an already integrated desktop build:
// node desktop/test/plugin-platform/media-playback-electron.cjs
// The shell mutes physical output. The real platform decoder, clock, SDK and IPC are exercised.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launch, start } = require('./benchmark-shell.cjs');

const group = 'media-playback';
if (!process.versions.electron) {
  launch(__filename, group, '');
  console.log('MEDIA_PLAYBACK PASS: isolated shell exited and temporary profile removed');
  return;
}

const electron = require('electron');
const { app, dialog, webContents } = electron;
const profile = process.env.GT_BENCH_ROOT;
const audioOrigin = 'https://platform-audio.invalid/';
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const write = (file, data) => fs.writeFileSync(file, data, { flag: 'wx' });

// This function is serialized as a standalone ES module. No host references, imports or HTML.
async function activate(api, context, signal) {
  if (
    typeof WorkerGlobalScope === 'undefined' ||
    !(self instanceof WorkerGlobalScope) ||
    typeof document !== 'undefined'
  )
    throw Error('Expected a pooled Web Worker');
  const { pluginId } = context;
  const source = { kind: 'asset', id: 'asset:dist/assets/tone.wav' };
  let player, off, grant;
  const events = [];
  const result = (data) => ({ pluginId, ...data });
  signal.addEventListener('abort', () => off?.(), { once: true });
  await api.commands.register(pluginId + '.probe', async ({ action, value }) => {
    signal.throwIfAborted();
    if (action === 'denied') {
      // Do not accept a generic command failure as evidence of permission enforcement.
      if (context.permissions.includes('media.playback')) throw Error('Unexpected permission');
      let unexpected;
      try {
        unexpected = await api.media.createPlayer({ source });
      } catch {
        return result({ denied: true });
      }
      await unexpected.dispose();
      return result({ denied: false });
    }
    if (action === 'invalid') {
      let unexpected;
      try {
        unexpected = await api.media.createPlayer({ source: value });
      } catch {
        return result({ rejected: true });
      }
      await unexpected.dispose();
      return result({ rejected: false });
    }
    if (action === 'create') {
      if (player) throw Error('Duplicate player');
      player = await api.media.createPlayer({ source, volume: 0.65, muted: false });
      events.length = 0;
      off = player.onStateChanged((state) => {
        events.push(state);
        if (events.length > 24) events.shift();
      });
    } else if (action === 'file') {
      grant = await api.files.pickDirectoryGrant('read');
      if (!grant || grant.accessMode !== 'read') throw Error('Missing read grant');
      await player.setSource({ kind: 'file', grantId: grant.id, path: 'chosen.wav' });
    } else if (action === 'revoke') {
      await api.files.revoke(grant.id);
      return result({ revoked: true });
    } else if (action === 'events') {
      return result({ events: events.slice() });
    } else if (action === 'dispose') {
      off();
      await player.dispose();
      await player.dispose();
      let closed = false;
      try {
        await player.play();
      } catch {
        closed = true;
      }
      player = undefined;
      return result({ closed });
    } else if (action === 'replace') await player.setSource(source);
    else if (action === 'volume') await player.setVolume(value);
    else if (action === 'mute') await player.setMuted(value);
    else if (action === 'seek') await player.seek(value);
    else if (action === 'play') await player.play();
    else if (action === 'pause') await player.pause();
    else if (action === 'stop') await player.stop();
    else if (action !== 'state') throw Error('Unknown playback probe');
    return result({ state: await player.getState() });
  });
  await api.lifecycle.ready();
}

function wav(hz, seconds) {
  const rate = 16000;
  const size = seconds * rate * 2;
  const bytes = Buffer.alloc(44 + size);
  bytes.write('RIFF');
  bytes.writeUInt32LE(size + 36, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(size, 40);
  for (let i = 0; i < seconds * rate; i++)
    bytes.writeInt16LE(Math.round(2200 * Math.sin((2 * Math.PI * hz * i) / rate)), 44 + 2 * i);
  return bytes;
}

function prepare() {
  // Validate before writing approvals: start() loads the main bundle and may read them immediately.
  assert(!app.isPackaged && process.env.GT_BENCH_GROUP === group, 'Use the Node launcher');
  assert(profile && profile === process.env.GUYANTOOLS_USER_DATA);
  assert.equal(app.commandLine.getSwitchValue('user-data-dir'), profile);
  const root = fs.realpathSync(profile);
  assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir()));
  assert.match(path.basename(root), /^gt-remote-bench-[a-zA-Z0-9]+$/);
  assert(!fs.lstatSync(profile).isSymbolicLink());
  const selected = path.join(root, 'selected');
  fs.mkdirSync(selected);
  write(path.join(selected, 'chosen.wav'), wav(550, 12));
  const approvals = [];
  const fixtures = ['timer', 'speaker'].map((name, index) => {
    const id = 'fixture.audio-' + name;
    const directory = path.join(root, id);
    const permissions = ['commands.execute', 'media.playback'];
    if (!index) permissions.push('files.read', 'system.dialog');
    const manifest = {
      id,
      name: 'audio-' + name,
      displayName: 'Offline ' + name,
      version: '1.0.0',
      description: 'Offline audio probe',
      schemaVersion: '1.1',
      pluginApiVersion: '1.0.0',
      hostVersionRange: '>=1.2.0',
      trustLevel: 'sandboxed',
      runtime: 'worker',
      workerRuntime: 'pooled',
      executionApiVersion: 1,
      entry: { worker: 'dist/worker.js' },
      permissions,
      capabilities: [],
      activationEvents: ['onCommand:' + id + '.probe'],
      contributes: {
        commands: [{ id: id + '.probe', title: 'Audio probe', timeoutMs: 30000, writes: true }],
      },
    };
    fs.mkdirSync(directory);
    fs.mkdirSync(path.join(directory, 'dist', 'assets'), { recursive: true });
    write(path.join(directory, 'guyantools.plugin.json'), JSON.stringify(manifest));
    const entry = path.join(directory, manifest.entry.worker);
    write(entry, '// ' + id + '\nexport ' + activate.toString() + '\n');
    const sha256 = digest(fs.readFileSync(entry));
    const duration = index ? 21 : 24;
    const asset = 'dist/assets/tone.wav';
    const bytes = wav(index ? 660 : 440, duration);
    write(path.join(directory, asset), bytes);
    write(
      path.join(directory, 'dist/worker.bundle.json'),
      JSON.stringify({
        executionApiVersion: 1,
        workerSha256: sha256,
        widgets: {},
        assets: { [asset]: digest(bytes) },
      })
    );
    approvals.push({ pluginId: id, sha256, cohort: 'test' });
    return { id, permissions, directory, duration };
  });
  write(path.join(profile, 'approved-cohorts.json'), JSON.stringify(approvals));
  return { fixtures, selected };
}

async function run() {
  const { fixtures, selected } = prepare();
  const [timer, speaker] = fixtures;
  const { invoke, until, delay, win } = await start(electron, profile);
  await delay(600);
  // The benchmark shell blocks every HTTPS request. Keep its offline emulation, DNS
  // and socket restrictions; only allow the local audio protocol in new sessions.
  app.on('session-created', (session) => {
    session.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
      ({ url }, reply) =>
        reply({
          cancel: !url.startsWith(audioOrigin) || !session.protocol.isProtocolHandled('https'),
        })
    );
  });
  const picker = dialog.showOpenDialog;
  let selections = 0;
  dialog.showOpenDialog = async (...args) => {
    assert.deepEqual(args.at(-1)?.properties, ['openDirectory']);
    selections++;
    return { canceled: false, filePaths: [selected] };
  };
  const outputIds = new Set();
  const unexpected = new Set();
  app.on('web-contents-created', (_, contents) => {
    const id = contents.id;
    const observe = (url) => {
      if (!url || typeof url !== 'string' || url === 'about:blank') return;
      if (url.startsWith(audioOrigin)) outputIds.add(id);
      else if (!(url.startsWith('data:text/html') && url.includes('gt-pool'))) unexpected.add(id);
    };
    contents.on('did-start-navigation', (event, details, _inPlace, mainFrame) => {
      if (event.isMainFrame ?? details?.isMainFrame ?? mainFrame)
        observe(event.url ?? details?.url ?? details);
    });
    contents.on('did-navigate', (_, url) => observe(url));
  });
  const outputs = () =>
    webContents
      .getAllWebContents()
      .filter((c) => !c.isDestroyed() && c.getURL().startsWith(audioOrigin));
  const silent = () => until(() => outputs().length === 0, 'platform audio release');
  function output() {
    const views = outputs();
    assert.equal(views.length, 1, 'Expected a single shared platform output');
    assert(views[0].isAudioMuted(), 'Physical audio must stay muted');
    assert.notEqual(views[0].session, win.webContents.session);
    assert(views[0].getOSProcessId() > 0);
    return views[0].id;
  }
  async function probe(fixture, action, value) {
    const { id } = fixture;
    const input = value === undefined ? { action } : { action, value };
    const response = await invoke('executePluginCommand', id, id + '.probe', input);
    assert.equal(response?.accepted, true, id + ' rejected ' + action);
    assert.equal(response.result?.pluginId, id, 'Wrong logical runtime received ' + action);
    return response.result;
  }
  const state = async (fixture, action = 'state', value) =>
    (await probe(fixture, action, value)).state;
  const events = async (fixture) => (await probe(fixture, 'events')).events;
  async function waitFor(fixture, status, match = () => true) {
    return until(
      async () => {
        const s = await state(fixture);
        assert.notEqual(s.status, 'error', fixture.id + ': ' + s.error?.code);
        return s.status === status && match(s) && s;
      },
      fixture.id + ' ' + status
    );
  }
  async function playing(fixture, duration = fixture.duration) {
    await state(fixture, 'play');
    const s = await waitFor(fixture, 'playing', (s) => s.seekable && s.duration > 0);
    assert(Math.abs(s.duration - duration) < 0.05, 'Unexpected decoded WAV duration');
    assert.equal(s.rate, 1);
    return output();
  }
  async function create(fixture) {
    const s = await state(fixture, 'create');
    assert.equal(s.status, 'ready');
    assert.equal(s.position, 0);
    assert.equal(s.volume, 0.65);
    assert.equal(s.muted, false);
    return s;
  }
  async function checkEvents(fixture, playerId) {
    const list = await events(fixture);
    assert(list.length > 0, 'Missing SDK events');
    for (const [i, s] of list.entries()) {
      assert.equal(s.playerId, playerId, 'Leaked a different player event');
      assert(Number.isSafeInteger(s.sequence) && Number.isFinite(s.sampledAt));
      if (i) {
        assert(s.sequence > list[i - 1].sequence);
        assert(s.sourceRevision >= list[i - 1].sourceRevision);
      }
    }
    return list;
  }

  try {
    for (const f of fixtures) {
      const record = await invoke('registerLocalPlugin', f.directory, f.permissions);
      assert.equal(record.manifest.id, f.id);
      assert.equal(record.manifest.workerRuntime, 'pooled');
      assert.deepEqual([...record.approvedPermissions].sort(), [...f.permissions].sort());
      await invoke('enablePlugin', f.id);
    }
    const a = await create(timer);
    const b = await create(speaker);
    assert.notEqual(a.playerId, b.playerId);
    for (const source of [
      { kind: 'asset', id: 'asset:dist/assets/../worker.js' },
      { kind: 'asset', id: 'https://example.invalid/tone.wav' },
      { kind: 'preview', grantId: 'missing-preview' },
    ])
      assert.equal((await probe(timer, 'invalid', source)).rejected, true);
    assert.equal(outputIds.size, 0, 'Creating players must not start output');
    const shared = await playing(timer);
    await waitFor(timer, 'playing', (s) => s.position > 0.1);
    assert.equal((await state(timer, 'volume', 0.35)).volume, 0.35);
    assert.equal((await state(timer, 'mute', true)).muted, true);
    assert.equal((await state(timer, 'mute', false)).muted, false);
    const seek = await state(timer, 'seek', 4);
    assert.equal(seek.position, 4);
    await until(
      async () =>
        (await events(timer)).some(
          (s) => s.status === 'playing' && s.sequence > seek.sequence && s.position >= 4
        ),
      'seek event'
    );
    assert.equal((await state(speaker)).status, 'ready');
    assert.equal(await playing(speaker), shared, 'Focus transfer created another platform output');
    await until(
      async () =>
        (await events(timer)).some((s) => s.status === 'paused' && s.reason === 'focus-lost'),
      'focus-lost delivery'
    );
    const paused = await state(timer);
    assert.equal(paused.status, 'paused');
    assert.equal(paused.reason, 'focus-lost');
    assert.deepEqual([...outputIds], [shared]);
    await checkEvents(timer, a.playerId);
    await checkEvents(speaker, b.playerId);
    console.log('MEDIA_PLAYBACK PASS: SDK, real WAV clock, seeking, volume, mute and shared focus');

    assert.equal((await state(speaker, 'pause')).status, 'paused');
    await silent();
    assert.equal(
      (await state(timer)).position,
      paused.position,
      'Paused playback advanced or resumed'
    );
    const replaced = await state(speaker, 'replace');
    assert.equal(replaced.sourceRevision, b.sourceRevision + 1);
    assert.equal(replaced.status, 'ready');
    await playing(speaker);
    const current = async () =>
      (await invoke('listPluginRuntimeMetrics')).find((r) => r.pluginId === speaker.id);
    assert.equal((await current()).activePlayback, true);
    assert((await current()).activation.blockers.includes('media'));
    await assert.rejects(invoke('setPluginSuspended', speaker.id, true));
    await invoke('stopPluginPlayback', speaker.id);
    assert.equal((await state(speaker)).status, 'stopped');
    await silent();
    assert.equal((await current()).activePlayback, false);
    console.log('MEDIA_PLAYBACK PASS: verified media lease and host stop');
    await playing(speaker);
    await state(speaker, 'seek', speaker.duration - 1);
    await waitFor(speaker, 'ended');
    await silent();
    await until(
      async () => (await events(speaker)).some((s) => s.status === 'ended'),
      'ended event'
    );
    const ended = (await checkEvents(speaker, b.playerId)).filter((s) => s.status === 'ended');
    assert.equal(ended.length, 1);
    assert.equal(ended[0].sourceRevision, replaced.sourceRevision);
    const stopped = await state(speaker, 'stop');
    assert.equal(stopped.status, 'stopped');
    assert.equal(stopped.position, 0);
    await playing(speaker);
    assert((await probe(speaker, 'dispose')).closed);
    await silent();
    console.log('MEDIA_PLAYBACK PASS: replacement, pause, ended once, stop, reuse and disposal');

    const file = await state(timer, 'file');
    assert.equal(file.sourceRevision, a.sourceRevision + 1);
    assert.equal(selections, 1);
    await playing(timer, 12);
    assert((await probe(timer, 'revoke')).revoked);
    await silent();
    await until(
      async () =>
        (await events(timer)).some((s) => s.playerId === a.playerId && s.status === 'disposed'),
      'read grant revocation'
    );
    await checkEvents(timer, a.playerId);
    assert((await probe(timer, 'dispose')).closed);
    await create(timer);
    await playing(timer);
    await invoke(
      'approvePermissions',
      timer.id,
      timer.permissions.filter((p) => p !== 'media.playback')
    );
    await silent();
    assert((await probe(timer, 'denied')).denied);
    await create(speaker);
    await playing(speaker);
    await invoke('disablePlugin', speaker.id);
    await silent();
    await invoke('disablePlugin', timer.id);
    for (const { id } of fixtures) await invoke('uninstallPlugin', id);
    await delay(250);
    assert.equal(outputs().length, 0, 'Unexpected playback recovery');
    assert.deepEqual([...unexpected], [], 'Unexpected non-pool, non-audio WebContents navigation');
    assert(!win.isFocused());
    console.log('MEDIA_PLAYBACK PASS: read grant and permission revocation, disable and cleanup');
    write(path.join(profile, 'passed'), 'ok');
  } finally {
    dialog.showOpenDialog = picker;
  }
}

run()
  .then(() => app.quit())
  .catch((error) => {
    console.error(
      'MEDIA_PLAYBACK FAILED',
      String(error.message ?? error)
        .replaceAll(profile || '<profile>', '<profile>')
        .slice(0, 500)
    );
    app.exit(1);
  });
