import { afterEach, expect, it, vi } from 'vitest';
import {
  applyRemoteFrame, type PluginRuntimeApi, type PluginRuntimeContext, type RemoteFrame,
  type RemoteHostMessage, type RemoteNode, type RemoteTree,
} from '@guyantools/plugin-sdk';
import { control, type Action, type Snapshot } from '../src/protocol';
import { activate } from '../src/worker';

type Create = PluginRuntimeApi['media']['createPlayer'];
type Player = Awaited<ReturnType<Create>>;
type State = Awaited<ReturnType<Player['getState']>>;
const controllers: AbortController[] = [];
afterEach(() => {
  for (const controller of controllers.splice(0)) controller.abort();
  vi.useRealTimers();
});

function flatten(node: RemoteNode): RemoteNode[] {
  return [node, ...(node.children ?? []).flatMap(flatten)];
}

function fixture(saved: Partial<Snapshot> = {}, granted = true) {
  const controller = new AbortController();
  controllers.push(controller);
  let listener: ((state: State) => void) | undefined;
  let sample: State = {
    playerId: 'one', sourceRevision: 1, sequence: 1, status: 'ready', position: 0,
    seekable: false, rate: 1, volume: 0.65, muted: false, sampledAt: Date.now(),
  };
  function emit(patch: Partial<State>) {
    sample = { ...sample, sampledAt: Date.now(), sequence: sample.sequence + 1, ...patch };
    listener?.(sample);
  }
  const off = vi.fn(() => { listener = undefined; });
  const player = {
    playerId: 'one',
    onStateChanged(fn: (state: State) => void) { listener = fn; return off; },
    getState: vi.fn(async () => sample),
    play: vi.fn(async () => emit({ status: 'playing', duration: 60, seekable: true })),
    pause: vi.fn(async () => emit({ status: 'paused' })),
    setVolume: vi.fn(async (volume: number) => emit({ volume })),
    setMuted: vi.fn(async (muted: boolean) => emit({ muted })),
    seek: vi.fn(async (position: number) => emit({ position })),
    setSource: vi.fn(async () => emit({
      sourceRevision: sample.sourceRevision + 1, status: 'ready', position: 0, seekable: false,
    })),
    stop: vi.fn(async () => emit({ status: 'stopped', position: 0 })),
    dispose: vi.fn(async () => {}),
  } satisfies Player;
  const createPlayer = vi.fn(async ({ volume, muted }: Parameters<Create>[0]) => {
    sample = { ...sample, volume: volume ?? 1, muted: muted ?? false };
    return player;
  });
  const context: PluginRuntimeContext = {
    pluginId: 'guyantools.music-player', runtime: 'worker', trustLevel: 'sandboxed',
    permissions: ['ui.contribute', 'commands.execute', 'storage.self', ...(granted ? ['media.playback'] : [])],
  };
  let dispatch!: (action: Action) => Promise<Snapshot>;
  let receive!: (message: RemoteHostMessage) => void;
  const frames: RemoteFrame[] = [];
  const trees = new Map<string, RemoteTree>();
  let sequence = 0;
  const batch = vi.fn();
  const ready = vi.fn();
  const unsubscribe = vi.fn();
  const api = {
    media: { createPlayer },
    commands: { register: vi.fn(async (id: string, handler: typeof dispatch) => {
      expect(id).toBe(control);
      dispatch = handler;
    }) },
    storage: { get: vi.fn(async () => saved), batch },
    lifecycle: { ready },
    remoteUI: {
      onMessage(fn: typeof receive) { receive = fn; return unsubscribe; },
      async send(frame: RemoteFrame) { frames.push(frame); },
    },
    ui: { onThemeChanged: () => () => {} },
    i18n: { onLocaleChanged: () => () => {} },
  };
  function commit() {
    for (const frame of frames.splice(0)) {
      if (frame.type === 'error') throw new Error(frame.message);
      trees.set(frame.sessionId, applyRemoteFrame(trees.get(frame.sessionId), frame));
      receive({ type: 'ack', sessionId: frame.sessionId, revision: frame.revision });
    }
  }
  async function mount(...sessions: string[]) {
    for (const sessionId of sessions) {
      receive({ type: 'mount', version: 1, pluginId: context.pluginId,
        widgetId: sessionId === 'page' ? 'page:main' : 'player', instanceId: sessionId, sessionId,
        visible: true, interactive: true, width: 312, height: 152,
        colSpan: 4, rowSpan: 2, theme: 'dark', locale: 'zh-CN' });
    }
    await vi.dynamicImportSettled();
    commit();
    for (const id of sessions) expect(trees.has(id)).toBe(true);
  }
  function nodes(id: string) { return flatten(trees.get(id)!.root); }
  function node(id: string, key: string) {
    return nodes(id).find(n => n.props?.['data-action-key'] === key)!;
  }
  function input(sessionId: string, action: string, value?: number, commit = false) {
    const target = node(sessionId, action);
    const name = action === 'keyboard-toggle' ? 'keydown' : value === undefined ? 'click' : commit ? 'change' : 'input';
    receive({ type: 'event', sequence: ++sequence, sessionId, name, value,
      key: name === 'keydown' ? ' ' : undefined, nodeId: target.id, bindingId: target.events![name]! });
  }
  return {
    api, player, context, createPlayer, ready, off, unsubscribe, batch, emit, trees, input, node, nodes, mount,
    start: () => activate(api as unknown as PluginRuntimeApi, context, controller.signal),
    abort: () => controller.abort(),
    notify: (message: RemoteHostMessage) => receive(message),
    command: (action: Action) => dispatch(action),
    state: () => dispatch({ action: 'state' }),
    async flush() { await vi.advanceTimersByTimeAsync(80); commit(); },
  };
}

