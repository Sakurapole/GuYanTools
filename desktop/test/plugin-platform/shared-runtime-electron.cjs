/* eslint-disable @typescript-eslint/no-require-imports -- Node launches an isolated Electron test */
// Three real local packages. No test allowlist: production pins must match the built bytes.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { launch, start } = require('./benchmark-shell.cjs');
const { isSlot } = require('./pool-fixture/observe.cjs');
const group = 'shared-examples';
if (!process.versions.electron) {
  launch(__filename, group);
  console.log('SHARED_EXAMPLES PASS: isolated profile removed');
} else {
  const electron = require('electron');
  const { app, webContents } = electron;
  const profile = process.env.GT_BENCH_ROOT;
  const test = async () => {
    assert(!app.isPackaged && process.env.GT_BENCH_GROUP === group);
    const { run, invoke, until } = await start(electron, profile);
    const { applyRemoteFrame } = await import('@guyantools/plugin-sdk');
    const names = ['hello-plugin', 'remote-dashboard', 'music-source-netease'];
    const ids = [];
    const initial = new Set(webContents.getAllWebContents().map((w) => w.id));
    const created = [];
    app.on('web-contents-created', (_, contents) => created.push(contents));
    for (const name of names) {
      const dist = path.resolve(__dirname, '../../../examples', name, 'dist');
      const m = JSON.parse(fs.readFileSync(path.join(dist, 'guyantools.plugin.json')));
      const target = path.join(profile, name);
      fs.mkdirSync(target);
      fs.cpSync(dist, path.join(target, 'dist'), { recursive: true });
      fs.copyFileSync(
        path.join(dist, 'guyantools.plugin.json'),
        path.join(target, 'guyantools.plugin.json')
      );
      assert.equal(m.workerRuntime, 'pooled');
      ids.push(m.id);
      await invoke('registerLocalPlugin', target, m.permissions);
      await invoke('enablePlugin', m.id);
    }
    assert(!fs.existsSync(path.join(profile, 'approved-cohorts.json')));
    const metrics = async () =>
      (await invoke('listPluginRuntimeMetrics')).filter((r) => ids.includes(r.pluginId));
    assert.equal((await metrics()).length, 3);
    assert((await metrics()).every((r) => r.runtimeCount === 0));
    assert((await invoke('getHostSummary')).sharedRuntimeOnly);
    if (process.env.GUYANTOOLS_DISABLE_PLUGIN_POOL === '1') {
      for (const id of ids)
        await assert.rejects(invoke('setPluginSuspended', id, false), /PLUGIN_POOL_DISABLED/);
      assert.equal(created.length, 0);
      console.log('EMERGENCY_STOP PASS: no legacy views and no pooled executions');
    } else {
      await run(() => {
        const frames = [];
        const off = window.pluginHostApi.onRemoteWidgetFrame((frame) => frames.push(frame));
        window.__testPages = { frames, off };
      });
      const pages = await Promise.all(
        ids.map((pluginId) =>
          invoke('mountRemotePage', { pluginId, pageId: 'main', width: 860, height: 560 })
        )
      );
      assert.equal(new Set(pages).size, 3);
      const trees = new Map();
      await until(async () => {
        for (const frame of await run(() => window.__testPages.frames.splice(0))) {
          if (!pages.includes(frame.sessionId) || frame.type === 'connection') continue;
          assert.notEqual(frame.type, 'error', frame.message);
          const tree = applyRemoteFrame(trees.get(frame.sessionId), frame);
          trees.set(frame.sessionId, tree);
          await invoke('sendRemoteWidget', {
            type: 'ack',
            sessionId: frame.sessionId,
            revision: tree.revision,
          });
        }
        return trees.size === 3;
      }, 'three committed page roots');
      assert.equal(new Set([...trees.values()].map((t) => JSON.stringify(t.root))).size, 3);
      const active = await metrics();
      assert(
        active.every(
          (row) =>
            row.runtimeCount === 1 &&
            row.remoteSessionCount === 1 &&
            row.pool?.contexts.length === 1
        )
      );
      assert.equal(new Set(active.map((row) => row.pool.contexts[0].slotId)).size, 1);
      assert.equal(created.length, 1);
      assert(created.every((w) => !initial.has(w.id) && !w.isDestroyed() && isSlot(w.getURL())));
      await assert.rejects(invoke('setPluginSuspended', ids[0], true));
      await Promise.all(
        pages.map((sessionId) => invoke('sendRemoteWidget', { type: 'dispose', sessionId }))
      );
      await run(() => {
        window.__testPages.off();
        delete window.__testPages;
      });
      await invoke('setPluginSuspended', ids[0], true);
      const hello = ids[0];
      const command = await invoke('executePluginCommand', hello, hello + '.greet', { count: 1 });
      assert(command.accepted);
      const after = await metrics();
      for (const id of ids.slice(1))
        assert.equal(
          after.find((r) => r.pluginId === id).pool.contexts[0].generation,
          active.find((r) => r.pluginId === id).pool.contexts[0].generation
        );
      assert.equal(created.length, 1);
    }
    for (const id of ids) await invoke('disablePlugin', id);
    assert((await metrics()).every((r) => !r.runtimeCount && !r.remoteSessionCount));
    if (process.env.GUYANTOOLS_DISABLE_PLUGIN_POOL !== '1') {
      const generations = new Set();
      for (let i = 0; i < 20; i++) {
        for (const id of ids) await invoke('enablePlugin', id);
        await Promise.all(ids.map((id) => invoke('setPluginSuspended', id, false)));
        const active = await metrics();
        for (const row of active) {
          assert.equal(row.runtimeCount, 1);
          assert.equal(row.pool.contexts.length, 1);
          const generation = row.pool.contexts[0].generation;
          assert(!generations.has(generation));
          generations.add(generation);
        }
        for (const id of ids) await invoke('disablePlugin', id);
        assert(
          (await metrics()).every(
            (r) =>
              !r.runtimeCount &&
              !r.remoteSessionCount &&
              !r.pool?.contexts?.length &&
              !r.pool?.queue?.length &&
              !r.activation?.leases &&
              !r.activePlayback
          )
        );
        assert.equal(created.length, 1, 'Idle broker should be reused across quick restarts');
      }
      assert.equal(generations.size, 60);
      console.log('SHARED_EXAMPLES PASS: 20 cycles, 60 fresh bindings, 0 remaining');
    }
    fs.writeFileSync(path.join(profile, 'passed'), 'ok', { flag: 'wx' });
  };
  test()
    .then(() => app.quit())
    .catch((err) => {
      console.error('SHARED_EXAMPLES FAILED', err);
      app.exit(1);
    });
}
