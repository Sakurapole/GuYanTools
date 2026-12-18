import assert from 'node:assert/strict';
import { BrowserWindow, ipcMain, webContents } from 'electron';
import type { InstalledPluginRecord, PluginPermission } from '@/contracts/plugin_host';
import { ExecutionRegistry, stale } from '@/main/plugin-host/execution/registry';
import { createRuntimeDispatch } from '@/main/plugin-host/execution/dispatch';
import { PluginContextGuard } from '@/main/plugin-host/context_guard';
import { StorageService } from '@/main/plugin-host/services/plugin_state';
import {
  PluginActivationManager,
  type LifecycleClock,
} from '@/main/plugin-host/activation_manager';
import { RemoteWidgetSessions } from '@/main/plugin-host/remote_widget_sessions';
import { PluginQuotaService } from '@/main/plugin-host/quota';

// Advance only the two host state machines; Electron, preload and service calls use real IPC.
function controlledClock() {
  let now = 0;
  const timers = new Map<NodeJS.Timeout, { at: number; fn: () => void }>();
  const clock: LifecycleClock = {
    now: () => now,
    setTimeout(fn, delay) {
      const id = {} as NodeJS.Timeout;
      timers.set(id, { at: now + delay, fn });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
  };
  async function tick(ms: number) {
    const end = now + ms;
    for (;;) {
      const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      const [id, t] = next;
      timers.delete(id);
      now = t.at;
      t.fn();
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    now = end;
  }
  return { clock, tick, timers };
}
export async function run(preload: string) {
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      preload,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      partition: 'physical-identity',
    },
  });
  const endpoint = window.webContents;
  endpoint.setAudioMuted(true);
  await window.loadURL('data:text/html,<title>physical endpoint fixture</title>');
  assert.equal(webContents.getAllWebContents().length, 1);
  let workspace = 'one';
  const records = new Map<string, InstalledPluginRecord>();
  const registry = new ExecutionRegistry({
    workspaceKey: () => workspace,
    record: (id) => records.get(id),
  });
  function bind(id: string, permissions: PluginPermission[] = ['storage.self', 'ui.contribute']) {
    const record = {
      manifest: {
        id,
        version: '1.0.0',
        runtime: 'worker',
        trustLevel: 'sandboxed',
        permissions: ['storage.self', 'ui.contribute'],
        entry: { worker: 'dist/worker.html' },
        contributes: {
          widgets: [
            {
              id: 'clock',
              target: 'home',
              render: 'remote',
              remoteUiVersion: 1,
              entry: 'dist/clock.js',
            },
          ],
        },
      },
      enabled: true,
      status: 'enabled',
      installSource: { type: 'local', value: id },
      approvedPermissions: [...permissions],
      resolvedEntryPaths: {},
      installedAt: '2026-12-18',
    } as InstalledPluginRecord;
    records.set(id, record);
    return registry.issue(
      record,
      'physical',
      {
        runtime: 'worker',
        trustLevel: 'sandboxed',
        pluginId: id,
        pageId: '__worker__',
        permissions,
      },
      endpoint.id
    );
  }
  const contextFor = (id: number) => {
    const identity = registry.get(id);
    if (!identity || endpoint.id !== id) throw stale();
    registry.validate(identity);
    return identity.context;
  };
  const rows = new Map<string, string>();
  const db = {
    async getPluginStateValue(id: string, key: string) {
      return rows.get(id + ':' + key) ?? null;
    },
    async setPluginStateValue(id: string, key: string, value: string) {
      rows.set(id + ':' + key, value);
    },
    async listSettings(): Promise<Array<{key:string;value:string}>> {
      return [];
    },
  };
  const storage = new StorageService(() => db);
  let calls = 0;
  const pending = Promise.withResolvers<void>(),
    resume = Promise.withResolvers<void>();
  const { physical } = createRuntimeDispatch(
    {
      'plugin-runtime:storage:set': {
        permission: 'storage.self',
        handler: ({ sender }, key, value) => {
          calls++;
          return storage.setPluginState(contextFor(sender.id).pluginId, key, value);
        },
      },
      'plugin-runtime:storage:get': {
        permission: 'storage.self',
        handler: async ({ sender }, key) => {
          calls++;
          const value = await storage.getPluginState(
            contextFor(sender.id).pluginId,
            key === 'paused' ? 'note' : key
          );
          if (key === 'paused') {
            pending.resolve();
            await resume.promise;
          }
          return value;
        },
      },
    },
    contextFor,
    new PluginContextGuard(() => {})
  );
  for (const channel of ['plugin-runtime:storage:get', 'plugin-runtime:storage:set'])
    ipcMain.handle(channel, physical(channel));
  const read = () => endpoint.executeJavaScript('window.pluginAPI.storage.get("note")');
  const a = bind('test.one');
  await endpoint.executeJavaScript('window.pluginAPI.storage.set("note","one")');
  assert.equal(await read(), 'one');
  const delayed = assert.rejects(
    endpoint.executeJavaScript('window.pluginAPI.storage.get("paused")'),
    /STALE_CONTEXT/
  );
  await pending.promise;
  registry.retire(a.id);
  const b = bind('test.two');
  resume.resolve();
  await delayed;
  assert.equal(await read(), null);
  await endpoint.executeJavaScript('window.pluginAPI.storage.set("note","two")');
  records.get('test.two')!.approvedPermissions = [];
  const before = calls;
  await assert.rejects(read(), /STALE_CONTEXT/);
  assert.equal(calls, before);
  registry.retire(b.id);
  bind('test.two', ['ui.contribute']);
  await assert.rejects(read(), /PERMISSION_DENIED/);
  assert.equal(calls, before);
  workspace = 'two';
  registry.invalidateWorkspace();
  workspace = 'one';
  registry.invalidateWorkspace();
  await assert.rejects(read(), /STALE_CONTEXT/);
  assert.equal(calls, before);
  const owner = 'test.one';
  const current = bind(owner);
  assert.equal(await read(), 'one');
  assert.notEqual(current.generation, a.generation);
  const { clock, tick, timers } = controlledClock();
  let starts = 0,
    stops = 0,
    job = false;
  const activation = new PluginActivationManager({
    clock,
    authorize: () => true,
    start: () => {
      starts++;
    },
    stop: () => {
      stops++;
    },
    hasRunningJobs: () => job,
  });
  activation.register(owner, { activationEvents: ['onWidgetVisible:clock'] });
  const sessions = new RemoteWidgetSessions({
    clock,
    host: () => endpoint,
    worker: () => endpoint,
    workspaceKey: () => workspace,
    record: (id) => records.get(id),
    canCache: () => false,
    workspace: {
      requireActive: async (key) => {
        assert.equal(key, workspace);
      },
      requireWidgetOwner: async (key, id) => {
        assert.equal(key, workspace);
        assert.equal(id, owner);
      },
    },
    activation,
    quota: new PluginQuotaService(),
    audit: { record: () => {} },
    appearance: () => ({ theme: 'dark', locale: 'zh-CN' }),
  });
  const sessionId = await sessions.mount(endpoint, {
    pluginId: owner,
    widgetId: 'clock',
    instanceId: 'clock-1',
    width: 280,
    height: 160,
    colSpan: 3,
    rowSpan: 2,
  });
  const visibility = (visible: boolean) =>
    sessions.send(endpoint, { type: 'visibility', sessionId, visible, interactive: visible });
  const leases = () => activation.snapshot(owner)?.leases;
  await visibility(false);
  await tick(29000);
  assert.equal(leases(), 1);
  await visibility(true);
  await tick(1000);
  assert.equal(leases(), 1);
  await visibility(false);
  await tick(30000);
  assert.equal(leases(), 0);
  await tick(59999);
  assert.equal(stops, 0);
  await tick(1);
  assert.equal(stops, 1);
  await Promise.all(Array.from({ length: 8 }, () => activation.wake(owner, 'manual')));
  assert.equal(starts, 2);
  job = true;
  assert.equal(await activation.suspend(owner), false);
  job = false;
  const media = await activation.acquireLease(owner, 'manual', { kind: 'media', owner });
  assert.equal(await activation.suspend(owner), false);
  media.release();
  const cancel = new AbortController();
  await activation.acquireLease(owner, 'manual', { kind: 'command', owner, signal: cancel.signal });
  cancel.abort();
  assert.equal(leases(), 0);
  sessions.dispose();
  await activation.unregister(owner);
  await tick(120000);
  assert.equal(starts, 2);
  assert.equal(stops, 2);
  assert.equal(timers.size, 0);
  registry.retire(current.id);
  await activation.dispose();
  window.destroy();
  console.log('IDENTITY verified: one physical endpoint, two owners, no pool or plugin document');
}