it('shares one restored player across two cards, the full remote page and the command', async () => {
  const f = fixture({ track: 'blue', favorites: ['blue'], volume: 37 });
  await f.start();
  expect(f.ready).toHaveBeenCalledOnce();
  expect(f.api.storage.get).toHaveBeenCalledWith('player.v1');
  expect(f.createPlayer).toHaveBeenCalledWith({
    source: { kind: 'asset', id: 'asset:dist/assets/blue.ogg' }, volume: 0.37, muted: false,
  });
  await f.mount('a', 'b', 'page');
  expect(f.createPlayer).toHaveBeenCalledOnce();
  expect(f.player.play).not.toHaveBeenCalled();
  for (const id of ['a', 'b', 'page']) {
    expect(f.trees.get(id)?.css).toContain('@container');
    expect(f.nodes(id).find(n => n.tag === 'img')?.props?.src).toBe('asset:dist/assets/blue.webp');
    expect(f.node(id, 'seek').props).toMatchObject({ disabled: true, progressRate: 0 });
    const keys = f.nodes(id).filter(n => n.events?.click || n.events?.input).map(n => n.props?.['data-action-key']);
    expect(keys.every(Boolean)).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
  }
  expect(f.nodes('page').filter(n => n.tag === 'li')).toHaveLength(6);
  const card = () => f.nodes('a').find(n => n.props?.class === 'player-card')!;
  expect(card().props?.['data-restorable']).toBe(true);
  vi.useFakeTimers();
  f.input('a', 'toggle');
  await f.flush();
  expect(card().props?.['data-restorable']).toBe(false);
  f.input('b', 'seek', 17);
  f.input('b', 'seek', 17, true);
  await f.flush();
  expect(f.player.seek).toHaveBeenCalledOnce();
  expect(f.player.seek).toHaveBeenCalledWith(17);
  for (const id of ['a', 'b', 'page']) {
    expect(f.node(id, 'seek').props).toMatchObject({ value: 17, progressRate: 1 });
    expect(f.node(id, 'toggle').props?.['aria-label']).toBe('暂停');
  }
  f.notify({ type: 'visibility', sessionId: 'a', visible: false, interactive: false });
  await vi.advanceTimersByTimeAsync(1500);
  f.notify({ type: 'visibility', sessionId: 'a', visible: true, interactive: true });
  await f.flush();
  expect(f.node('a', 'seek').props?.value).toBeGreaterThan(18);
  expect(f.player.getState).toHaveBeenCalledOnce();
  expect(f.batch).not.toHaveBeenCalled();
  for (const volume of [20, 25, 50]) f.input('b', 'volume', volume);
  await vi.advanceTimersByTimeAsync(200);
  expect(f.player.setVolume).toHaveBeenLastCalledWith(0.5);
  expect(f.batch).toHaveBeenCalledOnce();
  expect(f.batch.mock.calls[0][0]).toEqual([{ type: 'set', key: 'player.v1', value: {
    volume: 50, track: 'blue', favorites: ['blue'], muted: false, shuffle: false, repeatOne: false,
  } }]);
  await f.flush();
  f.input('page', 'mute');
  f.input('page', 'favorite-night');
  f.input('page', 'filter');
  await f.flush();
  expect(f.player.setMuted).toHaveBeenCalledWith(true);
  expect(f.nodes('page').filter(n => n.tag === 'li')).toHaveLength(2);
  f.input('a', 'next');
  await f.flush();
  expect(await f.state()).toMatchObject({ track: 'night', muted: true, playing: true });
  expect(f.player.setSource).toHaveBeenCalledWith({ kind: 'asset', id: 'asset:dist/assets/night.ogg' });
  f.input('page', 'track-blue');
  await f.flush();
  f.input('a', 'favorite-blue');
  f.input('b', 'volume', 80, true);
  await f.flush();
  expect(await f.state()).toMatchObject({ track: 'blue', volume: 80, muted: false, favorites: ['night'] });
  f.notify({ type: 'dispose', sessionId: 'page' });
  f.notify({ type: 'dispose', sessionId: 'a' });
  expect(f.player.dispose).not.toHaveBeenCalled();
  expect(f.player.pause).not.toHaveBeenCalled();
  f.input('b', 'toggle');
  expect(await f.state()).toMatchObject({ playing: false, progressRate: 0 });
  f.abort();
  expect(f.off).toHaveBeenCalledOnce();
  expect(f.unsubscribe).toHaveBeenCalledOnce();
  expect(f.player.dispose).toHaveBeenCalledOnce();
  await expect(f.state()).rejects.toThrow('inactive');
  const wake = fixture(f.batch.mock.calls.at(-1)![0][0].value);
  await wake.start();
  expect(await wake.state()).toMatchObject({ track: 'blue', volume: 80, favorites: ['night'], playing: false, elapsed: 0 });
  expect(wake.player.play).not.toHaveBeenCalled();
});

