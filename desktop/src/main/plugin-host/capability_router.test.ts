import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CapabilityRouter,
  type CapabilityPrincipal,
  type CapabilityTrace,
} from './capability_router';
import { FileGrantService } from './services/file_grant_service';
import type { PluginCapabilityDeclaration } from '@guyantools/plugin-sdk';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, writeFile, unlink, rmdir, readFile } from 'node:fs/promises';

const cap: PluginCapabilityDeclaration = {
  id: 'text.translate',
  kind: 'text.service',
  version: '1.2.0',
  operations: ['run', 'private'],
  operationContracts: {
    run: {
      version: '2.0.0',
      inputSchema: { type: 'string' },
      outputSchema: { type: 'string' },
      callerPermissions: ['storage.self'],
      providerPermissions: ['network.fetch'],
      timeoutMs: 100,
    },
  },
};
const request = { capabilityId: cap.id, operation: 'run', payload: 'private text' };
function setup() {
  const router = new CapabilityRouter();
  const caller: CapabilityPrincipal = {
    manifest: {
      id: 'client',
      dependencies: [{ capability: cap.id, operation: 'run', versionRange: '^2.0.0' }],
    },
    enabled: true,
    approvedPermissions: ['commands.execute', 'storage.self', 'files.read'],
  };
  const provider: CapabilityPrincipal = {
    manifest: { id: 'provider' },
    enabled: true,
    approvedPermissions: ['network.fetch', 'files.read'],
  };
  const records = new Map([
    ['client', caller],
    ['provider', provider],
  ]);
  const events: CapabilityTrace[] = [];
  const options = {
    getPlugin: (id: string) => records.get(id),
    trace: (event: CapabilityTrace) => events.push(event),
  };
  const handler = vi.fn(async () => 'translated');
  router.register('provider', [cap]);
  router.registerInvokeHandler('provider', cap.id, handler);
  return { router, caller, provider, options, records, events, handler };
}
afterEach(() => vi.useRealTimers());
describe('capability collaboration', () => {
  it('discovers only allowed operations and selects an explicit provider or pinned default', async () => {
    const { router, caller, provider, options, records } = setup();
    records.set('other', { ...provider, manifest: { id: 'other' } });
    router.register('other', [cap]);
    router.registerInvokeHandler('other', cap.id, async () => 'alternate');
    const matches = router.discover(caller);
    expect(matches).toHaveLength(2);
    expect(matches[0].operations).toEqual(['run']);
    await expect(router.invokeFor(caller, request, options)).rejects.toThrow(
      'PLUGIN_CAPABILITY_AMBIGUOUS'
    );
    router.setDefaultProvider('client', cap.id, 'provider');
    await expect(router.invokeFor(caller, request, options)).resolves.toBe('translated');
    await expect(
      router.invokeFor(caller, { ...request, providerPluginId: 'other' }, options)
    ).resolves.toBe('alternate');
    router.setDefaultProvider('client', cap.id, 'other');
    await expect(router.invokeFor(caller, request, options)).resolves.toBe('alternate');
    router.unregister('other');
    await expect(router.invokeFor(caller, request, options)).rejects.toThrow('NOT_FOUND');
  });
  it('validates both directions and records metadata without leaking user text', async () => {
    const { router, caller, options, events, handler } = setup();
    await expect(router.invokeFor(caller, { ...request, payload: 123 }, options)).rejects.toThrow(
      'INPUT_INVALID'
    );
    expect(handler).not.toHaveBeenCalled();
    handler.mockResolvedValueOnce(4 as never);
    await expect(router.invokeFor(caller, request, options)).rejects.toThrow('OUTPUT_INVALID');
    await router.invokeFor(caller, request, options);
    expect(events.map((e) => e.phase)).toEqual([
      'start',
      'error',
      'start',
      'error',
      'start',
      'success',
    ]);
    expect(events[0].requestId).toBe(events[1].requestId);
    expect(JSON.stringify(events)).not.toContain(request.payload);
  });
  it('does not inherit permissions and checks both sides after wake', async () => {
    const { router, caller, provider, options, handler } = setup();
    await expect(
      router.invokeFor(caller, { ...request, operation: 'private' }, options)
    ).rejects.toThrow('DEPENDENCY_NOT_DECLARED');
    await expect(
      router.invokeFor(caller, { ...request, versionRange: '^3.0.0' }, options)
    ).rejects.toThrow('VERSION_MISMATCH');
    const release = vi.fn();
    await expect(
      router.invokeFor(caller, request, {
        ...options,
        acquire: async () => {
          provider.approvedPermissions = [];
          return release;
        },
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(release).toHaveBeenCalledOnce();
    caller.approvedPermissions = ['commands.execute', 'network.fetch'];
    await expect(router.invokeFor(caller, request, options)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(handler).not.toHaveBeenCalled();
  });
  it('rejects stale results and revokes the activation lease on timeout and removal', async () => {
    vi.useFakeTimers();
    const { router, caller, options, handler } = setup();
    handler.mockImplementation(() => new Promise(() => {}));
    const release = vi.fn();
    const invoke = () =>
      router.invokeFor(caller, request, { ...options, acquire: async () => release });
    const check = expect(invoke()).rejects.toThrow('PLUGIN_CAPABILITY_TIMEOUT');
    await vi.advanceTimersByTimeAsync(100);
    await check;
    const pending = invoke();
    await vi.advanceTimersByTimeAsync(0);
    router.unregister('provider');
    await expect(pending).rejects.toMatchObject({ code: 'PLUGIN_DISABLED' });
    expect(release).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('fails fast on runtime dependency cycles', async () => {
    const { router, caller, provider, options } = setup();
    provider.manifest.dependencies = [{ capability: 'return' }];
    provider.approvedPermissions = [...provider.approvedPermissions, 'commands.execute'];
    router.register('client', [{ id: 'return', kind: 'service', operations: ['run'] }]);
    router.registerInvokeHandler('provider', cap.id, async () =>
      router.invokeFor(provider, { capabilityId: 'return', operation: 'run' }, options)
    );
    await expect(router.invokeFor(caller, request, options)).rejects.toThrow(
      'PLUGIN_CAPABILITY_CYCLE'
    );
  });
  it('uses a scoped file handle, checks revocation, and drops handles after completion', async () => {
    const { router, caller, options } = setup();
    const files = new FileGrantService();
    const rootPath = __dirname;
    const targetPath = 'capability_router.test.ts';
    const original = await readFile(path.join(rootPath, targetPath));
    const grant = files.create('client', {
      rootPath,
      purpose: 'plugin-data',
      accessMode: 'read',
      maxBytes: original.length,
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    });
    router.register('provider', [
      { ...cap, operationContracts: { run: { version: '2.0.0', inputSchema: { type: 'file' } } } },
    ]);
    let handle = '';
    let revoke = false;
    router.registerInvokeHandler('provider', cap.id, async ({ payload }) => {
      handle = (payload as { handle: string }).handle;
      expect(payload).toEqual({ handle, size: original.length });
      expect(() => router.readGrant('other', handle, 0, 8)).toThrow('GRANT_DENIED');
      expect(() => router.readGrant('provider', handle, 0, 1048577)).toThrow('RANGE_INVALID');
      expect(Buffer.from(router.readGrant('provider', handle, 1, 8))).toEqual(
        original.subarray(1, 9)
      );
      if (revoke) {
        files.revoke('client', grant.id);
        expect(() => router.readGrant('provider', handle, 0, 8)).toThrow('GRANT_DENIED');
      }
      return 'done';
    });
    const invoke = () =>
      router.invokeFor(
        caller,
        { ...request, payload: { grantId: grant.id, targetPath } },
        { ...options, files }
      );
    await expect(invoke()).resolves.toBe('done');
    expect(() => router.readGrant('provider', handle, 0, 8)).toThrow('GRANT_DENIED');
    revoke = true;
    await invoke();
    await expect(invoke()).rejects.toMatchObject({ code: 'FILE_NOT_GRANTED' });
  });
});

it('correlates image OCR, translation, Markdown and knowledge save without exposing input or grant metadata', async () => {
  const { router, caller, options, records, events } = setup();
  const permissions = ['commands.execute', 'files.read', 'storage.self'];
  const providers = ['image.ocr', 'document.markdown', 'knowledge.save'];
  caller.manifest.dependencies = [
    ...caller.manifest.dependencies!,
    ...providers.map((capability) => ({ capability })),
  ];
  for (const id of providers) {
    const pluginId = id + '.plugin';
    records.set(pluginId, {
      manifest: { id: pluginId },
      enabled: true,
      approvedPermissions: permissions,
    });
    router.register(pluginId, [
      {
        id,
        kind: 'service',
        operations: ['run'],
        operationContracts: {
          run: {
            inputSchema: id === 'image.ocr' ? { type: 'file' } : { type: 'string' },
            outputSchema: { type: 'string' },
          },
        },
      },
    ]);
  }
  const files = new FileGrantService();
  const grant = files.create('client', {
    purpose: 'plugin-data',
    rootPath: __dirname,
    accessMode: 'read',
    maxBytes: 1000000,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
  router.registerInvokeHandler('image.ocr.plugin', 'image.ocr', async ({ payload }) => {
    const { handle } = payload as { handle: string };
    expect(router.readGrant('image.ocr.plugin', handle, 0, 8)).toHaveLength(8);
    return 'confidential OCR output';
  });
  router.registerInvokeHandler(
    'document.markdown.plugin',
    'document.markdown',
    async ({ payload }) => '# ' + payload
  );
  const save = vi.fn(async ({ payload }) => String(payload));
  router.registerInvokeHandler('knowledge.save.plugin', 'knowledge.save', save);
  const traceId = '91dee5c9-26f9-4c1f-b7ee-024bfb4ad704';
  let data: unknown = { grantId: grant.id, targetPath: 'capability_router.test.ts' };
  for (const capabilityId of [providers[0], cap.id, providers[1], providers[2]]) {
    data = await router.invokeFor(
      caller,
      { capabilityId, operation: 'run', payload: data },
      { ...options, files, traceId }
    );
  }
  expect(data).toBe('# translated');
  expect(save).toHaveBeenCalledOnce();
  expect(events).toHaveLength(8);
  expect(events.every((e) => e.traceId === traceId)).toBe(true);
  expect(new Set(events.map((e) => e.requestId)).size).toBe(4);
  expect(JSON.stringify(events)).not.toMatch(
    /confidential|translated|capability_router.test|grantId/
  );
  expect(JSON.stringify(events)).not.toContain(grant.id);
});

it('denies raw grant forwarding, undeclared input and oversized payloads before invoking a handler', async () => {
  const { router, caller, options, handler } = setup();
  await expect(
    router.invokeFor(caller, { ...request, payload: { nested: { grantId: 'secret' } } }, options)
  ).rejects.toThrow('GRANT_DENIED');
  await expect(
    router.invokeFor(caller, { ...request, payload: 'x'.repeat(1048577) }, options)
  ).rejects.toThrow('PAYLOAD_LIMIT');
  expect(handler).not.toHaveBeenCalled();
});
it('releases a lease that resolves after cancellation and ignores late work', async () => {
  const { router, caller, options, handler } = setup();
  const abort = new AbortController();
  const release = vi.fn();
  let finish!: (release: () => void) => void;
  const pending = router.invokeFor(caller, request, {
    ...options,
    signal: abort.signal,
    acquire: () =>
      new Promise((r) => {
        finish = r;
      }),
  });
  abort.abort();
  await expect(pending).rejects.toMatchObject({ code: 'JOB_CANCELLED' });
  finish(release);
  await Promise.resolve();
  expect(release).toHaveBeenCalledOnce();
  expect(handler).not.toHaveBeenCalled();
});
it('rejects unapproved results after a permission change and masks provider error text', async () => {
  const { router, caller, provider, options, handler } = setup();
  handler.mockRejectedValueOnce(new Error('sensitive internal error'));
  await expect(router.invokeFor(caller, request, options)).rejects.toThrow(
    'PLUGIN_CAPABILITY_FAILED'
  );
  handler.mockImplementationOnce(async () => {
    provider.approvedPermissions = [];
    return 'late';
  });
  await expect(router.invokeFor(caller, request, options)).rejects.toMatchObject({
    code: 'PERMISSION_DENIED',
  });
});

it('reads a multi-chunk file only for the authorized provider and removes the handle on abort', async () => {
  const { router, caller, options, provider } = setup();
  const files = new FileGrantService();
  const rootPath = await mkdtemp(path.join(tmpdir(), 'guyantools-capability-'));
  const targetPath = 'sample.bin';
  const file = path.join(rootPath, targetPath);
  const data = Buffer.alloc(1048576 + 37, 0x4d);
  await writeFile(file, data);
  try {
    const grant = files.create('client', {
      rootPath,
      purpose: 'plugin-data',
      accessMode: 'read',
      maxBytes: data.length,
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    });
    router.register('provider', [
      {
        ...cap,
        operationContracts: {
          run: {
            version: '2.0.0',
            inputSchema: {
              type: 'object',
              required: ['input'],
              properties: { input: { type: 'file' } },
            },
            timeoutMs: 3000,
          },
        },
      },
    ]);
    const abort = new AbortController();
    let handle = '';
    const handler = vi.fn(async ({ payload }) => {
      handle = payload.input.handle;
      expect(payload.input.size).toBe(data.length);
      expect(router.readGrant('provider', handle, 0, 1048576)).toHaveLength(1048576);
      expect(router.readGrant('provider', handle, 1048576, 100)).toHaveLength(37);
      provider.approvedPermissions = [];
      expect(() => router.readGrant('provider', handle, 0, 1)).toThrow('PERMISSION_DENIED');
      abort.abort();
    });
    router.registerInvokeHandler('provider', cap.id, handler);
    await expect(
      router.invokeFor(
        caller,
        { ...request, payload: { input: { grantId: grant.id, targetPath } } },
        { ...options, files, signal: abort.signal }
      )
    ).rejects.toMatchObject({ code: 'JOB_CANCELLED' });
    expect(handler).toHaveBeenCalledOnce();
    expect(() => router.readGrant('provider', handle, 0, 1)).toThrow('GRANT_DENIED');
  } finally {
    await unlink(file);
    await rmdir(rootPath);
  }
});
