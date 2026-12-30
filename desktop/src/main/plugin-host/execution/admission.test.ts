import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { app } from 'electron';
import { confirmWorker, requireRestrictedChannel } from './worker_consent';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import { prepareWorker } from './admission';
import { digest } from './registry';
import approvals from './approved_workers.json';

vi.mock('electron', () => ({ app: { isPackaged: true } }));
vi.mock('./approved_workers.json', () => ({ default: [] as unknown[] }));
let root: string, record: InstalledPluginRecord;
const source = 'export function activate(){}';
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'gt-admission-'));
  const worker = path.join(root, 'dist', 'worker.js');
  await fs.mkdir(path.dirname(worker));
  await fs.writeFile(worker, source);
  record = {
    manifest: {
      id: 'test.local',
      version: '1.0.0',
      entry: { worker: 'dist/worker.js' },
      workerRuntime: 'pooled',
      executionApiVersion: 1,
    },
    resolvedEntryPaths: { worker },
    installSource: { type: 'local', value: root },
  } as InstalledPluginRecord;
  approvals.push({
    pluginId: 'test.local',
    source: 'local',
    sha256: digest(source),
    cohort: 'unit',
  });
});
afterEach(async () => {
  (app as any).isPackaged = true;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  approvals.splice(0);
  expect(path.dirname(root)).toBe(os.tmpdir());
  expect(path.basename(root)).toMatch(/^gt-admission-[a-zA-Z0-9]+$/);
  await fs.rm(root, { recursive: true, force: true });
});
it('loads an authenticated local dev worker without using packaged approval bytes', async () => {
  (app as any).isPackaged = false;
  const devSource = 'export function activate(){ return 2; }';
  const fetchMock = vi.fn(async () => new Response(devSource, { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  const result = await prepareWorker(record, 'dev', 1, {
    pluginId: 'test.local',
    rootPath: root,
    host: '127.0.0.1',
    port: 5173,
    uiUrl: 'http://127.0.0.1:5173/guyantools.plugin.json',
    workerUrl: 'http://127.0.0.1:5173/worker.js',
    sessionToken: 'a'.repeat(32),
    startedAt: new Date().toISOString(),
  });
  expect(result.source).toBe(devSource);
  expect(result.domain.startsWith('DEV:')).toBe(true);
  expect(fetchMock).toHaveBeenCalledOnce();
  (app as any).isPackaged = true;
});
it('falls back to approved package bytes when a stale dev session cannot serve its worker', async () => {
  (app as any).isPackaged = false;
  const fetchMock = vi.fn(async () => {
    throw new Error('connect ECONNREFUSED');
  });
  vi.stubGlobal('fetch', fetchMock);
  const result = await prepareWorker(record, 'dev', 1, {
    pluginId: 'test.local',
    rootPath: root,
    host: '127.0.0.1',
    port: 5173,
    uiUrl: 'http://127.0.0.1:5173/guyantools.plugin.json',
    workerUrl: 'http://127.0.0.1:5173/worker.js',
    sessionToken: 'b'.repeat(32),
    startedAt: new Date().toISOString(),
  });
  expect(result.source).toBe(source);
  expect(result.domain.startsWith('L1:')).toBe(true);
  expect(fetchMock).toHaveBeenCalledOnce();
  (app as any).isPackaged = true;
});
it('uses only the approved bytes and changes isolation domains on workspace rotation', async () => {
  const a = await prepareWorker(record, 'a', 1);
  expect(a.source).toEqual(source);
  expect(a.domain.startsWith('L1:')).toBe(true);
  expect((await prepareWorker(record, 'a', 2)).domain).not.toBe(a.domain);
  expect((await prepareWorker(record, 'b', 1)).domain).not.toBe(a.domain);
});
it.each(['id', 'digest', 'source', 'signed', 'empty'])(
  'refuses unmatched %s without another backend',
  async (reason) => {
    if (reason === 'id') record.manifest.id = 'test.copy';
    if (reason === 'digest') await fs.appendFile(record.resolvedEntryPaths.worker!, '//changed');
    if (reason === 'source') record.installSource.type = 'marketplace';
    if (reason === 'signed') {
      approvals.splice(0);
      record.signatureVerified = true;
    }
    if (reason === 'empty') approvals.splice(0);
    await expect(prepareWorker(record, 'a', 0)).rejects.toMatchObject({
      code: 'ISOLATION_UNAVAILABLE',
    });
  }
);
it.each([0, 1])(
  'remembers installation choice %i for just the selected source and bytes',
  async (response) => {
    approvals.splice(0);
    record.manifest.displayName = 'Example';
    const ask = vi.fn(async (): Promise<'full' | 'restricted'> =>
      response ? 'full' : 'restricted'
    );
    await confirmWorker(
      record.manifest,
      record.installSource,
      record.resolvedEntryPaths.worker,
      ask
    );
    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({
        source: expect.stringContaining(root),
        sha256: digest(source),
        pluginId: record.manifest.id,
      })
    );
    const restored = JSON.parse(JSON.stringify(record));
    restored.manifest = Object.fromEntries(Object.entries(restored.manifest).reverse());
    expect((await prepareWorker(restored, 'workspace', 1)).domain).toMatch(
      response ? /^L1:user:/ : /^L2:quickjs:/
    );
    restored.installSource.workerConsent.mode = response ? 'restricted' : 'full';
    await expect(prepareWorker(restored, 'workspace', 1)).rejects.toThrow('重新安装');
    restored.installSource.workerConsent.mode = response ? 'full' : 'restricted';
    restored.installSource.type = 'git';
    await expect(prepareWorker(restored, 'workspace', 1)).rejects.toThrow('重新安装');
    await fs.appendFile(record.resolvedEntryPaths.worker!, '//new version');
    await expect(prepareWorker(record, 'workspace', 1)).rejects.toThrow('重新安装');
  }
);

it('cancels without issuing a decision and restricts system calls at dispatch', async () => {
  record.manifest.displayName = 'Example';
  await expect(
    confirmWorker(
      record.manifest,
      record.installSource,
      record.resolvedEntryPaths.worker,
      async () => 'cancel'
    )
  ).rejects.toThrow('取消');
  expect(record.installSource.workerConsent).toBeUndefined();
  expect(() => requireRestrictedChannel('plugin-runtime:remote-ui:frame', [])).not.toThrow();
  expect(() => requireRestrictedChannel('plugin-runtime:logger:info', [])).not.toThrow();
  expect(() => requireRestrictedChannel('plugin-runtime:system:get-resource-usage', [])).not.toThrow();
  expect(() => requireRestrictedChannel('plugin-runtime:system:request-clipboard-text', [])).toThrow();
  expect(() => requireRestrictedChannel('plugin-runtime:system:show-notification', [])).toThrow();
  expect(() => requireRestrictedChannel('plugin-runtime:network:fetch', [])).toThrow();
});
it('the emergency switch denies even pinned bytes before evaluating a module', async () => {
  vi.stubEnv('GUYANTOOLS_DISABLE_PLUGIN_POOL', '1');
  await expect(prepareWorker(record, 'a', 0)).rejects.toThrow('PLUGIN_POOL_DISABLED');
});
it('does not substitute an HTML entry or accept an unsupported protocol', async () => {
  record.manifest.executionApiVersion = undefined;
  await expect(prepareWorker(record, 'a', 0)).rejects.toMatchObject({
    code: 'RUNTIME_INCOMPATIBLE',
  });
  record.manifest.executionApiVersion = 1;
  record.manifest.entry.worker = 'dist/worker.html';
  await expect(prepareWorker(record, 'a', 0)).rejects.toMatchObject({
    code: 'RUNTIME_INCOMPATIBLE',
  });
});