it('advances once per ended revision and isolates stale events, repeat, shuffle and focus loss', async () => {
  const f = fixture();
  await f.start();
  await f.command({ action: 'toggle' });
  f.emit({ status: 'ended' });
  f.emit({ status: 'ended' });
  expect(await f.state()).toMatchObject({ track: 'forest', playing: true });
  expect(f.player.setSource).toHaveBeenCalledOnce();
  await f.command({ action: 'repeatOne', value: true });
  f.emit({ status: 'ended' });
  expect(await f.state()).toMatchObject({ track: 'forest', playing: true });
  expect(f.player.setSource).toHaveBeenCalledTimes(2);
  await f.command({ action: 'shuffle', value: true });
  const next = await f.command({ action: 'step', value: -1 });
  expect(next.track).not.toBe('forest');
  f.emit({ status: 'ended', sourceRevision: 1 });
  f.emit({ status: 'ended', sourceRevision: 4, sequence: 1 });
  expect((await f.state()).playing).toBe(true);
  f.emit({ status: 'paused', reason: 'focus-lost', sequence: 30 });
  f.emit({ status: 'ended' });
  expect((await f.state()).playing).toBe(false);
  expect(f.player.setSource).toHaveBeenCalledTimes(3);
});

it('keeps library and favorites without playback permission or command access', async () => {
  const f = fixture({}, false);
  f.context.permissions = ['ui.contribute', 'storage.self'];
  await f.start();
  await f.mount('a', 'page');
  expect(f.api.commands.register).not.toHaveBeenCalled();
  expect(f.createPlayer).not.toHaveBeenCalled();
  expect(f.node('a', 'toggle').props?.disabled).toBe(true);
  expect(f.nodes('page').some(node => node.text?.includes('媒体播放'))).toBe(true);
  vi.useFakeTimers();
  f.input('page', 'favorite-sunset');
  await f.flush();
  expect(f.node('a', 'favorite-sunset').props?.['aria-pressed']).toBe(true);
});

