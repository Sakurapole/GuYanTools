import { describe, expect, it } from 'vitest';
import { createNativeDocumentCoreApi, validateNativeCoreDeclaration } from '../src/native_core';

const artifact = {
  path: 'native/win32-x64-msvc/download-core.exe',
  sha256: 'a'.repeat(64),
};

describe('native core declaration', () => {
  it('accepts a process backend with a platform artifact', () => {
    expect(() =>
      validateNativeCoreDeclaration({
        engine: 'native-process',
        protocolVersion: 1,
        methods: ['download.queue.get'],
        artifacts: { 'win32-x64-msvc': artifact },
      })
    ).not.toThrow();
  });

  it('requires Node-API minimum version for node-api backends', () => {
    expect(() =>
      validateNativeCoreDeclaration({
        engine: 'node-api',
        protocolVersion: 1,
        methods: ['stats.summary'],
        artifacts: { 'win32-x64-msvc': { ...artifact, path: 'native/win32-x64-msvc/core.node' } },
      })
    ).toThrow('PLUGIN_NATIVE_CORE_NODE_API_INVALID');
  });

  it('rejects paths that escape the plugin package', () => {
    expect(() =>
      validateNativeCoreDeclaration({
        engine: 'native-process',
        protocolVersion: 1,
        methods: ['download.queue.get'],
        artifacts: { 'win32-x64-msvc': { ...artifact, path: '../download-core.exe' } },
      })
    ).toThrow('PLUGIN_NATIVE_CORE_ARTIFACT_INVALID');
  });
});

describe('embedded document core facade', () => {
  it('maps document operations to nativeCore methods without opening a window', async () => {
    const calls: Array<[string, unknown]> = [];
    const api = createNativeDocumentCoreApi({
      invoke: async (method, payload) => {
        calls.push([method, payload]);
        return { sessionId: 'session-1', version: 1, hash: 'hash', sizeBytes: 3 };
      },
      onEvent: () => () => {},
    });

    await api.open({ sessionId: 'session-1', bytesBase64: 'YWJj', fileName: 'a.txt' });
    await api.readRange('session-1', 0, 2);
    await api.applyEdit('session-1', { start: 0, end: 1 }, 'x');
    await api.snapshot('session-1');
    await api.markSaved('session-1');
    await api.close('session-1');

    expect(calls.map(([method]) => method)).toEqual([
      'document.open',
      'document.read-range',
      'document.apply-edit',
      'document.snapshot',
      'document.mark-saved',
      'document.close',
    ]);
    expect(calls[2][1]).toEqual({
      sessionId: 'session-1',
      range: { start: 0, end: 1 },
      inserted: 'x',
    });
  });
});
