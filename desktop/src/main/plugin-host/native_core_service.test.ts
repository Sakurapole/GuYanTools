import { describe, expect, it } from 'vitest';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import { NativeCoreService } from './native_core_service';

function record(approvedPermissions: string[] = ['ui.contribute']) {
  return {
    manifest: {
      id: 'guyantools.native-core-test',
      version: '0.1.0',
      runtime: 'worker',
      workerRuntime: 'pooled',
      permissions: ['ui.contribute', 'native.execute'],
      nativeCore: {
        engine: 'native-process',
        protocolVersion: 1,
        methods: ['stats.summary'],
        artifacts: {
          'win32-x64-msvc': {
            path: 'native/win32-x64-msvc/core.exe',
            sha256: 'a'.repeat(64),
          },
        },
      },
    },
    approvedPermissions,
    resolvedEntryPaths: { worker: 'C:/plugin/dist/worker.js' },
  } as unknown as InstalledPluginRecord;
}

describe('NativeCoreService', () => {
  it('rejects an unapproved native core before starting a process', async () => {
    const service = new NativeCoreService({ onEvent: () => undefined });
    await expect(service.invoke(record(), 'stats.summary')).rejects.toThrow(
      'NATIVE_CORE_PERMISSION_DENIED'
    );
  });

  it('rejects methods that are not declared by the plugin', async () => {
    const service = new NativeCoreService({ onEvent: () => undefined });
    await expect(
      service.invoke(record(['ui.contribute', 'native.execute']), 'stats.missing')
    ).rejects.toThrow('NATIVE_CORE_METHOD_DENIED');
  });
});
