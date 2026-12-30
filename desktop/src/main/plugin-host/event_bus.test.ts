import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PLUGIN_EVENT_PERMISSIONS,
  type PluginEventContribution,
  type PluginEventEnvelope,
  type PluginEventName,
} from '@guyantools/plugin-sdk';
import { PluginEventBus } from './event_bus';

const grants = [
  'commands.execute',
  'background.run',
  ...Object.values(PLUGIN_EVENT_PERMISSIONS).filter((p): p is NonNullable<typeof p> => !!p),
];
function plugin(id: string, events: PluginEventContribution[] = []) {
  return {
    enabled: true,
    approvedPermissions: [...grants],
    manifest: {
      id,
      permissions: [...grants],
      contributes: { commands: [{ id: id + '.run' }], events },
    },
  };
}
const trigger = { event: 'todo.created', commandId: 'a.run' } as const;
function setup() {
  const a = plugin('a', [trigger]);
  const b = plugin('b');
  let workspace = 'one';
  const send = vi.fn<(id: number, e: PluginEventEnvelope) => unknown>();
  const invoke = vi.fn<(id: string, command: string, e: PluginEventEnvelope) => unknown>();
  const onError = vi.fn();
  const bus = new PluginEventBus({
    getPlugin: (id) => (id === 'a' ? a : id === 'b' ? b : undefined),
    getWorkspaceKey: () => workspace,
    send,
    invoke,
    onError,
  });
  return {
    a,
    b,
    bus,
    send,
    invoke,
    onError,
    switchTo: (key: string) => {
      workspace = key;
      bus.workspaceChanged();
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('PluginEventBus', () => {
  it('fans out once per runtime and command with the same identity and isolated snapshots', async () => {
    const { bus, send, invoke } = setup();
    bus.subscribe(1, 'a', trigger.event);
    bus.subscribe(1, 'a', trigger.event);
    bus.subscribe(-2, 'a', trigger.event);
    bus.subscribe(3, 'b', trigger.event);
    bus.registerPlugin('a');
    bus.registerPlugin('a');
    bus.publish(trigger.event, { title: 'private' }, { id: 'first', correlationId: 'chain' });
    bus.publish(trigger.event, {}, { id: 'first' });
    await bus.flush();
    expect(send.mock.calls.map(([runtime]) => runtime)).toEqual([1, -2, 3]);
    const event = send.mock.calls[0][1];
    expect(event).toEqual({
      name: trigger.event,
      data: {},
      id: 'first',
      timestamp: expect.any(Number),
      correlationId: 'chain',
      workspaceKey: 'one',
    });
    expect(invoke).toHaveBeenCalledExactlyOnceWith('a', 'a.run', event);
    expect(Object.isFrozen(event.data)).toBe(true);
    expect(Object.isFrozen(event)).toBe(true);
  });

  it('checks runtime identity, declaration and approval on subscribe and again at delivery', async () => {
    const { bus, a, send, invoke } = setup();
    expect(() => bus.subscribe(1, 'unknown', 'app.started')).toThrow();
    expect(() => bus.subscribe(1, 'a', 'constructor' as PluginEventName)).toThrow();
    bus.subscribe(1, 'a', trigger.event);
    expect(() => bus.subscribe(1, 'b', 'app.started')).toThrow();
    bus.registerPlugin('a');
    bus.publish(trigger.event);
    a.approvedPermissions = [];
    await bus.flush();
    expect(() => bus.subscribe(2, 'a', trigger.event)).toThrow();
    a.approvedPermissions = [...grants];
    a.manifest.permissions = [];
    expect(() => bus.subscribe(2, 'a', trigger.event)).toThrow();
    a.enabled = false;
    expect(() => bus.subscribe(2, 'a', 'theme.changed')).toThrow();
    bus.publish(trigger.event);
    await bus.flush();
    expect(send).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('rejects foreign or missing commands and rechecks command grants and contributions', async () => {
    const { bus, a, invoke } = setup();
    for (const commandId of ['b.run', 'a.unknown']) {
      a.manifest.contributes.events = [{ ...trigger, commandId }];
      expect(() => bus.registerPlugin('a')).toThrow();
    }
    a.manifest.contributes.events = [trigger];
    bus.registerPlugin('a');
    a.approvedPermissions = ['data.project.read'];
    bus.publish(trigger.event);
    await bus.flush();
    a.approvedPermissions = [...grants];
    a.manifest.contributes.events = [];
    bus.publish(trigger.event);
    await bus.flush();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('requires explicit owners and projects only allowlisted metadata for every private source', async () => {
    const { bus, a, send } = setup();
    a.approvedPermissions = grants.filter((grant) => grant !== 'workspace.read');
    const names = [
      'settings.changed',
      'plugin.stateChanged',
      'widget.created',
      'widget.deleted',
      'widget.visible',
      'widget.hidden',
      'widget.resized',
      'downloads.completed',
      'downloads.failed',
      'clipboard.sent',
      'files.selected',
      'files.imported',
      'files.changed',
    ] as const;
    for (const name of names) {
      bus.subscribe(1, 'a', name);
      bus.subscribe(2, 'b', name);
      const payload = {
        pluginId: 'b',
        workspaceKey: 'private',
        value: 'private',
        text: 'private',
        url: 'private',
        secret: 'private',
        path: '/private',
        data: { token: 'private' },
        widgetId: '/private',
      };
      bus.publish(name, payload);
      bus.publish(name, payload, { pluginId: 'a', workspaceKey: 'two' });
      bus.publish(name, payload, { pluginId: 'a' });
    }
    await bus.flush();
    expect(send).toHaveBeenCalledTimes(names.length);
    for (const [id, event] of send.mock.calls) {
      expect(id).toBe(1);
      expect(event.pluginId).toBe('a');
      expect(event).not.toHaveProperty('workspaceKey');
      expect(event.data).toEqual({});
    }
  });

  it('retains safe owner metadata without evaluating getters or exposing settings values', async () => {
    const { bus, send } = setup();
    const owner = { pluginId: 'a' };
    for (const name of [
      'downloads.completed',
      'settings.changed',
      'files.selected',
      'network.changed',
    ] as const) {
      bus.subscribe(1, 'a', name);
    }
    bus.publish('downloads.completed', { downloadId: 'job-1', url: 'private' }, owner);
    bus.publish(
      'settings.changed',
      { key: 'mode', scope: { kind: 'widget', instanceId: 'card' }, value: 'private' },
      owner
    );
    bus.publish('files.selected', { count: 2, paths: ['private'] }, owner);
    const read = vi.fn(() => true);
    bus.publish('network.changed', Object.defineProperty({}, 'online', { get: read }));
    await bus.flush();
    expect(read).not.toHaveBeenCalled();
    expect(send.mock.calls.map(([, event]) => event.data)).toEqual([
      { downloadId: 'job-1' },
      { key: 'mode', scope: 'widget', instanceId: 'card' },
      { count: 2 },
      {},
    ]);
  });

  it('never forwards domain objects or arbitrary data to a third party', async () => {
    const { bus, send } = setup();
    const names = [
      'ssh.connected',
      'ssh.disconnected',
      'ssh.session.changed',
      'ssh.output',
      'ftp.uploaded',
      'ftp.downloaded',
      'knowledge.created',
      'knowledge.updated',
      'knowledge.deleted',
      'todo.created',
      'todo.completed',
      'todo.due',
      'network.changed',
      'theme.changed',
    ] as const;
    for (const name of names) {
      bus.subscribe(1, 'b', name);
      bus.publish(name, {
        host: 'secret',
        password: 'secret',
        title: 'secret',
        path: 'secret',
        mode: 'secret',
        online: 'secret',
        id: 'secret',
        sessionId: 'ssh-1',
        status: 'connected',
        bytes: 3,
        bufferGeneration: 2,
      });
    }
    await bus.flush();
    expect(send).toHaveBeenCalledTimes(names.length);
    expect(JSON.stringify(send.mock.calls)).not.toContain('secret');
    expect(send.mock.calls.map(([, event]) => event.data)).toContainEqual({
      sessionId: 'ssh-1',
      status: 'connected',
    });
    expect(send.mock.calls.map(([, event]) => event.data)).toContainEqual({
      sessionId: 'ssh-1',
      bytes: 3,
      bufferGeneration: 2,
    });
  });

  it('fails closed without a workspace and keeps global notifications available', async () => {
    const { bus, send, invoke, switchTo } = setup();
    bus.registerPlugin('a');
    bus.subscribe(1, 'a', 'app.started');
    switchTo('');
    expect(() => bus.subscribe(1, 'a', trigger.event)).toThrow('PLUGIN_WORKSPACE_UNAVAILABLE');
    bus.publish(trigger.event);
    bus.publish('app.started');
    await bus.flush();
    expect(invoke).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledOnce();
  });

  it('isolates failures resolving one recipient and reports no raw error strings', async () => {
    const { bus, a, send, onError } = setup();
    bus.subscribe(1, 'a', trigger.event);
    bus.subscribe(2, 'b', trigger.event);
    Object.defineProperty(a, 'enabled', {
      get() {
        throw Error('private');
      },
    });
    bus.publish(trigger.event);
    await bus.flush();
    expect(send).toHaveBeenCalledExactlyOnceWith(2, expect.anything());
    expect(onError).toHaveBeenCalledExactlyOnceWith('a', trigger.event, undefined);
  });

  it('drops stale work on a workspace switch and preserves global and manifest registrations', async () => {
    const { bus, send, invoke, switchTo } = setup();
    bus.subscribe(1, 'a', 'workspace.changed');
    bus.subscribe(1, 'a', trigger.event);
    bus.subscribe(1, 'a', 'theme.changed');
    bus.registerPlugin('a');
    bus.publish(trigger.event);
    switchTo('two');
    bus.publish(trigger.event, {}, { workspaceKey: 'one' });
    bus.publish(trigger.event);
    bus.publish('theme.changed', { mode: 'dark' });
    await bus.flush();
    expect(send.mock.calls.map(([, e]) => e.name)).toEqual(['workspace.changed', 'theme.changed']);
    expect(send.mock.calls[0][1].workspaceKey).toBe('two');
    expect(invoke).toHaveBeenCalledExactlyOnceWith(
      'a',
      'a.run',
      expect.objectContaining({ workspaceKey: 'two' })
    );
  });

  it('cancels queued deliveries, leaves other runtimes alone and ignores stale disposers', async () => {
    const { bus, invoke, send } = setup();
    const old = bus.subscribe(1, 'a', trigger.event);
    bus.clearRuntime(1);
    bus.subscribe(1, 'a', trigger.event);
    old();
    bus.subscribe(2, 'a', trigger.event);
    bus.subscribe(3, 'b', trigger.event);
    bus.registerPlugin('a');
    bus.publish(trigger.event);
    bus.unsubscribe(2, trigger.event);
    bus.clearRuntime(3);
    await bus.flush();
    expect(send).toHaveBeenCalledExactlyOnceWith(1, expect.anything());
    bus.publish(trigger.event);
    bus.clearPlugin('a');
    await bus.flush();
    expect(invoke).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
    bus.dispose();
    bus.dispose();
    expect(() => bus.subscribe(1, 'a', trigger.event)).toThrow();
  });
});

describe('event delivery limits and lifecycle', () => {
  it('coalesces rapid updates by instance and snapshots only valid metadata', async () => {
    const { bus, send } = setup();
    bus.subscribe(1, 'a', 'widget.resized');
    const owner = { pluginId: 'a' };
    const data = { widgetId: 'tile', instanceId: 'one', colSpan: 1, rowSpan: 13, path: 'private' };
    bus.publish('widget.resized', data, owner);
    bus.publish('widget.resized', { ...data, instanceId: 'two' }, owner);
    for (let i = 1; i <= 100; i++)
      bus.publish('widget.resized', { ...data, colSpan: (i % 12) + 1 }, owner);
    data.instanceId = 'mutated';
    await bus.flush();
    expect(send.mock.calls.map(([, e]) => e.data)).toEqual([
      { widgetId: 'tile', instanceId: 'one', colSpan: 5 },
      { widgetId: 'tile', instanceId: 'two', colSpan: 1 },
    ]);
  });

  it('bounds each trigger queue and runs only one command at a time without blocking peers', async () => {
    const { bus, send, invoke } = setup();
    let release!: () => void;
    invoke.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );
    bus.registerPlugin('a');
    bus.subscribe(2, 'b', trigger.event);
    bus.publish(trigger.event);
    await Promise.resolve();
    bus.registerPlugin('a');
    for (let i = 0; i < 40; i++) bus.publish(trigger.event, {}, { id: 'test-' + i });
    await Promise.resolve();
    expect(invoke).toHaveBeenCalledOnce();
    expect(send.mock.calls.length).toBeGreaterThan(1);
    release();
    await bus.flush();
    expect(invoke).toHaveBeenCalledTimes(17);
    expect(invoke.mock.calls.at(-1)?.[2].id).toBe('test-15');
  });

  it('bounds subscription count and delivery rate independently for each plugin and replenishes', async () => {
    vi.useFakeTimers();
    const { bus, send } = setup();
    for (let id = 1; id <= 64; id++) bus.subscribe(id, 'a', 'app.foreground');
    expect(() => bus.subscribe(65, 'a', 'app.foreground')).toThrow(
      'PLUGIN_EVENT_SUBSCRIPTION_LIMIT'
    );
    bus.subscribe(66, 'b', 'app.foreground');
    for (let i = 0; i < 4; i++) bus.publish('app.foreground');
    await bus.flush();
    expect(send.mock.calls.filter(([id]) => id !== 66)).toHaveLength(120);
    expect(send.mock.calls.filter(([id]) => id === 66)).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(1000);
    bus.publish('app.foreground');
    await bus.flush();
    expect(send).toHaveBeenCalledTimes(189);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('suppresses direct and asynchronous cycles and explicit correlation replays across IPC', async () => {
    const { bus, send, invoke } = setup();
    bus.registerPlugin('a');
    bus.subscribe(-2, 'b', 'todo.completed');
    invoke.mockImplementation(async () => {
      bus.publish(trigger.event);
      await Promise.resolve();
      bus.publish('todo.completed');
    });
    send.mockImplementation(async () => {
      await Promise.resolve();
      bus.publish(trigger.event);
    });
    bus.publish(trigger.event, {}, { id: 'root' });
    await bus.flush();
    bus.publish(trigger.event, {}, { id: 'new', correlationId: 'root' });
    await bus.flush();
    expect(invoke).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][1].correlationId).toBe('root');
    bus.publish(trigger.event);
    await bus.flush();
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('isolates listener errors and cancels pending commands on disable', async () => {
    const { bus, invoke, send, onError } = setup();
    bus.subscribe(1, 'b', trigger.event);
    bus.registerPlugin('a');
    send.mockRejectedValueOnce(new Error('sensitive value'));
    let release!: () => void;
    invoke.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );
    bus.publish(trigger.event);
    bus.publish(trigger.event);
    await Promise.resolve();
    bus.clearPlugin('a');
    release();
    await bus.flush();
    expect(onError).toHaveBeenCalledExactlyOnceWith('b', trigger.event, undefined);
    expect(send).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenCalledOnce();
  });

  it('bounds exit waiting and releases outstanding waits immediately on disposal', async () => {
    vi.useFakeTimers();
    const { bus, send } = setup();
    bus.subscribe(1, 'a', 'app.exiting');
    send.mockImplementation(() => new Promise(() => undefined));
    bus.publish('app.exiting');
    const done = vi.fn();
    const pending = bus.flush(50).then(done);
    await vi.advanceTimersByTimeAsync(49);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(done).toHaveBeenCalledOnce();
    const waiting = bus.flush();
    bus.dispose();
    await waiting;
    expect(vi.getTimerCount()).toBe(0);
  });
});
