import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  PluginDesktopCardView,
  PluginDesktopInstance,
  PluginDesktopRequest,
} from '@guyantools/plugin-sdk';
import { DesktopCards, type CardProvider } from './desktop_cards';

const id = 'test.owner';
const widgetId = 'sample';
const key = id + '/' + widgetId;
const instanceId = 'card-1';
const instance: PluginDesktopInstance = {
  widgetId,
  instanceId,
  title: 'Sample',
  render: 'card',
  text: 'own text',
  visible: true,
  active: true,
  locked: false,
  folded: false,
  clickThrough: false,
  bounds: { x: 1, y: 2, width: 336, height: 194 },
};
type Report = Parameters<DesktopCards['receive']>[1];
type Options = ConstructorParameters<typeof DesktopCards>[0];

function setup(withData = false) {
  const owner: CardProvider = {
    pluginId: id,
    pluginName: 'Owner',
    installedAt: 'initial',
    contribution: {
      id: widgetId,
      title: 'Sample',
      render: 'card',
      actionId: id + '.act',
      ...(withData ? { dataCommandId: id + '.load' } : {}),
      card: {
        textLabel: 'Text',
        initial: { message: 'Ready' },
        actions: [{ id: 'go', label: 'Go' }],
      },
    },
  };
  let providers = [owner],
    epoch = '',
    seq = 0;
  let rows: Report['instances'] = [
    { key, installedAt: owner.installedAt, instance: structuredClone(instance) },
  ];
  const report = (action?: string): Report => ({
    epoch,
    seq: ++seq,
    instances: structuredClone(rows),
    ...(action ? { action: { instanceId, id: action } } : {}),
  });
  const renders: PluginDesktopCardView[] = [];
  const invoke = vi.fn(async (channel: string, payload?: unknown): Promise<unknown> => {
    expect(channel).toBe('runtime.command.invoke');
    const {
      commandId,
      awaitResult,
      payload: q,
    } = payload as {
      commandId: string;
      awaitResult: boolean;
      payload: {
        op: string;
        epoch: string;
        key: string;
        instanceId: string;
        view: PluginDesktopCardView;
        patch: Partial<PluginDesktopInstance>;
      };
    };
    expect(commandId).toBe('desktop.cards.v1');
    expect(awaitResult).toBe(true);
    if (q.op === 'catalog') {
      epoch = q.epoch;
      seq = 0;
      return report();
    }
    expect(q.epoch).toBe(epoch);
    if (q.op === 'render') {
      renders.push(q.view);
      return { epoch };
    }
    if (q.op === 'pin') {
      expect(q.key).toBe(key);
      const pinned = { ...instance, instanceId: 'card-2' };
      rows.push({ key, installedAt: owner.installedAt, instance: pinned });
      return { ...report(), instanceId: pinned.instanceId };
    }
    if (q.op === 'unpin') rows = rows.filter((r) => r.instance.instanceId !== q.instanceId);
    if (q.op === 'update') {
      const current = rows.find((r) => r.instance.instanceId === q.instanceId)!.instance;
      Object.assign(current, q.patch);
      current.active = current.visible && !current.folded;
    }
    return report();
  });
  const engine = { invoke, generation: 7 };
  const execution = vi.fn<Options['execute']>().mockResolvedValue({ message: 'OK' });
  const changed = vi.fn<Options['changed']>();
  const auth = { read: true, write: false, workspace: 'A', engine };
  const web = {
    instances: vi.fn<Options['web']['instances']>().mockReturnValue([]),
    refreshInstance: vi.fn(),
    updateInstance: vi.fn(),
    manage: vi.fn(),
  };
  const cards = new DesktopCards({
    engine: () => auth.engine,
    providers: () => providers,
    workspace: () => auth.workspace,
    authorized: (_, manage) => auth.read && (!manage || auth.write),
    changed,
    execute: execution,
    web,
  });
  return {
    cards,
    auth,
    web,
    owner,
    invoke,
    execution,
    changed,
    renders,
    report,
    changeProviders: (next: CardProvider[]) => {
      providers = next;
    },
    hide: () => {
      rows[0].instance.active = false;
      rows[0].instance.folded = true;
    },
    request: (q: PluginDesktopRequest) => cards.request(id, q),
    receive: (r: Report) => cards.receive(engine.generation, r),
  };
}

