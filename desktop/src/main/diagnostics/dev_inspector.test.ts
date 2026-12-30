import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MAIN_INSPECT_PORT,
  DEFAULT_PLUGIN_INSPECT_PORT_BASE,
  DEFAULT_SYNC_INSPECT_PORT,
  buildDevToolsFrontendUrl,
  closeDevInspectorIfActive,
  createWorkerInspectorAllocator,
  ensureMainInspectorUrl,
  hasNetworkInspectionFlag,
  isDevInspectorEnabled,
  isNodeInspectorBannerLine,
  isWorkerInspectorEnabled,
} from './dev_inspector';

describe('dev_inspector', () => {
  it('enables inspector flags only when unpackaged and explicitly requested', () => {
    expect(isDevInspectorEnabled(false, { GUYANTOOLS_DEV_INSPECT: '1' })).toBe(true);
    expect(isDevInspectorEnabled(true, { GUYANTOOLS_DEV_INSPECT: '1' })).toBe(false);
    expect(isDevInspectorEnabled(false, {})).toBe(false);

    expect(isWorkerInspectorEnabled(false, { GUYANTOOLS_DEV_INSPECT: '1' })).toBe(true);
    expect(
      isWorkerInspectorEnabled(false, {
        GUYANTOOLS_DEV_INSPECT: '1',
        GUYANTOOLS_DEV_INSPECT_WORKERS: '0',
      })
    ).toBe(false);
    expect(isWorkerInspectorEnabled(true, { GUYANTOOLS_DEV_INSPECT: '1' })).toBe(false);
  });

  it('allocates sync and stable plugin worker ports', () => {
    const allocator = createWorkerInspectorAllocator();
    const env = { GUYANTOOLS_DEV_INSPECT: '1' };

    expect(allocator.getExecArgv('sync', { isPackaged: true, env })).toBeUndefined();
    expect(allocator.getExecArgv('sync', { isPackaged: false, env })).toEqual([
      `--inspect=127.0.0.1:${DEFAULT_SYNC_INSPECT_PORT}`,
      '--experimental-network-inspection',
      '--enable-source-maps',
    ]);
    expect(
      allocator.getExecArgv('sync', {
        isPackaged: false,
        env: { ...env, GUYANTOOLS_DEV_INSPECT_SYNC_PORT: '9330' },
      })
    ).toEqual([
      '--inspect=127.0.0.1:9330',
      '--experimental-network-inspection',
      '--enable-source-maps',
    ]);

    expect(
      allocator.getExecArgv('plugin', { isPackaged: false, pluginId: 'demo.a', env })
    ).toEqual([
      `--inspect=127.0.0.1:${DEFAULT_PLUGIN_INSPECT_PORT_BASE}`,
      '--experimental-network-inspection',
      '--enable-source-maps',
    ]);
    expect(
      allocator.getExecArgv('plugin', { isPackaged: false, pluginId: 'demo.b', env })
    ).toEqual([
      `--inspect=127.0.0.1:${DEFAULT_PLUGIN_INSPECT_PORT_BASE + 1}`,
      '--experimental-network-inspection',
      '--enable-source-maps',
    ]);
    expect(
      allocator.getExecArgv('plugin', { isPackaged: false, pluginId: 'demo.a', env })
    ).toEqual([
      `--inspect=127.0.0.1:${DEFAULT_PLUGIN_INSPECT_PORT_BASE}`,
      '--experimental-network-inspection',
      '--enable-source-maps',
    ]);
  });

  it('recognizes node inspector stderr status banners without matching real errors', () => {
    expect(
      isNodeInspectorBannerLine('Debugger listening on ws://127.0.0.1:9231/abc-123\r')
    ).toBe(true);
    expect(
      isNodeInspectorBannerLine('For help, see: https://nodejs.org/learn/getting-started/debugging')
    ).toBe(true);
    expect(isNodeInspectorBannerLine('Debugger attached.')).toBe(true);
    expect(isNodeInspectorBannerLine('Waiting for the debugger to disconnect...')).toBe(true);
    expect(isNodeInspectorBannerLine('TypeError: cannot read properties of undefined')).toBe(false);
    expect(isNodeInspectorBannerLine('Error: Debugger listening failed')).toBe(false);
  });

  it('builds a DevTools js_app URL without percent-encoding the ws target', () => {
    const url = buildDevToolsFrontendUrl('ws://127.0.0.1:9229/abc-123');
    expect(url).toBe(
      'devtools://devtools/bundled/js_app.html?experiments=true&v8only=true&ws=127.0.0.1:9229/abc-123'
    );
    expect(() => buildDevToolsFrontendUrl('http://127.0.0.1:9229/abc')).toThrow(
      /Invalid inspector WebSocket URL/
    );
  });

  it('detects network inspection support from argv, execArgv, or env', () => {
    expect(hasNetworkInspectionFlag([], [], {})).toBe(false);
    expect(hasNetworkInspectionFlag(['--experimental-network-inspection'], [], {})).toBe(true);
    expect(hasNetworkInspectionFlag([], ['--experimental-network-inspection'], {})).toBe(true);
    expect(hasNetworkInspectionFlag([], [], { GUYANTOOLS_DEV_INSPECT: '1' })).toBe(true);
  });

  it('opens or reuses the main inspector URL and falls back to port 0 on conflict', () => {
    const existingOpen = vi.fn();
    expect(
      ensureMainInspectorUrl(false, {
        inspectorApi: { url: () => 'ws://127.0.0.1:9229/existing', open: existingOpen },
      })
    ).toBe('ws://127.0.0.1:9229/existing');
    expect(existingOpen).not.toHaveBeenCalled();

    let currentUrl: string | undefined;
    const conflictOpen = vi.fn((port: number) => {
      if (port === DEFAULT_MAIN_INSPECT_PORT) {
        throw new Error('EADDRINUSE');
      }
      currentUrl = 'ws://127.0.0.1:54321/fallback';
      return { [Symbol.dispose]: vi.fn() };
    });
    expect(
      ensureMainInspectorUrl(false, {
        inspectorApi: { url: () => currentUrl, open: conflictOpen },
      })
    ).toBe('ws://127.0.0.1:54321/fallback');
    expect(conflictOpen).toHaveBeenNthCalledWith(1, DEFAULT_MAIN_INSPECT_PORT, '127.0.0.1', false);
    expect(conflictOpen).toHaveBeenNthCalledWith(2, 0, '127.0.0.1', false);

    expect(() =>
      ensureMainInspectorUrl(true, {
        inspectorApi: { url: () => undefined, open: existingOpen },
      })
    ).toThrow('DEV_INSPECTOR_DISABLED');
  });

  it('closes the active inspector in any unpackaged run and never when packaged', () => {
    const close = vi.fn();
    const activeApi = { url: () => 'ws://127.0.0.1:9229/session', close };
    const inactiveApi = { url: (): undefined => undefined, close };

    expect(closeDevInspectorIfActive(true, { GUYANTOOLS_DEV_INSPECT: '1' }, activeApi)).toBe(false);
    expect(closeDevInspectorIfActive(false, { GUYANTOOLS_DEV_INSPECT: '1' }, inactiveApi)).toBe(
      false
    );
    expect(close).not.toHaveBeenCalled();

    expect(closeDevInspectorIfActive(false, {}, activeApi)).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
