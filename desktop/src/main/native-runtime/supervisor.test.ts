import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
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
    const process = await spawnNativeRuntimeProcess({
      pluginId: 'guyantools.native-test',
      generation: 9,
      manifest,
      rootPath: fakeRoot,
      resolvedEntryPath: fakeExecutable,
    });
    const messages: Array<import('@/contracts/native_runtime').NativeRuntimeMessage> = [];
    const unsubscribe = process.onMessage((message) => messages.push(message));
    await process.waitForReady?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(messages).toContainEqual(expect.objectContaining({
      type: 'event',
      channel: 'runtime.fake.ready',
      sequence: 1,
    }));
    const exited = new Promise<number | null>((resolve) => process.onExit(resolve));
    process.kill();
    await expect(exited).resolves.toBeNull();
    unsubscribe();
  });
});
