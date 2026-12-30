import { EventEmitter } from 'node:events';
import type { BrowserWindow } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginSplashAnimationSourceDescriptor } from '@/contracts/plugin_host';
import type { SplashAnimationCatalogPayload } from '@/contracts/splash';

const trace = vi.hoisted(() => ({
  loads: [] as URL[],
  shown: [] as string[],
  destroyed: [] as string[],
  messages: [] as { channel: string; payload: unknown }[],
  failed: false,
}));

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  class Window extends EventEmitter {
    url = '';
    webContents = {
      send: (channel: string, payload: unknown) => trace.messages.push({ channel, payload }),
    };
    async loadURL(url: string) {
      this.url = url;
      trace.loads.push(new URL(url));
      if (trace.failed && url.includes('guyantoolsSplash')) throw new Error('unreadable entry');
    }
    loadFile(file: string, { query }: { query: Record<string, string> }) {
      return this.loadURL('file:///splash.html?' + new URLSearchParams(query));
    }
    isDestroyed() {
      return false;
    }
    setBounds() {}
    show() {
      trace.shown.push(this.url);
    }
    showInactive() {
      trace.shown.push(this.url);
    }
    destroy() {
      trace.destroyed.push(this.url);
      this.emit('closed');
    }
    close() {
      this.destroy();
    }
  }
  return {
    BrowserWindow: Window,
    app: { getVersion: () => '1.0' },
    ipcMain: { handle: vi.fn(), removeHandler: vi.fn() },
  };
});
vi.mock('../plugin-host/splash_projects', () => ({
  splashPagePreferences: () => ({ sandbox: true }),
  bindSplashPage: vi.fn(),
}));

import createSplash from './splash_window';

const plugin: PluginSplashAnimationSourceDescriptor = {
  id: 'test.linea.main',
  pluginId: 'test.linea',
  pluginName: 'Linea',
  title: 'Ink',
  entry: 'splash/index.html',
  entryPath: '/plugins/linea/splash/index.html',
  rootPath: '/plugins/linea',
};

function owner() {
  return Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    getBounds: () => ({ x: 0, y: 0, width: 1366, height: 768 }),
    showInactive: () => trace.shown.push('owner'),
  }) as unknown as BrowserWindow;
}

function catalog() {
  return trace.messages.find((m) => m.channel === 'splash:animation-catalog')!
    .payload as SplashAnimationCatalogPayload;
}

describe('first splash navigation', () => {
  beforeEach(() => {
    vi.stubGlobal('MAIN_WINDOW_VITE_DEV_SERVER_URL', undefined);
    vi.stubGlobal('MAIN_WINDOW_VITE_NAME', 'main_window');
    trace.loads.length = trace.shown.length = trace.destroyed.length = trace.messages.length = 0;
    trace.failed = false;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('presents the selected plugin directly and keeps it through plugin host initialization', async () => {
    const splash = createSplash();
    await splash.create(
      { theme: 'dark', animationMode: 'specific', animationId: plugin.id },
      owner(),
      [plugin]
    );
    expect(trace.loads).toHaveLength(1);
    expect(trace.loads[0].searchParams.get('guyantoolsSplash')).toBe('1');
    expect(trace.shown).toEqual(['owner', trace.loads[0].href]);
    expect(splash.getProgress()).toEqual({ stage: 'database-config', percent: 10, ready: false });
    splash.updateProgress('android-toolchain');
    splash.updateProgress('plugin-host');
    splash.updateProgress('ready');
    expect(trace.loads).toHaveLength(1);
    expect(trace.destroyed).toHaveLength(0);
    expect(catalog()).toMatchObject({ mode: 'specific', animationId: plugin.id });
    expect(JSON.stringify(catalog())).not.toContain('/plugins/linea');
    await splash.close();
    expect(trace.destroyed).toHaveLength(1);
  });

  it.each([
    [0.99, plugin.id],
    [0.33, 'builtin.orbit'],
  ] as const)('draws once in random mode for %s', async (value, id) => {
    const splash = createSplash();
    const random = vi.spyOn(Math, 'random').mockReturnValueOnce(value).mockReturnValue(0.01);
    await splash.create({ theme: 'light', animationMode: 'random' }, owner(), [plugin]);
    expect(random).toHaveBeenCalledTimes(1);
    expect(trace.loads).toHaveLength(1);
    expect(catalog()).toMatchObject({ mode: 'specific', animationId: id });
    const query = trace.loads[0].searchParams;
    if (id === plugin.id) expect(query.get('guyantoolsSplash')).toBe('1');
    else {
      expect(query.get('animationMode')).toBe('specific');
      expect(query.get('animationId')).toBe(id);
    }
    await splash.close();
  });

  it('preserves the explicit built-in choice with the development server', async () => {
    vi.stubGlobal('MAIN_WINDOW_VITE_DEV_SERVER_URL', 'http://127.0.0.1:22001');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
    const splash = createSplash();
    await splash.create(
      { theme: 'light', surfaceMode: 'liquid-glass', language: 'en', animationMode: 'specific', animationId: 'builtin.aurora' },
      owner(),
      [plugin]
    );
    expect(trace.loads).toHaveLength(1);
    expect(trace.loads[0].pathname).toBe('/splash.html');
    expect(trace.loads[0].searchParams.get('lang')).toBe('en');
    expect(trace.loads[0].searchParams.get('animationId')).toBe('builtin.aurora');
    expect(trace.loads[0].searchParams.get('surfaceMode')).toBe('liquid-glass');
    await splash.close();
  });

  it('uses a built-in for a missing ID even when another plugin is available', async () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.99);
    const splash = createSplash();
    await splash.create(
      { theme: 'light', animationMode: 'specific', animationId: 'test.missing' },
      owner(),
      [plugin]
    );
    expect(random).not.toHaveBeenCalled();
    expect(trace.loads).toHaveLength(1);
    expect(trace.loads[0].searchParams.get('animationId')).toBe('builtin.voxel');
    await splash.close();
  });

  it('destroys a failed plugin before presenting the fallback', async () => {
    trace.failed = true;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const splash = createSplash();
    await splash.create(
      { theme: 'light', animationMode: 'specific', animationId: plugin.id },
      owner(),
      [plugin]
    );
    expect(trace.loads).toHaveLength(2);
    expect(trace.destroyed).toEqual([trace.loads[0].href]);
    expect(trace.shown).toEqual(['owner', trace.loads[1].href]);
    expect(catalog().animationId).toBe('builtin.voxel');
    await splash.close();
  });
});
