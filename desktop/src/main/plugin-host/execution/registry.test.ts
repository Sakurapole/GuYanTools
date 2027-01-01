import { describe, expect, it } from 'vitest';
import type { InstalledPluginRecord, PluginRuntimeContext } from '@/contracts/plugin_host';
import { validWorkerRequest } from '@/contracts/plugin_execution';
import { ExecutionRegistry, logicalStart } from './registry';

const fixture = (id: string) =>
  ({
    manifest: {
      id,
      version: '1.0.0',
      trustLevel: 'sandboxed',
      runtime: 'worker',
      permissions: ['storage.self', 'media.playback'],
      entry: { worker: 'dist/worker.js' },
      workerRuntime: 'pooled',
      executionApiVersion: 1,
    },
    approvedPermissions: ['storage.self'],
    enabled: true,
    status: 'enabled',
    installSource: { type: 'local', value: id },
    resolvedEntryPaths: { worker: id + '/dist/worker.js' },
    installedAt: '2026-12-18',
  }) as InstalledPluginRecord;
function setup() {
  const first = fixture('example.one'),
    second = fixture('example.two');
  const records = new Map([first, second].map((record) => [record.manifest.id, record]));
  const options = { workspace: 'a' };
  const registry = new ExecutionRegistry({
    workspaceKey: () => options.workspace,
    record: (id) => records.get(id),
  });
  function bind(
    record: InstalledPluginRecord,
    id?: number,
    permissions: PluginRuntimeContext['permissions'] = ['storage.self']
  ) {
    return registry.issue(
      record,
      'shared',
      { pluginId: record.manifest.id, runtime: 'worker', trustLevel: 'sandboxed', permissions },
      id
    );
  }
  return { first, second, registry, bind, records, options };
}
describe('main-owned execution bindings', () => {
  it('invalidates the worker if an AutoHotkey script changes without a version bump', () => {
    const { first, registry, bind } = setup();
    first.manifest.autoHotkey = {
      scripts: { clock: { path: 'scripts/clock.ahk', sha256: 'a'.repeat(64) } },
    };
    const current = bind(first);
    first.manifest.autoHotkey.scripts.clock.sha256 = 'b'.repeat(64);
    expect(() => registry.validate(current)).toThrow('STALE_CONTEXT');
  });

  it('isolates two logical authorities inside the same physical slot', () => {
    const { first, second, registry, bind } = setup(),
      a = bind(first),
      b = bind(second);
    expect(a.id).toBeGreaterThan(logicalStart);
    expect(a.poolId).toBe(b.poolId);
    expect(a.runtimeId).not.toBe(b.runtimeId);
    expect(() => registry.validate({ ...a, pluginId: b.pluginId })).toThrow('STALE_CONTEXT');
    expect(registry.validate(a)).toBe(first);
    registry.retire(a.id);
    expect(() => registry.validate(a)).toThrow('STALE_CONTEXT');
    expect(registry.validate(b)).toBe(second);
  });
  it('does not revive a delayed reply after a reused physical id or A/B/A workspace rotation', () => {
    const { first, registry, bind, options } = setup();
    const old = bind(first, 7);
    expect(() => bind(first, 7)).toThrow('STALE_CONTEXT');
    registry.retire(7);
    const next = bind(first, 7);
    expect(() => registry.validate(old)).toThrow('STALE_CONTEXT');
    expect(registry.validate(next)).toBe(first);
    registry.invalidateWorkspace();
    options.workspace = 'b';
    const b = bind(first, 7);
    registry.invalidateWorkspace();
    options.workspace = 'a';
    const last = bind(first, 7);
    for (const stale of [next, b]) expect(() => registry.validate(stale)).toThrow('STALE_CONTEXT');
    expect(last.generation).toBeGreaterThan(next.generation);
    expect(registry.validate(last)).toBe(first);
  });
  it('does not grant undeclared, unapproved or self-selected permissions', () => {
    const { first, bind } = setup();
    expect(() => bind(first, 1, ['media.playback'])).toThrow('STALE_CONTEXT');
    expect(() => bind(first, 2, ['files.read'])).toThrow('STALE_CONTEXT');
    const allowed = bind(first);
    expect(Object.isFrozen(allowed.context.permissions)).toBe(true);
  });
  it.each(['disabled', 'reinstall', 'updated', 'scope', 'grant', 'workspace', 'path'])(
    'rejects async completion after %s without affecting a sibling',
    (reason) => {
      const { first, second, registry, bind, records, options } = setup();
      const a = bind(first),
        b = bind(second);
      if (reason === 'disabled') records.delete(first.manifest.id);
      if (reason === 'reinstall') first.installedAt += '-replaced';
      if (reason === 'updated') first.manifest.version = '2.0.0';
      if (reason === 'scope') first.manifest.permissions = [];
      if (reason === 'grant') first.approvedPermissions = [];
      if (reason === 'workspace') options.workspace = 'b';
      if (reason === 'path') first.resolvedEntryPaths.worker = 'other';
      expect(() => registry.validate(a)).toThrow('STALE_CONTEXT');
      expect(registry.get(a.id)).toBeUndefined();
      if (reason !== 'workspace') expect(registry.validate(b)).toBe(second);
    }
  );
  it('accepts only monotonic runtime requests and no administrative or identity fields', () => {
    const request = {
      type: 'invoke',
      request: 2,
      deadline: 100,
      channel: 'plugin-runtime:storage:get',
      args: ['hello'],
    };
    expect(validWorkerRequest(request, 1)).toBe(true);
    expect(validWorkerRequest(request, 2)).toBe(false);
    for (const patch of [
      { channel: 'plugin-host:enable' },
      { pluginId: 'victim' },
      { runtimeId: 7 },
      { deadline: Infinity },
      { args: Array(25) },
      { request: NaN },
    ])
      expect(validWorkerRequest({ ...request, ...patch }, 1)).toBe(false);
  });
});
