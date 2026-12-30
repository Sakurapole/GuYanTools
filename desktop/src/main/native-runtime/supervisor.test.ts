import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { NativeRuntimeManifest } from '@/contracts/native_runtime';
import { spawnNativeRuntimeProcess } from './supervisor';

const fakeRoot = path.resolve(process.cwd(), '..', 'native_apps', 'apps', 'fake-native-runtime', 'target', 'debug');
const fakeExecutable = path.join(fakeRoot, 'guyantools-fake-native-runtime.exe');
const hasFakeExecutable = fs.existsSync(fakeExecutable);

describe('NativeRuntimeSupervisor', () => {
  it.skipIf(!hasFakeExecutable)('starts the Rust fake process and completes the Named Pipe handshake', async () => {
    const manifest: NativeRuntimeManifest = {
      backend: 'slint',
      protocolVersion: 1,
      tokensVersion: '1.0.0',
      entry: { win32: 'guyantools-fake-native-runtime.exe' },
      windows: [{ id: 'fake', role: 'tool-window' }],
    };
    const log = vi.fn();
    const process = await spawnNativeRuntimeProcess({
      pluginId: 'guyantools.native-test',
      generation: 9,
      manifest,
      rootPath: fakeRoot,
      resolvedEntryPath: fakeExecutable,
      log,
    });
    let unsubscribe: () => void = () => {};
    let clearReadyTimeout: () => void = () => {};
    const readyMessage = new Promise<import('@/contracts/native_runtime').NativeRuntimeMessage>(
      (resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error('Timed out waiting for runtime.fake.ready')),
          2_000
        );
        clearReadyTimeout = () => clearTimeout(timeout);
        unsubscribe = process.onMessage((message) => {
          if (message.type === 'event' && message.channel === 'runtime.fake.ready') {
            clearTimeout(timeout);
            resolve(message);
          }
        });
      }
    );
    const exited = new Promise<number | null>((resolve) => process.onExit(resolve));
    try {
      await process.waitForReady?.();
      await expect(readyMessage).resolves.toEqual(expect.objectContaining({
        type: 'event',
        channel: 'runtime.fake.ready',
        sequence: 1,
      }));
      await vi.waitFor(() => {
        expect(log).toHaveBeenCalledWith('info', 'native runtime stdout');
        expect(log).toHaveBeenCalledWith('error', 'native runtime stderr');
      });
    } finally {
      clearReadyTimeout();
      process.kill();
      await expect(exited).resolves.toBeNull();
      unsubscribe();
    }
  });
});
