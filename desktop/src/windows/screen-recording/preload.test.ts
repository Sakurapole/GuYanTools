import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { createDefaultAppConfig } from '@/contracts/app_config';
import type { ScreenRecordingApi } from '@/contracts/screen_recording';

it('forwards only the current recording window appearance and releases its listener', async () => {
  const ipcRenderer = new EventEmitter();
  const exposeInMainWorld = vi.fn<(name: string, api: ScreenRecordingApi) => void>();
  vi.doMock('electron', () => ({ ipcRenderer, contextBridge: { exposeInMainWorld } }));
  try {
    await import('./preload');
    const [name, api] = exposeInMainWorld.mock.calls[0];
    expect(name).toBe('screenRecording');
    expect(Object.keys(api).sort()).toEqual(['onAppearanceChanged', 'save', 'setup']);
    const listener = vi.fn();
    const release = api.onAppearanceChanged(listener);
    const config = createDefaultAppConfig();
    config.appearance.surfaceMode = 'liquid-glass';
    config.appearance.theme = 'dark';
    ipcRenderer.emit('app-config:changed', {}, config);
    expect(listener.mock.calls).toEqual([[{ theme: 'dark', surfaceMode: 'liquid-glass' }]]);
    release();
    expect(ipcRenderer.listenerCount('app-config:changed')).toBe(0);
  } finally {
    vi.doUnmock('electron');
  }
});
