import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { expect, it } from 'vitest';
import {
  NATIVE_SCREENSHOT_CHANNELS,
  NATIVE_SCREENSHOT_PLUGIN_ID,
} from '../../contracts/native_screenshot';
import { NativeRuntimeManager } from '../native-runtime/manager';
import { spawnNativeRuntimeProcess } from '../native-runtime/supervisor';

// Requires a built binary. Probe only the hidden UI and invalid grants.
it.runIf(process.platform === 'win32' && process.env.GUYANTOOLS_TEST_SCREENSHOT_PREWARM === '1')(
  'acknowledges a hidden window after the old 30s session timeout with no polling',
  async () => {
    const id = NATIVE_SCREENSHOT_PLUGIN_ID;
    const rootPath = resolve(
      process.env.GUYANTOOLS_TEST_SCREENSHOT_ROOT ?? 'resources/screenshot-native'
    );
    const channels: string[] = [];
    const manager = new NativeRuntimeManager({
      createProcess: (context) => spawnNativeRuntimeProcess({ ...context, rootPath }),
      onRequest: async (_, message) => {
        channels.push(message.channel);
        return { accepted: false };
      },
    });
    try {
      const runtime = await manager.start(
        id,
        {
          backend: 'slint',
          tokensVersion: '1.0.0',
          protocolVersion: 1,
          entry: { win32: 'bin/screenshot-native.exe' },
          windows: [{ id: 'capture-overlay', role: 'overlay' }],
        },
        1,
        rootPath
      );
      const pid = runtime.summary().pid;
      expect(pid).toBeGreaterThan(0);
      const prepare = () => runtime.invoke(NATIVE_SCREENSHOT_CHANNELS.prepare, {});
      await expect(prepare()).resolves.toMatchObject({ accepted: true });
      // An unbound recording cannot be controlled just by guessing its ID.
      await expect(
        runtime.invoke(NATIVE_SCREENSHOT_CHANNELS.recordStop, {
          recordingId: 'stale-recording',
        })
      ).resolves.toEqual({ accepted: false });
      await expect(
        runtime.invoke(NATIVE_SCREENSHOT_CHANNELS.recordOpen, {
          sessionId: 'no-session',
        })
      ).rejects.toThrow();
      await wait(31_000);
      await expect(prepare()).resolves.toMatchObject({ accepted: true });
      expect(manager.get(id)?.summary().pid).toBe(pid);
      expect(channels).toEqual([]);
    } finally {
      await manager.stopAll('test-complete');
    }
  },
  60_000
);
