import { beforeEach, describe, expect, it, vi } from 'vitest';
import hello from '../../../../../examples/hello-plugin/guyantools.plugin.json';
import { executeQuickLaunchPluginCommand, pluginProvider } from './plugin_provider';

const { listPlugins, listPluginWindows, executePluginCommand } = vi.hoisted(() => ({
  listPlugins: vi.fn(),
  listPluginWindows: vi.fn(),
  executePluginCommand: vi.fn(),
}));
vi.mock('@/main/plugin-host', () => ({
  pluginHost: { listPlugins, listPages: (): never[] => [], listPluginWindows, executePluginCommand },
}));

const search = (query: string) => pluginProvider.search({ query, limit: 10 });
const plugin = {
  enabled: true,
  status: 'enabled',
  approvedPermissions: ['commands.execute'],
  manifest: hello,
};

describe('quick launch plugin commands', () => {
  beforeEach(() => {
    listPlugins.mockReturnValue([plugin]);
    listPluginWindows.mockReturnValue([]);
    executePluginCommand.mockReset().mockResolvedValue({ accepted: true, result: 42 });
  });

  it('matches Hello by keyword and keeps its stats command out of public results', async () => {
    const results = await search('打招呼');
    expect(results).toHaveLength(1);
    expect(results[0].keywords).toContain('打招呼');
    expect(results[0].action).toEqual({
      type: 'execute-plugin-command',
      pluginId: hello.id,
      commandId: 'guyantools.hello-plugin.greet',
    });
    expect((await search('')).map((result) => result.action)).toEqual([results[0].action]);
    expect(await search('stats')).toEqual([]);
  });

  it('keeps legacy commands and excludes all restricted purposes even on keyword matches', async () => {
    const restricted = ['widget', 'background', 'automation', 'context', 'internal'];
    const commands = [
      ...restricted.map((visibility) => ({
        id: visibility,
        title: visibility,
        visibility,
        keywords: ['alias'],
      })),
      { id: 'legacy', title: 'Legacy' },
    ];
    listPlugins.mockReturnValue([{ ...plugin, manifest: { ...hello, contributes: { commands } } }]);
    expect(await search('alias')).toEqual([]);
    expect((await search('')).map((result) => result.title)).toEqual(['Legacy']);
  });

  it('exposes registered standalone windows', async () => {
    listPluginWindows.mockReturnValue([
      { pluginId: hello.id, pluginName: 'Hello Plugin', contribution: { id: 'player', title: '播放器', pageId: 'main' } },
    ]);
    const [result] = await search('播放器');
    expect(result.action).toEqual({ type: 'open-plugin-window', pluginId: hello.id, windowId: 'player' });
  });

  it('does not expose commands without approved command permission', async () => {
    listPlugins.mockReturnValue([{ ...plugin, approvedPermissions: [] }]);
    expect(await search('打招呼')).toEqual([]);
  });

  it('rechecks the live manifest before forwarding the original payload to the public host API', async () => {
    const [{ action }] = await search('打招呼');
    if (action.type !== 'execute-plugin-command') throw new Error('Expected a command result');
    const payload = { name: 'Ada' };
    expect(await executeQuickLaunchPluginCommand({ ...action, payload })).toEqual({ output: '42' });
    expect(executePluginCommand).toHaveBeenCalledWith(
      hello.id,
      action.commandId,
      payload,
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );

    const commands = [{ id: action.commandId, title: 'Restricted', visibility: 'widget' }];
    listPlugins.mockReturnValueOnce([
      { ...plugin, manifest: { ...hello, contributes: { commands } } },
    ]);
    await expect(executeQuickLaunchPluginCommand(action)).rejects.toThrow();
    listPlugins.mockReturnValueOnce([{ ...plugin, enabled: false }]);
    await expect(executeQuickLaunchPluginCommand(action)).rejects.toThrow();
    expect(executePluginCommand).toHaveBeenCalledOnce();
  });
});
