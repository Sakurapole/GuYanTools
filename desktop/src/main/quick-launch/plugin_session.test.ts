import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { PluginLaunchSession, textInput } from './plugin_session';
import type { QuickLaunchAction } from '@/contracts/quick_launch';
const { listPlugins, executePluginCommand, listPages } = vi.hoisted(() => ({
  listPlugins: vi.fn(),
  executePluginCommand: vi.fn(),
  listPages: vi.fn(),
}));
vi.mock('@/main/plugin-host', () => ({
  pluginHost: { listPlugins, executePluginCommand, listPages },
}));
const entry = {
  id: 'find',
  title: 'Find',
  commandId: 'demo.find',
  dynamic: true,
  match: { type: 'text', prefix: 'tr ' },
};
const plugin = {
  enabled: true,
  status: 'enabled',
  approvedPermissions: ['commands.execute'],
  manifest: {
    id: 'demo',
    displayName: 'Demo',
    contributes: {
      quickLaunch: [entry],
      pages: [{ id: 'main' }],
      commands: [
        { id: 'demo.find', title: 'Find' },
        { id: 'demo.open', title: 'Open' },
        { id: 'demo.secret', visibility: 'widget' },
      ],
    },
  },
};
const row = {
  id: 'one',
  title: 'Translation',
  preview: 'Preview',
  actions: [
    { type: 'copy', label: 'Copy', text: 'hello' },
    { type: 'page', label: 'Page', pageId: 'main' },
    { type: 'command', label: 'Open', commandId: 'demo.open', payload: { id: 1 } },
    { type: 'command', label: 'Hidden', commandId: 'demo.secret' },
  ],
};
function token(action: QuickLaunchAction) {
  if (action.type !== 'plugin-selection') throw Error();
  return action.token;
}
async function activate(session: PluginLaunchSession) {
  const [item] = session.offers(textInput('tr test'), 10);
  const result = await session.select(token(item.action), { language: 'en' });
  if (!('live' in result) || !result.live) throw Error();
  return result.live.token;
}
beforeEach(() => {
  vi.resetAllMocks();
  listPlugins.mockReturnValue([plugin]);
  listPages.mockReturnValue([
    { pluginId: 'demo', pageId: 'main', routePath: '/plugins/demo/main' },
  ]);
  executePluginCommand.mockResolvedValue({ accepted: true, result: [row] });
});
afterEach(() => vi.useRealTimers());
describe('quick launch plugin session', () => {
  it('matches locally until selected, scopes input, limits results and resolves only live public actions', async () => {
    const session = new PluginLaunchSession();
    const live = await activate(session);
    expect(executePluginCommand).not.toHaveBeenCalled();
    expect(await session.query(live, 'private', 10)).toEqual([]);
    expect(executePluginCommand).not.toHaveBeenCalled();
    executePluginCommand.mockResolvedValueOnce({
      accepted: true,
      result: [row, { ...row, id: 'two' }],
    });
    const items = await session.query(live, 'tr secret', 1);
    expect(items).toHaveLength(1);
    expect(executePluginCommand).toHaveBeenCalledWith(
      'demo',
      'demo.find',
      {
        language: 'en',
        input: { type: 'text', text: 'tr secret' },
      },
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    expect(JSON.stringify(items)).not.toContain('tr secret');
    const [item] = items;
    expect(item.detail).toBe('Preview');
    expect(item.extraActions?.map((item) => item.label)).toEqual(['Page', 'Open']);
    expect(await session.select(token(item.action))).toEqual({ type: 'copy-text', text: 'hello' });
    expect(await session.select(token(item.extraActions![0].action))).toMatchObject({
      type: 'open-plugin-page',
      pluginId: 'demo',
    });
    executePluginCommand.mockResolvedValueOnce({ accepted: true, result: { hello: true } });
    expect(await session.select(token(item.extraActions![1].action))).toMatchObject({
      output: expect.stringContaining('hello'),
    });
    listPlugins.mockReturnValue([]);
    await expect(session.select(token(item.action))).rejects.toThrow();
    session.begin();
    await expect(session.query(live, 'tr again', 10)).rejects.toThrow();
  });
  it('drops cancelled and late replies, including actions from previous queries', async () => {
    const session = new PluginLaunchSession();
    const live = await activate(session);
    const [item] = await session.query(live, 'tr initial', 10);
    session.begin(live);
    await expect(session.select(token(item.action))).rejects.toThrow();
    const wait = Promise.withResolvers<unknown>();
    executePluginCommand.mockReturnValueOnce(wait.promise);
    const old = session.query(live, 'tr old', 10);
    session.begin(live);
    await expect(old).rejects.toThrow('取消');
    expect(await session.query(live, 'tr latest', 10)).toHaveLength(1);
    wait.resolve({ accepted: true, result: [row] });
  });
  it('times out slow providers', async () => {
    vi.useFakeTimers();
    const session = new PluginLaunchSession();
    const live = await activate(session);
    executePluginCommand.mockReturnValueOnce(new Promise(() => {}));
    const assertion = expect(session.query(live, 'tr slow', 10)).rejects.toThrow('超时');
    await vi.advanceTimersByTimeAsync(2500);
    await assertion;
  });
  it('binds explicitly selected input to static commands and prevents argument overrides', async () => {
    const session = new PluginLaunchSession();
    const fileEntry = { ...entry, match: { type: 'file' }, dynamic: false };
    listPlugins.mockReturnValue([
      {
        ...plugin,
        manifest: {
          ...plugin.manifest,
          contributes: { ...plugin.manifest.contributes, quickLaunch: [fileEntry] },
        },
      },
    ]);
    const input = { type: 'file' as const, name: 'my.zip', size: 42 };
    const [offer] = session.offers(input, 10);
    expect(JSON.stringify(offer)).not.toContain(input.name);
    await session.select(token(offer.action), { input: 'override' });
    expect(executePluginCommand).toHaveBeenCalledWith(
      'demo',
      'demo.find',
      { input },
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });
});
