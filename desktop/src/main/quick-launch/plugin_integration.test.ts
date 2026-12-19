import { beforeEach, describe, it, expect, vi } from 'vitest';
import { QuickLaunchService } from './service';
import {
  QUICK_LAUNCH_PROVIDER_DISPLAY_ORDER,
  type QuickLaunchResult,
} from '@/contracts/quick_launch';
const { execute, copy, record, other, openWindow, config } = vi.hoisted(() => ({
  execute: vi.fn(),
  copy: vi.fn(),
  record: vi.fn(),
  other: vi.fn(),
  openWindow: vi.fn(),
  config: { features: { quickLaunch: { enabled: true, enabledProviders: ['plugin', 'app'] } } },
}));
vi.mock('electron', () => ({ clipboard: { writeText: copy } }));
vi.mock('@/main/app-config/manager', () => ({
  appConfigManager: { getConfig: async () => config, getCachedConfig: () => config },
}));
vi.mock('@/main/plugin-host', () => ({
  pluginHost: {
    executePluginCommand: execute,
    openPluginWindow: openWindow,
    listPages: (): never[] => [],
    listPluginWindows: (): never[] => [],
    listPlugins: () => [
      {
        enabled: true,
        status: 'enabled',
        approvedPermissions: ['commands.execute'],
        manifest: {
          id: 'demo',
          displayName: 'Demo',
          contributes: {
            commands: [{ id: 'demo.find', title: 'Find' }],
            quickLaunch: [
              {
                id: 'find',
                commandId: 'demo.find',
                title: 'Translate',
                dynamic: true,
                match: { type: 'text' },
              },
            ],
          },
        },
      },
    ],
  },
}));
vi.mock('./history_store', () => ({
  quickLaunchHistoryStore: { decorate: (rows: QuickLaunchResult[]) => rows, record },
}));
vi.mock('./window', () => ({}));
vi.mock('@/main/workspace-window/manager', () => ({}));
vi.mock('./everything_client', () => ({}));
vi.mock('./providers/app_provider', () => ({ appProvider: { id: 'app', search: other } }));
vi.mock('./providers/internal_route_provider', () => ({
  internalRouteProvider: { id: 'internal-route' },
}));
vi.mock('./providers/terminal_provider', () => ({ terminalProvider: { id: 'terminal' } }));
vi.mock('./providers/ssh_provider', () => ({ sshProvider: { id: 'ssh' } }));
vi.mock('./providers/ftp_provider', () => ({ ftpProvider: { id: 'ftp' } }));
vi.mock('./providers/todo_provider', () => ({ todoProvider: { id: 'todo' } }));
vi.mock('./providers/knowledge_provider', () => ({ knowledgeProvider: { id: 'knowledge' } }));
vi.mock('./providers/everything_file_provider', () => ({ everythingFileProvider: { id: 'file' } }));
const row = {
  id: 'one',
  title: 'Translation',
  actions: [{ type: 'copy', label: 'Copy', text: 'Hello' }],
};
async function start(service: QuickLaunchService) {
  const { results } = await service.search({ query: 'secret', providers: ['plugin'] });
  expect(execute).not.toHaveBeenCalled();
  expect(results[0].confirmation).toContain('demo');
  const feedback = await service.execute(results[0]);
  if (!feedback || !feedback.live) throw Error('Expected opt in');
  return feedback.live.token;
}
beforeEach(() => {
  config.features.quickLaunch.enabled = true;
  vi.resetAllMocks();
  execute.mockResolvedValue({ accepted: true, result: [row] });
  other.mockResolvedValue([]);
});
describe('quick launch service', () => {
  it('keeps general file results after every other provider section', () => {
    expect(QUICK_LAUNCH_PROVIDER_DISPLAY_ORDER.at(-1)).toBe('file');
  });

  it('opens a registered plugin window from a quick-launch action', async () => {
    const service = new QuickLaunchService();
    await service.execute({
      id: 'plugin-window:demo:player',
      providerId: 'plugin',
      title: '播放器',
      score: 100,
      action: { type: 'open-plugin-window', pluginId: 'demo', windowId: 'player' },
    });
    expect(openWindow).toHaveBeenCalledWith('demo', 'player');
  });

  it('keeps opted-in input within the selected provider, copies by token and avoids history', async () => {
    const service = new QuickLaunchService();
    const liveToken = await start(service);
    const { results } = await service.search({ query: 'secret', liveToken });
    expect(results).toHaveLength(1);
    expect(other).not.toHaveBeenCalled();
    expect(await service.execute(results[0])).toEqual({ output: '已复制' });
    expect(copy).toHaveBeenCalledWith('Hello');
    expect(record).not.toHaveBeenCalled();
    service.resetPluginInput();
    await expect(service.execute(results[0])).rejects.toThrow();
  });
  it('revokes issued selections when disabled', async () => {
    const service = new QuickLaunchService();
    const liveToken = await start(service);
    const { results } = await service.search({ query: 'secret', liveToken });
    config.features.quickLaunch.enabled = false;
    await expect(service.execute(results[0])).rejects.toThrow();
    config.features.quickLaunch.enabled = true;
    await expect(service.execute(results[0])).rejects.toThrow();
    expect(copy).not.toHaveBeenCalled();
  });
  it('cancels previous searches and suppresses stale incremental results and private errors', async () => {
    const service = new QuickLaunchService();
    const liveToken = await start(service);
    const wait = Promise.withResolvers<unknown>();
    execute.mockReturnValueOnce(wait.promise);
    const onResult = vi.fn();
    const old = service.search({ query: 'old', liveToken }, undefined, onResult);
    await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
    await service.search({ query: '', cancel: true, liveToken });
    expect((await old).results).toEqual([]);
    wait.resolve({ accepted: true, result: [row] });
    expect(onResult).not.toHaveBeenCalled();
    execute.mockRejectedValueOnce(new Error('private text'));
    const response = await service.search({ query: 'current', liveToken });
    expect(response.errors).toHaveLength(1);
    expect(JSON.stringify(response.errors)).not.toContain('private text');
  });
});