describe('Shared desktop card identity, commands and lifetime', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('isolates reads and writes by installation, workspace, engine and instance', async () => {
    const f = setup();
    const { cards, request, auth, changed } = f;
    await cards.sync();
    expect(changed).toHaveBeenCalledWith(id, { widgetId, instanceId, kind: 'created' });
    await expect(request({ op: 'list' })).resolves.toEqual([instance]);
    await expect(cards.request('other', { op: 'list' })).resolves.toEqual([]);
    for (const q of [
      { op: 'get', instanceId },
      { op: 'publish', instanceId, view: { message: 'wrong' } },
    ] as const)
      await expect(cards.request('other', q)).rejects.toThrow('DESKTOP_INSTANCE_UNAVAILABLE');
    await expect(request({ op: 'pin', widgetId })).rejects.toThrow();
    auth.write = true;
    await expect(request({ op: 'pin', widgetId })).resolves.toMatchObject({ instanceId: 'card-2' });
    await expect(
      request({ op: 'update', instanceId, patch: { title: 'Changed', locked: true } })
    ).resolves.toMatchObject({ title: 'Changed', locked: true });
    await expect(
      request({ op: 'update', instanceId, patch: { bounds: { width: 540 } } })
    ).rejects.toThrow('DESKTOP_LOCKED');
    await expect(request({ op: 'unpin', instanceId })).resolves.toBeUndefined();
    expect(changed).toHaveBeenCalledWith(id, { widgetId, instanceId, kind: 'removed' });
    await expect(request({ op: 'get', instanceId })).rejects.toThrow(
      'DESKTOP_INSTANCE_UNAVAILABLE'
    );
    expect(f.web.manage).not.toHaveBeenCalled();
    const prior = f.report();
    auth.workspace = 'B';
    expect(f.receive(prior)).toBe(false);
    auth.engine = { ...auth.engine, generation: 8 };
    expect(f.receive(prior)).toBe(false);
    auth.read = false;
    await expect(request({ op: 'list' })).rejects.toThrow('DESKTOP_INSTANCE_UNAVAILABLE');
    cards.dispose();
  });

  it('does no background work for static cards, rejects duplicate actions and invalid reports', async () => {
    const f = setup();
    await f.cards.sync();
    await vi.advanceTimersByTimeAsync(60000);
    expect(f.execution).not.toHaveBeenCalled();
    expect(f.receive(f.report('undeclared'))).toBe(false);
    const bad = f.report('go');
    bad.instances[0].installedAt = 'other';
    expect(f.receive(bad)).toBe(false);
    const replay = f.report('go');
    expect(f.cards.receive(99, replay)).toBe(false);
    expect(f.receive(replay)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.execution).toHaveBeenCalledWith(
      f.owner,
      id + '.act',
      { ...instance, trigger: 'action', action: 'go' },
      expect.any(AbortSignal)
    );
    expect(f.renders.at(-1)).toEqual({ message: 'OK' });
    expect(f.receive(replay)).toBe(false);
    f.hide();
    expect(f.receive(f.report('go'))).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(f.execution).toHaveBeenCalledOnce();
    f.cards.dispose();
  });

  it('coalesces refreshes, schedules only visible instances and cancels work on fold', async () => {
    const f = setup(true);
    f.execution.mockResolvedValue({ progress: 71, refreshAfterMs: 2000 });
    await f.cards.sync();
    await vi.advanceTimersByTimeAsync(1999);
    expect(f.execution).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(f.execution).toHaveBeenCalledTimes(2);
    await Promise.all([f.request({ op: 'refresh', instanceId }), f.cards.refresh(id, widgetId)]);
    await vi.advanceTimersByTimeAsync(100);
    expect(f.execution).toHaveBeenCalledTimes(3);
    f.hide();
    expect(f.receive(f.report())).toBe(true);
    await vi.advanceTimersByTimeAsync(60000);
    expect(f.execution).toHaveBeenCalledTimes(3);
    await expect(
      f.request({ op: 'publish', instanceId, view: { value: 'hidden' } })
    ).rejects.toThrow();
    f.cards.dispose();
  });

  it('prefers explicit actions to slow samples and suppresses late results after stopping', async () => {
    const f = setup(true);
    let finish!: (result: unknown) => void;
    f.execution.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    await f.cards.sync();
    await vi.advanceTimersByTimeAsync(0);
    const signal = f.execution.mock.calls[0][3];
    expect(f.receive(f.report('go'))).toBe(true);
    expect(signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    finish({ message: 'expired', refreshAfterMs: 1000 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.renders.at(-1)).toEqual({ message: 'OK' });
    expect(f.execution).toHaveBeenCalledTimes(2);
    f.execution.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    await f.cards.refresh(id, widgetId);
    await vi.advanceTimersByTimeAsync(100);
    const before = f.report('go');
    f.cards.clear();
    expect(f.execution.mock.calls[2][3].aborted).toBe(true);
    finish({ message: 'expired' });
    expect(f.receive(before)).toBe(false);
    await vi.advanceTimersByTimeAsync(3000);
    expect(f.renders.at(-1)).toEqual({ message: 'OK' });
    f.cards.dispose();
  });

  it('validates view payloads, throttles pushes and drops results after revocation', async () => {
    const f = setup();
    await f.cards.sync();
    await expect(f.request({ op: 'publish', instanceId, view: { progress: 101 } })).rejects.toThrow(
      'DESKTOP_INPUT_INVALID'
    );
    const push: PluginDesktopRequest = { op: 'publish', instanceId, view: { value: '1' } };
    await f.request(push);
    await expect(f.request(push)).rejects.toThrow('DESKTOP_RATE_LIMIT');
    await vi.advanceTimersByTimeAsync(100);
    await f.request(push);
    expect(f.renders).toHaveLength(2);
    const pending = f.request({ op: 'get', instanceId });
    f.auth.read = false;
    await expect(pending).rejects.toThrow();
    expect(f.receive(f.report('go'))).toBe(false);
    expect(f.execution).not.toHaveBeenCalled();
    f.cards.dispose();
  });

  it('does not announce existing instances as newly created on an unrelated install', async () => {
    const f = setup(true);
    f.execution.mockResolvedValue({ value: 'ready', refreshAfterMs: 2000 });
    await f.cards.sync();
    await vi.advanceTimersByTimeAsync(900);
    const before = f.report('go');
    f.changeProviders([f.owner, { ...f.owner, pluginId: 'other' }]);
    await f.cards.sync();
    expect(f.changed).toHaveBeenCalledOnce();
    expect(f.receive(before)).toBe(false);
    await vi.advanceTimersByTimeAsync(1099);
    expect(f.execution).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(f.execution).toHaveBeenCalledTimes(2);
    f.cards.dispose();
  });
});
