import { it, expect, vi } from 'vitest';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import type { HostServiceRegistry } from './host_services';
import { PluginRuntimeRouter } from './runtime_router';

const contents = vi.hoisted(() => ({
  id: 43,
  loadURL: vi.fn(),
  send: vi.fn(),
  on: vi.fn(),
  once: vi.fn(),
  isDestroyed: () => false,
  close: vi.fn(),
}));
vi.mock('electron', () => ({
  app: { getPath: () => process.cwd() },
  WebContentsView: class {
    webContents = contents;
  },
  webContents: { fromId: (id: number) => (id === contents.id ? contents : undefined) },
}));
vi.mock('./runtime_security', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./runtime_security')>()),
  securePluginWebContents: vi.fn(),
}));

it('routes registered native-hybrid commands to the ready HTML worker and clears them on stop', async () => {
  const id = 'guyantools.hybrid';
  const record = {
    manifest: {
      id,
      runtime: 'native-hybrid',
      trustLevel: 'trusted',
      entry: { worker: 'worker.html' },
    },
    installSource: { type: 'builtin', value: process.cwd() },
    approvedPermissions: ['ui.native-window'],
    resolvedEntryPaths: { worker: process.cwd() + '/worker.html' },
  } as InstalledPluginRecord;
  const router = new PluginRuntimeRouter({} as HostServiceRegistry, 'preload.js', () => 10);
  const commandId = id + '.refresh';
  contents.loadURL.mockImplementationOnce(async () => {
    router.registerCommandRuntime(contents.id, commandId);
    router.markWorkerReady(contents.id);
  });
  await router.startWorker(record);
  expect(contents.loadURL).toHaveBeenCalledWith(expect.stringMatching(/^file:.*worker.html$/));
  expect(router.hasWorkerCommand(id, id + '.open')).toBe(false);
  expect(router.hasWorkerCommand(id, commandId)).toBe(true);
  const pending = router.invokeCommand(id, commandId);
  const [channel, request] = contents.send.mock.calls[0];
  expect(channel).toBe('plugin-runtime:command:invoke');
  router.resolveCommandResult(contents.id, {
    requestId: request.requestId,
    ok: true,
    result: 'done',
  });
  await expect(pending).resolves.toBe('done');
  await router.stopWorker(id);
  expect(router.hasWorkerCommand(id, commandId)).toBe(false);
  expect(contents.close).toHaveBeenCalledOnce();
});