it('does not resume on revocation, even with an ended action queued', async () => {
  const f = fixture();
  await f.start();
  await f.command({ action: 'toggle' });
  f.emit({ status: 'ended' });
  f.emit({ status: 'disposed' });
  expect(await f.command({ action: 'toggle' })).toMatchObject({ playing: false, error: expect.stringContaining('权限') });
  expect(f.player.play).toHaveBeenCalledOnce();
  expect(f.player.dispose).toHaveBeenCalledOnce();
  expect(f.player.setSource).not.toHaveBeenCalled();
});

it('releases a late handle if activation is cancelled while creating it', async () => {
  const f = fixture();
  f.createPlayer.mockImplementationOnce(async () => { f.abort(); return f.player; });
  await f.start();
  expect(f.player.dispose).toHaveBeenCalledOnce();
  expect(f.ready).not.toHaveBeenCalled();
  expect(f.player.play).not.toHaveBeenCalled();
});

it('handles the page shortcut, seek bounds, stalled playback and failed playback without polling', async () => {
  const f = fixture();
  await f.start();
  expect(f.createPlayer).toHaveBeenCalledWith({
    source: { kind: 'asset', id: 'asset:dist/assets/sunset.ogg' }, volume: 0.65, muted: false,
  });
  await f.mount('page');
  vi.useFakeTimers();
  await f.command({ action: 'seek', value: 99 });
  expect(f.player.seek).not.toHaveBeenCalled();
  f.input('page', 'keyboard-toggle');
  await f.flush();
  f.input('page', 'seek', 99);
  await f.flush();
  expect(f.player.seek).toHaveBeenCalledWith(60);
  f.emit({ status: 'loading', position: 23 });
  expect(await f.state()).toMatchObject({ playing: true, elapsed: 23, progressRate: 0 });
  f.emit({ status: 'error', error: { code: 'PLAYBACK_DECODE_ERROR', message: 'internal' } });
  await f.flush();
  expect(await f.state()).toMatchObject({ playing: false, error: expect.stringContaining('失败') });
  await vi.advanceTimersByTimeAsync(12_000);
  expect(f.player.getState).toHaveBeenCalledOnce();
  expect(f.player.play).toHaveBeenCalledOnce();
  expect(f.batch).not.toHaveBeenCalled();
});

it('keeps the page usable when the host refuses to create a player', async () => {
  const f = fixture();
  f.createPlayer.mockRejectedValueOnce(new Error('PLAYBACK_HANDLE_DENIED'));
  await f.start();
  await f.mount('page');
  expect(f.node('page', 'toggle').props?.disabled).toBe(true);
  expect(await f.command({ action: 'toggle' })).toMatchObject({ playing: false, error: expect.stringContaining('权限') });
  expect(f.createPlayer).toHaveBeenCalledOnce();
  expect(f.player.play).not.toHaveBeenCalled();
});

it('does not play after abort interrupts a pending source change', async () => {
  const f = fixture();
  await f.start();
  f.player.setSource.mockImplementationOnce(async () => f.abort());
  await expect(f.command({ action: 'step', value: 1 })).rejects.toThrow('inactive');
  expect(f.player.dispose).toHaveBeenCalledOnce();
  expect(f.player.play).not.toHaveBeenCalled();
});

it('fails closed if a command reports revoked access before the disposal event', async () => {
  const f = fixture();
  await f.start();
  await f.command({ action: 'toggle' });
  f.player.pause.mockRejectedValueOnce(new Error('PLAYBACK_AUTHORIZATION_LOST'));
  expect(await f.command({ action: 'toggle' })).toMatchObject({ playing: false, error: expect.stringContaining('权限') });
  expect(f.player.dispose).toHaveBeenCalledOnce();
  await f.command({ action: 'toggle' });
  expect(f.player.play).toHaveBeenCalledOnce();
});
