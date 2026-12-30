// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type {
  RemoteFrame,
  RemoteHostApi,
  RemoteHostMessage,
  RemoteNode,
} from '@guyantools/plugin-sdk';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import { PluginActivationManager } from '@/main/plugin-host/activation_manager';
import { RemoteWidgetSessions } from '@/main/plugin-host/remote_widget_sessions';
import { remoteWidgetSession } from './remote_widget_session';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

// Only the IPC hop is replaced. The fake endpoint really disappears between
// commits; the initial renderer, shadow root, surface and API survive.
async function setup(key = true) {
  const record = {
    enabled: true,
    status: 'enabled',
    approvedPermissions: ['ui.contribute'],
    manifest: {
      id: 'demo',
      runtime: 'worker',
      entry: { worker: 'dist/worker.js' },
      permissions: ['ui.contribute'],
      contributes: {
        widgets: [
          {
            id: 'test',
            target: 'home',
            render: 'remote',
            remoteUiVersion: 1,
            entry: 'dist/test.js',
          },
        ],
      },
    },
  } as InstalledPluginRecord;
  Object.assign(record.manifest, { workerRuntime: 'pooled', executionApiVersion: 1 });
  let receive: (frame: RemoteFrame) => void;
  const host = {
    id: 1,
    isDestroyed: () => false,
    send: (_channel: string, frame: RemoteFrame) => receive(frame),
  };
  let generation = 1;
  const messages: RemoteHostMessage[] = [];
  const endpoint = (id: number) => ({
    id,
    isDestroyed: () => id !== generation,
    send: (_channel: string, msg: RemoteHostMessage) => {
      messages.push(msg);
    },
  });
  let worker: ReturnType<typeof endpoint> | undefined;
  const start = vi.fn(() => {
    worker = endpoint(++generation);
  });
  const activation = new PluginActivationManager({
    authorize: () => true,
    start,
    stop: () => {
      sessions.freezePlugin('demo');
      sessions.clearRuntime(generation);
      worker = undefined;
    },
  });
  activation.register('demo', { activationEvents: ['onWidgetVisible:test'] });
  const sessions = new RemoteWidgetSessions({
    host: () => host,
    worker: () => worker,
    record: () => record,
    activation,
    workspaceKey: () => 'a',
    workspace: { requireActive: vi.fn(), requireWidgetOwner: vi.fn() },
    quota: { remoteSession: () => () => true },
    audit: { record: vi.fn() },
    appearance: () => ({ theme: 'dark', surfaceMode: 'normal', locale: 'en' }),
  });
  const api: RemoteHostApi = {
    onRemoteWidgetFrame: (handler) => {
      receive = handler;
      return vi.fn();
    },
    mountRemoteWidget: (input) => sessions.mount(host, input),
    sendRemoteWidget: (msg) => sessions.send(host, msg),
    readRemoteWidgetAsset: vi.fn(),
  };
  const root = document.body
    .appendChild(document.createElement('div'))
    .attachShadow({ mode: 'open' });
  const status = vi.fn(),
    connection = vi.fn();
  const view = remoteWidgetSession(root, api, status, connection);
  await view.mount({
    pluginId: 'demo',
    widgetId: 'test',
    instanceId: 'a',
    width: 200,
    height: 200,
    colSpan: 2,
    rowSpan: 2,
  });
  const mount = () => messages.filter((m) => m.type === 'mount').at(-1)!;
  async function paint(id: number, revision: number) {
    const button: RemoteNode = {
      id: id + 1,
      tag: 'button',
      text: 'Run',
      props: key ? { 'data-action-key': 'run' } : {},
      events: { click: id + 10 },
    };
    await sessions.frame(worker!, {
      type: 'snapshot',
      sessionId: mount().sessionId,
      revision,
      root: {
        id: 0,
        tag: 'div',
        props: { style: 'display:contents' },
        children: [
          {
            id,
            tag: 'main',
            props: { 'data-restorable': true, 'data-v-a431f': '' },
            children: [button],
          },
        ],
      },
    });
    await vi.advanceTimersByTimeAsync(32);
  }
  await paint(1, 5);
  const original = root.querySelector('main');
  const button = root.querySelector('button');
  await vi.advanceTimersByTimeAsync(60000);
  expect(worker).toBeUndefined();
  expect(connection).toHaveBeenCalledWith('frozen', expect.any(Number));
  expect(root.querySelector('main')).toBe(original);
  expect(root.querySelector('button')).toBe(button);
  expect(root.textContent).toContain('Run');
  expect(sessions.count('demo')).toBe(1);
  return {
    root,
    original,
    button,
    paint,
    mount,
    start,
    status,
    connection,
    view,
    sessions,
    activation,
    events: () => messages.filter((m) => m.type === 'event'),
  };
}

it.each([true, false])(
  'holds DOM during cold startup, restarts revision numbering and checks action key: %s',
  async (key) => {
    const f = await setup(key);
    const oldId = f.mount().sessionId;
    f.button.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.start).toHaveBeenCalledTimes(2);
    expect(f.mount().sessionId).not.toBe(oldId);
    expect(f.root.querySelector('main')).toBe(f.original);
    expect(f.root.querySelector('button')).toBe(f.button);
    expect(f.events()).toHaveLength(0);
    await f.paint(20, 1);
    expect(f.status).not.toHaveBeenCalledWith('error');
    expect(f.root.querySelector('main')).toBe(f.original);
    expect(f.events()).toHaveLength(key ? 1 : 0);
    if (key)
      expect(f.events()[0]).toMatchObject({
        sessionId: f.mount().sessionId,
        nodeId: 21,
        bindingId: 30,
      });
    else expect(f.connection).toHaveBeenCalledWith('confirm', undefined);
    f.root.querySelector('button').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.events()).toHaveLength(key ? 2 : 1);
    f.sessions.clearPlugin('demo');
    expect(f.root.childNodes.length).toBe(0);
    f.view.dispose();
    await f.activation.dispose();
    expect(vi.getTimerCount()).toBe(0);
  }
);
