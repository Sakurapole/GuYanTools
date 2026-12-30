import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import type { MusicHostApi, MusicSong } from '@/contracts/music';
import { MusicService } from './music_service';
import { MusicSourceRegistry } from './music_source_registry';

const handlers = new Map<string, (...args: unknown[]) => unknown>();
const sender = { id: 1, mainFrame: {} };
const event = { sender, senderFrame: sender.mainFrame };
let api: MusicHostApi;
const registry = new MusicSourceRegistry();
const service = new MusicService(registry);

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld(name: string, value: unknown) {
      if (name === 'musicApi') api = value as MusicHostApi;
    },
  },
  ipcMain: {
    handle: (key: string, fn: (...args: unknown[]) => unknown) => handlers.set(key, fn),
    on: vi.fn(),
  },
  ipcRenderer: Object.assign(new EventEmitter(), {
    invoke: async (channel: string, ...args: unknown[]) => handlers.get(channel)!(event, ...args),
  }),
  BrowserWindow: class {},
  webContents: {},
}));
vi.mock('../android-tools', () => ({
  androidAdbService: { onDevicesChanged: vi.fn() },
  androidScrcpyService: { onSessionEvent: vi.fn() },
}));
vi.mock('../plugin-host/knowledge_editor_sessions', () => ({ knowledgeEditorSessions: {} }));
vi.mock('../app-config/manager', () => ({ appConfigManager: {} }));
vi.mock('../plugin-host/index', () => ({
  pluginHost: {
    getMusicSourceFavorite: service.getFavoriteState.bind(service),
    mutateMusicSourceCollection: service.mutateCollection.bind(service),
  },
}));

it('routes account actions through the main preload and rejects foreign senders and invalid writes', async () => {
  vi.stubGlobal('window', { addEventListener: vi.fn() });
  try {
    const { registerPluginHostIpcHandlers } = await import('../plugin-host/ipc');
    registerPluginHostIpcHandlers(
      () => ({ webContents: sender }) as unknown as Electron.BrowserWindow
    );
    await import('../../preload');
    const mutateCollection = vi.fn(async (): Promise<void> => {});
    registry.register({
      id: 'demo',
      displayName: 'Demo',
      capabilities: ['mutations'],
      getFavoriteState: async (id) => id === '7',
      mutateCollection,
    });
    const track: MusicSong = {
      ref: 'demo:7',
      sourceId: 'demo',
      sourceSongId: '7',
      title: 'Song',
      artists: [],
      availability: 'unknown',
    };
    await expect(api.getSourceFavorite('demo', '7')).resolves.toBe(true);
    const change = { action: 'setFavorite', liked: false } as const;
    await api.mutateSourceCollection(track, change);
    expect(mutateCollection).toHaveBeenCalledWith(
      expect.objectContaining({ sourceSongId: '7' }),
      change
    );
    const write = handlers.get('music:sources:mutate')!;
    expect(() => write({ sender: { id: 2 } }, track, change)).toThrow('PLUGIN_HOST_ONLY');
    expect(() => write({ sender, senderFrame: {} }, track, change)).toThrow('REMOTE_FRAME_DENIED');
    expect(() => write(event, track, { action: 'setFavorite', liked: 'true' })).toThrow(
      'MUSIC_SOURCE_MUTATION_INVALID'
    );
    expect(() => write(event, track, { action: 'addToPlaylist', playlistId: ' ' })).toThrow(
      'MUSIC_SOURCE_MUTATION_INVALID'
    );
    expect(mutateCollection).toHaveBeenCalledTimes(1);
  } finally {
    registry.clear();
    vi.unstubAllGlobals();
  }
});
