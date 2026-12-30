import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import type { RemoteNode, RemoteEvent, RemoteFrame } from '@guyantools/plugin-sdk';
import { PluginActivationManager } from './activation_manager';
import { PluginQuotaService, REMOTE_ASSET_LIMITS } from './quota';
import { RemoteWidgetSessions } from './remote_widget_sessions';
import { readRemoteAsset } from './remote_widget_assets';

vi.mock('electron', () => ({}));
const endpoint = (id: number) => ({ id, send: vi.fn(), isDestroyed: () => false });
const input = {
  pluginId: 'demo',
  widgetId: 'clock',
  instanceId: 'a',
  width: 240,
  height: 160,
  colSpan: 2,
  rowSpan: 2,
};
const snapshot = (
  sessionId: string,
  revision = 1,
  root: RemoteNode = { id: 1, tag: 'button', events: { click: 7 } }
): RemoteFrame => ({ type: 'snapshot', sessionId, revision, root });
const click = (sessionId: string, sequence = 1): RemoteEvent => ({
  type: 'event',
  sessionId,
  sequence,
  nodeId: 1,
  bindingId: 7,
  name: 'click',
});
const channel = 'plugin-runtime:remote-ui:message';
const frames = 'plugin-host:remote-ui:frame';
function setup(
  actions: Pick<ConstructorParameters<typeof RemoteWidgetSessions>[0], 'openLink' | 'pickFiles'> &
    Partial<
      Pick<
        ConstructorParameters<typeof RemoteWidgetSessions>[0],
        'onPageSessionCreated' | 'onClosed' | 'motionSource' | 'motionAccess'
      >
    > = {}
) {
  const record = {
    enabled: true,
    status: 'enabled',
    approvedPermissions: ['ui.contribute'],
    manifest: {
      id: 'demo',
      runtime: 'hybrid',
      workerRuntime: 'pooled',
      executionApiVersion: 1,
      entry: { worker: 'dist/worker.html' },
      permissions: ['ui.contribute'],
      contributes: {
        pages: [{ id: 'editor' }],
        widgets: [
          {
            id: 'clock',
            target: 'home',
            render: 'remote',
            remoteUiVersion: 1,
            entry: 'dist/clock.js',
          },
        ],
      },
    },
    resolvedEntryPaths: {},
  } as InstalledPluginRecord;
  const host = endpoint(1),
    detachedHost = endpoint(3),
    worker = endpoint(2);
  const hosts = new Set([host]);
  const state = { workspace: 'user', worker };
  const start = vi.fn(async () => {}),
    stop = vi.fn();
  const activation = new PluginActivationManager({ start, stop, authorize: () => true });
  activation.register('demo', { activationEvents: ['onWidgetVisible:clock', 'onPage:editor'] });
  const workspace = {
    requireWidgetOwner: vi.fn(async () => {}),
    requireActive: vi.fn(async () => {}),
  };
  const audit = { record: vi.fn() };
  const sessions = new RemoteWidgetSessions({
    ...actions,
    host: () => host,
    hosts: () => [...hosts],
    worker: () => state.worker,
    record: () => record,
    activation,
    workspaceKey: () => state.workspace,
    workspace,
    appearance: () => ({ theme: 'dark', surfaceMode: 'normal', locale: 'en' }),
    quota: new PluginQuotaService(),
    audit,
  });
  const mount = (instanceId = 'a') => sessions.mount(host, { ...input, instanceId });
  const leases = () => activation.snapshot('demo')?.leases;
  return {
    sessions,
    record,
    host,
    detachedHost,
    hosts,
    worker,
    state,
    start,
    stop,
    workspace,
    activation,
    audit,
    mount,
    leases,
  };
}

describe('motion canvas ownership', () => {
  const page = { pluginId: 'demo', pageId: 'editor', width: 640, height: 420 };
  const source = {
    ...page,
    id: 'demo.intro',
    title: 'Intro',
    pluginName: 'Demo',
    rootPath: '/pkg',
    entryPath: '/pkg/splash/index.html',
    editable: true,
    editorPageId: page.pageId,
  };
  const canvas: RemoteNode = {
    id: 4,
    tag: 'gt-motion-canvas',
    events: { 'gt-change': 5 },
    props: {
      samples: [{ id: 'sun', name: 'Sun', type: 'image' }],
      settings: {
        duration: 4,
        detail: 20,
        zoom: false,
        thickness: 1,
        title: 'Sun',
        subtitle: '',
        position: 'auto',
        showTitle: true,
      },
      timeline: {
        tracks: [0, 1, 0, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1],
        colorAt: 0.3,
        hold: 0.2,
        inspect: 0.5,
      },
    },
  };
  function editor() {
    const access = vi.fn(
      async (_id: number, _source: unknown, _input: unknown, active: () => boolean) =>
        active() ? new Uint8Array([2]) : null
    );
    const f = setup({
      motionAccess: access,
      motionSource: (record, pageId) =>
        record.approvedPermissions.includes('storage.self') && pageId === page.pageId
          ? source
          : undefined,
    });
    f.record.approvedPermissions.push('storage.self');
    f.record.manifest.permissions.push('storage.self');
    return { ...f, access };
  }

  it('requires the current main page, enabled node and exact sample', async () => {
    const { sessions, host, worker, detachedHost, access, record } = editor();
    const id = await sessions.mountPage(host, page);
    const read = { action: 'read' } as const;
    await expect(sessions.motionProject(host, id, 4, read)).rejects.toThrow();
    await sessions.frame(worker, snapshot(id, 1, canvas));
    await sessions.send(host, { type: 'ack', sessionId: id, revision: 1 });
    await expect(sessions.motionProject(host, id, 4, read)).resolves.toEqual(new Uint8Array([2]));
    const active = access.mock.calls[0][3];
    expect(active()).toBe(true);
    for (const endpoint of [worker, detachedHost])
      await expect(sessions.motionProject(endpoint, id, 4, read)).rejects.toThrow();
    await expect(sessions.motionProject(host, id, 7, read)).rejects.toThrow();
    await expect(
      sessions.motionProject(host, id, 4, { action: 'sample', id: 'sun', type: 'video' })
    ).rejects.toThrow();
    await expect(
      sessions.motionProject(host, id, 4, { action: 'sample', id: 'other', type: 'image' })
    ).rejects.toThrow();
    await sessions.motionProject(host, id, 4, { action: 'sample', id: 'sun', type: 'image' });
    await sessions.send(host, {
      type: 'visibility',
      sessionId: id,
      visible: true,
      interactive: false,
    });
    await expect(
      sessions.motionProject(host, id, 4, { action: 'save', bytes: new Uint8Array([5]) })
    ).rejects.toThrow();
    await expect(
      sessions.motionProject(host, id, 4, {
        action: 'export',
        bytes: new Uint8Array([5]),
        name: 'out.png',
      })
    ).rejects.toThrow();
    await sessions.send(host, {
      type: 'visibility',
      sessionId: id,
      visible: false,
      interactive: false,
    });
    expect(active()).toBe(false);
    await expect(sessions.motionProject(host, id, 4, read)).rejects.toThrow();
    await sessions.send(host, {
      type: 'visibility',
      sessionId: id,
      visible: true,
      interactive: true,
    });
    await sessions.frame(
      worker,
      snapshot(id, 2, { ...canvas, props: { ...canvas.props, disabled: true } })
    );
    await expect(sessions.motionProject(host, id, 4, read)).rejects.toThrow();
    expect(access).toHaveBeenCalledTimes(2);
    record.approvedPermissions = ['ui.contribute'];
    expect(active()).toBe(false);
  });

  it.each(['worker', 'disabled', 'workspace', 'permissions', 'dispose'])(
    'revokes pending operations on %s',
    async (reason) => {
      const { sessions, host, worker, access, state, record } = editor();
      const id = await sessions.mountPage(host, page);
      await sessions.frame(worker, snapshot(id, 1, canvas));
      await sessions.motionProject(host, id, 4, { action: 'save', bytes: new Uint8Array([1]) });
      const active = access.mock.calls[0][3];
      expect(active()).toBe(true);
      if (reason === 'worker') state.worker = endpoint(9);
      if (reason === 'disabled') record.enabled = false;
      if (reason === 'workspace') state.workspace = 'different';
      if (reason === 'permissions') record.approvedPermissions = ['ui.contribute'];
      if (reason === 'dispose') await sessions.send(host, { type: 'dispose', sessionId: id });
      expect(active()).toBe(false);
      await expect(sessions.motionProject(host, id, 4, { action: 'read' })).rejects.toThrow();
      expect(access).toHaveBeenCalledTimes(1);
    }
  );
  it('does not allow the primitive in home cards or unbound Remote UI pages', async () => {
    const f = editor();
    const card = await f.mount();
    await expect(f.sessions.frame(f.worker, snapshot(card, 1, canvas))).rejects.toThrow();
    const other = setup();
    const id = await other.sessions.mountPage(other.host, page);
    await expect(other.sessions.frame(other.worker, snapshot(id, 1, canvas))).rejects.toThrow();
    expect(f.access).not.toHaveBeenCalled();
  });
});

describe('remote widget sessions', () => {
  it('passes Knowledge page metadata and revokes through the close callback', async () => {
    const created = vi.fn();
    const closed = vi.fn();
    const f = setup({ onPageSessionCreated: created, onClosed: closed });
    const id = await f.sessions.mountPage(f.host, {
      pluginId: 'demo',
      pageId: 'editor',
      width: 640,
      height: 480,
      knowledgeEditor: {
        editorSessionToken: '11111111-1111-4111-8111-111111111111',
        knowledgePageId: 'page-a',
        assetId: 'asset-a',
        editorId: 'editor-a',
        formatId: 'text',
      },
    });
    expect(created).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        remoteSessionId: id,
        pluginId: 'demo',
        pageId: 'editor',
        hostId: f.host.id,
        workerRuntimeId: f.worker.id,
        knowledgeEditor: expect.objectContaining({ knowledgePageId: 'page-a' }),
      })
    );
    await f.sessions.send(f.host, { type: 'dispose', sessionId: id });
    expect(closed).toHaveBeenCalledExactlyOnceWith(
      id,
      undefined,
      expect.objectContaining({ editorSessionToken: '11111111-1111-4111-8111-111111111111' })
    );
    f.sessions.dispose();
    await f.activation.dispose();
  });

  it('uses the trusted surface, live node and plugin permissions for component actions', async () => {
    let finish!: () => void;
    const picker = vi.fn(async (_plugin, _host, _options, authorize) => {
      await new Promise<void>((resolve) => { finish = resolve; });
      await authorize();
      return [{ grantId: 'selection', name: 'file.txt', size: 12 }];
    });
    const openLink = vi.fn(async () => {});
    const f = setup({ openLink, pickFiles: picker });
    f.record.manifest.permissions.push('navigation.open', 'system.dialog', 'files.read');
    f.record.approvedPermissions.push('navigation.open', 'system.dialog', 'files.read');
    const id = await f.mount();
    await f.sessions.frame(f.worker, snapshot(id, 1, {
      id: 0, tag: 'main', children: [
        { id: 1, tag: 'gt-link', props: { href: 'https://example.test' } },
        { id: 2, tag: 'gt-file-input', props: { accept: '.txt', multiple: true }, events: { 'gt-change': 11 } },
      ],
    }));
    await expect(f.sessions.componentAction(f.detachedHost, id, 1, 'open-link')).rejects.toThrow('DENIED');
    await expect(f.sessions.componentAction(f.host, id, 1, 'pick-files')).rejects.toThrow('DENIED');
    await f.sessions.componentAction(f.host, id, 1, 'open-link');
    expect(openLink).toHaveBeenCalledExactlyOnceWith('https://example.test/');
    const selected = f.sessions.componentAction(f.host, id, 2, 'pick-files');
    await vi.waitFor(() => expect(picker).toHaveBeenCalledWith(
      'demo', f.host.id, { accept: '.txt', multiple: true }, expect.any(Function)
    ));
    await f.sessions.send(f.host, { type: 'visibility', sessionId: id, visible: false, interactive: false });
    finish();
    await expect(selected).rejects.toThrow('DENIED');
    f.sessions.dispose();
    await f.activation.dispose();
  });
  it('accepts a trusted standalone plugin window as a Remote UI host', async () => {
    const f = setup();
    f.hosts.add(f.detachedHost);
    const sessionId = await f.sessions.mount(f.detachedHost, { ...input, instanceId: 'detached' });
    await f.sessions.frame(f.worker, snapshot(sessionId));
    await f.sessions.send(f.detachedHost, { type: 'ack', sessionId, revision: 1 });
    expect(f.detachedHost.send).toHaveBeenCalledWith(
      frames,
      expect.objectContaining({ sessionId })
    );
    f.sessions.dispose();
    await f.activation.dispose();
  });

  it('recovers an interrupted visible surface only with a new binding and a fresh snapshot', async () => {
    const f = setup();
    const id = await f.mount();
    await f.sessions.frame(f.worker, snapshot(id));
    f.sessions.interruptRuntime(f.worker.id);
    f.sessions.clearRuntime(f.worker.id);
    f.activation.markStopped('demo');
    expect(f.sessions.count('demo')).toBe(1);
    await expect(f.sessions.frame(f.worker, snapshot(id, 2))).rejects.toThrow();
    await f.sessions.send(f.host, click(id));
    f.state.worker = endpoint(4);
    f.activation.markRecovered('demo');
    f.sessions.recoverPlugin('demo');
    await vi.waitFor(() =>
      expect(f.state.worker.send).toHaveBeenCalledWith(
        channel,
        expect.objectContaining({ type: 'mount' })
      )
    );
    const binding = f.state.worker.send.mock.calls[0][1].sessionId;
    expect(binding).not.toEqual(id);
    await f.sessions.frame(f.state.worker, snapshot(binding));
    await f.sessions.send(f.host, { type: 'ack', sessionId: id, revision: 1 });
    expect(f.state.worker.send.mock.calls.some(([, m]) => m.type === 'event')).toBe(false);
    expect(f.host.send).toHaveBeenLastCalledWith(
      frames,
      expect.objectContaining({ state: 'connected', sessionId: id })
    );
    f.sessions.dispose();
    await f.activation.dispose();
  });
  it('samples only live counters, timing the first successful commit rather than delivery', async () => {
    const { sessions, mount, host, worker } = setup();
    const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
    try {
      const sessionId = await mount();
      const first = snapshot(sessionId, 1, {
        id: 1,
        tag: 'div',
        children: [{ id: 2, tag: 'span', text: '私密内容' }],
      });
      await sessions.frame(worker, first);
      await expect(sessions.send(host, { type: 'ack', sessionId, revision: 2 })).rejects.toThrow();
      const [pending] = sessions.metrics('demo');
      expect(pending.firstFrameMs).toBeUndefined();
      expect(pending.nodeCount).toBe(2);
      clock.mockReturnValue(125);
      await sessions.send(host, { type: 'ack', sessionId, revision: 1 });
      const patch: RemoteFrame = {
        type: 'patch',
        sessionId,
        revision: 2,
        baseRevision: 1,
        operations: [{ op: 'remove', nodeId: 2 }],
      };
      clock.mockReturnValue(200);
      await sessions.frame(worker, patch);
      await sessions.send(host, { type: 'ack', sessionId, revision: 2 });
      await sessions.send(host, {
        type: 'visibility',
        sessionId,
        visible: true,
        interactive: false,
      });
      expect(sessions.metrics('demo')[0].visible).toBe(true);
      await sessions.send(host, {
        type: 'visibility',
        sessionId,
        visible: false,
        interactive: false,
      });
      await sessions.send(host, { type: 'resync', sessionId, revision: 2 });
      await expect(sessions.frame(worker, first)).rejects.toThrow();
      expect(sessions.metrics('demo')).toEqual([
        {
          instanceId: 'a',
          firstFrameMs: 25,
          visible: false,
          nodeCount: 1,
          snapshots: 1,
          patches: 1,
          resyncs: 1,
          discarded: 1,
          bytes: Buffer.byteLength(JSON.stringify(first) + JSON.stringify(patch)),
        },
      ]);
      expect(pending.visible).toBe(true);
      expect(sessions.metrics('other')).toEqual([]);
      await mount();
      expect(sessions.metrics('demo')[0]).toMatchObject({ bytes: 0, snapshots: 0, visible: true });
      sessions.dispose();
      expect(sessions.metrics('demo')).toEqual([]);
    } finally {
      clock.mockRestore();
    }
  });

  it('caps instance details without truncating the total or exposing arbitrary layout strings', async () => {
    const { sessions, mount } = setup();
    await mount('/private/home/token');
    for (let i = 0; i < 32; i++) await mount('card-' + i);
    expect(sessions.count('demo')).toBe(33);
    const rows = sessions.metrics('demo');
    expect(rows).toHaveLength(32);
    expect(JSON.stringify(rows)).not.toContain('private');
    sessions.closeAll('workspace');
    expect(sessions.metrics('demo')).toEqual([]);
  });

  it('leases one shared worker, routes independent sessions and releases exactly once', async () => {
    const { mount, sessions, host, worker, start, workspace, leases } = setup();
    const [a, b] = await Promise.all([mount(), mount('b')]);
    expect(start).toHaveBeenCalledOnce();
    expect(a).not.toBe(b);
    expect(leases()).toBe(2);
    expect(workspace.requireWidgetOwner).toHaveBeenCalledWith('user', 'demo', 'a', 'clock');
    expect(worker.send).toHaveBeenCalledWith(channel, {
      ...input,
      type: 'mount',
      version: 1,
      theme: 'dark',
      surfaceMode: 'normal',
      locale: 'en',
      sessionId: a,
      visible: true,
      interactive: true,
      supportsContextMenu: true,
    });
    await sessions.frame(worker, snapshot(a));
    expect(host.send).toHaveBeenCalledWith(frames, snapshot(a));
    await sessions.send(host, { type: 'dispose', sessionId: a });
    await sessions.send(host, { type: 'dispose', sessionId: a });
    expect(leases()).toBe(1);
    await expect(sessions.frame(worker, snapshot(a))).rejects.toThrow();
    sessions.dispose();
    expect(leases()).toBe(0);
    expect(host.send).toHaveBeenCalledWith(
      frames,
      expect.objectContaining({ type: 'error', sessionId: b })
    );
    expect(worker.send).toHaveBeenCalledWith(channel, { type: 'dispose', sessionId: b });
    await expect(mount()).rejects.toThrow();
  });
  it('prevents a slow pending mount from replacing the newer session', async () => {
    const { mount, workspace, sessions, leases, worker, record, host } = setup();
    let resume: () => void;
    workspace.requireWidgetOwner.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        resume = resolve;
      })
    );
    const old = mount();
    const fresh = await mount();
    resume!();
    await expect(old).rejects.toThrow();
    expect(leases()).toBe(1);
    await sessions.frame(worker, snapshot(fresh));
    record.enabled = false;
    sessions.revalidate();
    expect(leases()).toBe(0);
    expect(host.send).toHaveBeenLastCalledWith(
      frames,
      expect.objectContaining({ type: 'error', sessionId: fresh })
    );
  });
  it('terminates only the offending session on worker errors and rate overflow', async () => {
    const { mount, worker, sessions, host, leases } = setup();
    const a = await mount(),
      b = await mount('b'),
      c = await mount('c');
    await sessions.frame(worker, { type: 'error', sessionId: a, message: 'render failed' });
    expect(host.send).toHaveBeenCalledWith(frames, {
      type: 'error',
      sessionId: a,
      message: 'render failed',
    });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(10);
    try {
      for (let revision = 1; revision <= 30; revision++) {
        await sessions.frame(worker, snapshot(b, revision));
        await sessions.send(host, { type: 'ack', sessionId: b, revision });
      }
      await expect(sessions.frame(worker, snapshot(b, 31))).rejects.toThrow('QUOTA');
    } finally {
      clock.mockRestore();
    }
    expect(leases()).toBe(1);
    await sessions.frame(worker, snapshot(c));
    sessions.clearRuntime(host.id);
    expect(leases()).toBe(0);
  });
  it('denies a non-remote contribution or missing grant before waking', async () => {
    const { record, mount, start } = setup();
    record.approvedPermissions = [];
    await expect(mount()).rejects.toThrow();
    record.approvedPermissions = ['ui.contribute'];
    record.manifest.contributes.widgets = [];
    await expect(mount()).rejects.toThrow();
    expect(start).not.toHaveBeenCalled();
  });
  it('rolls back permission loss and workspace round trips during startup', async () => {
    for (const revoke of [true, false]) {
      const { mount, start, record, state, sessions, leases, worker } = setup();
      start.mockImplementationOnce(async () => {
        if (revoke) record.approvedPermissions = [];
        else {
          state.workspace = 'guest';
          sessions.closeAll('workspace');
          state.workspace = 'user';
        }
      });
      await expect(mount()).rejects.toThrow();
      expect(leases()).toBe(0);
      expect(worker.send.mock.calls.some(([, m]) => m.type === 'mount')).toBe(false);
    }
  });
  it('rolls back registration and delivery failures and permits retry', async () => {
    const { start, worker, mount, leases, sessions } = setup();
    start.mockRejectedValueOnce(new Error('registration'));
    await expect(mount()).rejects.toThrow('registration');
    worker.send.mockImplementationOnce(() => {
      throw Error('send failed');
    });
    await expect(mount()).rejects.toThrow('send failed');
    expect(leases()).toBe(0);
    expect(sessions.count('demo')).toBe(0);
    await mount();
    expect(leases()).toBe(1);
    sessions.clearPlugin('demo');
    expect(leases()).toBe(0);
  });
  it('rejects stale worker replies after a crash and reactivation', async () => {
    const { mount, sessions, worker, state, activation, start, host } = setup();
    const old = await mount();
    sessions.clearRuntime(worker.id);
    await activation.unregister('demo');
    activation.register('demo');
    state.worker = endpoint(3);
    const fresh = await mount();
    expect(start).toHaveBeenCalledTimes(2);
    expect(fresh).not.toBe(old);
    await expect(sessions.frame(worker, snapshot(old))).rejects.toThrow();
    await expect(sessions.frame(worker, snapshot(fresh))).rejects.toThrow();
    await sessions.frame(state.worker, snapshot(fresh));
    expect(host.send).toHaveBeenLastCalledWith(frames, snapshot(fresh));
  });
  it('checks sender, bindings, sequence, visibility and live layout ownership on each event', async () => {
    const { sessions, host, worker, workspace, mount, leases } = setup();
    const id = await mount();
    await expect(sessions.frame(host, snapshot(id))).rejects.toThrow();
    await sessions.frame(worker, snapshot(id));
    await expect(sessions.send(worker, click(id))).rejects.toThrow();
    await expect(sessions.send(host, { ...click(id), bindingId: 9 })).rejects.toThrow();
    await Promise.all([sessions.send(host, click(id)), sessions.send(host, click(id, 2))]);
    await expect(sessions.send(host, click(id))).rejects.toThrow();
    await sessions.send(host, {
      type: 'visibility',
      sessionId: id,
      visible: true,
      interactive: false,
    });
    await expect(sessions.send(host, click(id, 3))).rejects.toThrow();
    workspace.requireWidgetOwner.mockRejectedValueOnce(Error('removed'));
    await expect(sessions.send(host, click(id, 4))).rejects.toThrow('removed');
    expect(leases()).toBe(0);
    expect(
      worker.send.mock.calls.filter(([, m]) => m.type === 'event').map(([, m]) => m.sequence)
    ).toEqual([1, 2]);
  });
  it('rejects old IDs and drops late frames across workspaces', async () => {
    const { sessions, host, worker, state, mount } = setup();
    const a = await mount();
    state.workspace = 'guest';
    await expect(sessions.frame(worker, snapshot(a))).rejects.toThrow();
    const b = await mount();
    await expect(sessions.send(host, click(a))).rejects.toThrow();
    await sessions.frame(worker, snapshot(b));
    expect(host.send).not.toHaveBeenCalledWith(frames, snapshot(a));
  });
  it('resyncs gaps once and enforces ordered acknowledgements and backpressure', async () => {
    const { sessions, host, worker, mount, leases } = setup();
    const sessionId = await mount();
    await sessions.frame(worker, snapshot(sessionId));
    const gap: RemoteFrame = {
      type: 'patch' as const,
      sessionId,
      baseRevision: 2,
      revision: 3,
      operations: [],
    };
    await sessions.frame(worker, gap);
    await sessions.frame(worker, gap);
    expect(worker.send.mock.calls.filter(([, m]) => m.type === 'resync')).toHaveLength(1);
    expect(sessions.metrics('demo')[0]).toMatchObject({ resyncs: 1, discarded: 2, patches: 0 });
    await sessions.frame(worker, snapshot(sessionId, 4));
    await expect(sessions.send(host, { type: 'ack', sessionId, revision: 3 })).rejects.toThrow();
    await sessions.send(host, { type: 'ack', sessionId, revision: 4 });
    await sessions.frame(worker, snapshot(sessionId, 5));
    await sessions.frame(worker, snapshot(sessionId, 6));
    await expect(sessions.frame(worker, snapshot(sessionId, 7))).rejects.toThrow();
    expect(leases()).toBe(0);
  });
  it('isolates node, frame, and event limits and records the failure', async () => {
    const { sessions, worker, host, mount, audit } = setup();
    const a = await mount(),
      b = await mount('b'),
      c = await mount('c'),
      d = await mount('d');
    await expect(
      sessions.frame(
        worker,
        snapshot(a, 1, {
          id: 0,
          tag: 'div',
          children: Array.from({ length: 1024 }, (_, i) => ({ id: i + 1, tag: 'div' })),
        })
      )
    ).rejects.toThrow();
    await expect(
      sessions.frame(
        worker,
        snapshot(b, 1, {
          id: 0,
          tag: 'div',
          children: Array.from({ length: 40 }, (_, i) => ({
            id: i + 1,
            tag: 'span',
            text: 'x'.repeat(8000),
          })),
        })
      )
    ).rejects.toThrow();
    await sessions.frame(worker, snapshot(c));
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      for (let i = 1; i <= 180; i++) await sessions.send(host, click(c, i));
      await expect(sessions.send(host, click(c, 181))).rejects.toThrow('QUOTA');
    } finally {
      now.mockRestore();
    }
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'remote-ui.quota', result: 'denied' })
    );
    await sessions.frame(worker, snapshot(d));
    await sessions.send(host, click(d));
    expect(sessions.count('demo')).toBe(1);
  });
});

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aZkAAAAASUVORK5CYII=',
  'base64'
);
const src = 'asset:dist/assets/logo.png';
async function assets() {
  const fixture = setup();
  const base = await mkdtemp(path.join(tmpdir(), 'remote-assets-'));
  const dist = path.join(base, 'package', 'dist');
  await mkdir(path.join(dist, 'assets'), { recursive: true });
  fixture.record.resolvedEntryPaths.worker = path.join(dist, 'worker.html');
  const logo = path.join(dist, 'assets', 'logo.png');
  await writeFile(logo, png);
  return {
    ...fixture,
    base,
    dist,
    logo,
    cleanup: () => rm(base, { recursive: true, force: true }),
  };
}
describe('remote widget assets', () => {
  it('returns only live image references to their owner and invalidates on patch and revoke', async () => {
    const { sessions, host, worker, mount, cleanup, record } = await assets();
    try {
      const sessionId = await mount(),
        b = await mount('b');
      await sessions.frame(worker, snapshot(sessionId, 1, { id: 1, tag: 'img', props: { src } }));
      await expect(sessions.readAsset(worker, sessionId, src)).rejects.toThrow();
      await expect(sessions.readAsset(host, b, src)).rejects.toThrow();
      await expect(
        sessions.readAsset(host, sessionId, 'asset:dist/assets/other.png')
      ).rejects.toThrow();
      const result = await sessions.readAsset(host, sessionId, src);
      expect(result.mime).toBe('image/png');
      expect(Buffer.from(result.bytes)).toEqual(png);
      await sessions.frame(worker, {
        type: 'patch',
        sessionId,
        revision: 2,
        baseRevision: 1,
        operations: [{ op: 'setProperty', nodeId: 1, name: 'src', value: null }],
      });
      await expect(sessions.readAsset(host, sessionId, src)).rejects.toThrow();
      await sessions.frame(worker, snapshot(b, 1, { id: 1, tag: 'gt-image', props: { src } }));
      record.approvedPermissions = [];
      await expect(sessions.readAsset(host, b, src)).rejects.toThrow();
    } finally {
      await cleanup();
    }
  });
  it('refuses traversal, a directory junction, non-images and encoded or decoded oversize files', async () => {
    const { record, base, dist, logo, cleanup } = await assets();
    try {
      const outside = path.join(base, 'outside');
      await mkdir(outside);
      await writeFile(path.join(outside, 'logo.png'), png);
      await symlink(outside, path.join(dist, 'link'), 'junction');
      for (const value of [
        'asset:dist/link/logo.png',
        'asset:dist/assets/../../../outside/logo.png',
        'dist/assets/logo.png',
        'asset:dist/assets/logo.png:stream',
        'asset:dist/assets/logo.svg',
      ])
        await expect(readRemoteAsset(record, value)).rejects.toThrow('REMOTE_ASSET_DENIED');
      const large = Buffer.from(png);
      large.writeUInt32BE(4096, 16);
      large.writeUInt32BE(4096, 20);
      for (const content of [
        large,
        Buffer.from('<svg></svg>'),
        Buffer.alloc(REMOTE_ASSET_LIMITS.bytes + 1),
      ]) {
        await writeFile(logo, content);
        await expect(readRemoteAsset(record, src)).rejects.toThrow('REMOTE_ASSET_DENIED');
      }
    } finally {
      await cleanup();
    }
  });
});

describe('execution-independent surfaces', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  function wired() {
    const f = setup();
    f.stop.mockImplementation(() => {
      f.sessions.freezePlugin('demo');
      f.sessions.clearRuntime(f.state.worker.id);
      f.state.worker = endpoint(f.state.worker.id + 1);
    });
    const visibility = (sessionId: string, visible: boolean, interactive = visible) =>
      f.sessions.send(f.host, { type: 'visibility', sessionId, visible, interactive });
    const ack = (sessionId: string, revision = 1) =>
      f.sessions.send(f.host, { type: 'ack', sessionId, revision });
    const messages = (type: string) =>
      f.state.worker.send.mock.calls.map((call) => call[1]).filter((msg) => msg.type === type);
    return { ...f, visibility, ack, messages };
  }
  function button(id = 1, binding = 7, key = 'open'): RemoteNode {
    return {
      id,
      tag: 'button',
      text: 'Open',
      props: { 'data-restorable': true, ...(key && { 'data-action-key': key }) },
      events: { click: binding },
    };
  }
  async function frozen(node = button()) {
    const f = wired();
    Object.assign(f.record.manifest, {
      workerRuntime: 'pooled',
      executionApiVersion: 1,
      entry: { worker: 'dist/worker.js' },
    });
    const id = await f.mount();
    await f.sessions.frame(f.worker, snapshot(id, 1, node));
    expect(f.leases()).toBe(1);
    expect(f.sessions.cacheMetrics().entries).toBe(0);
    await f.ack(id);
    expect(f.leases()).toBe(0);
    await vi.advanceTimersByTimeAsync(60000);
    expect(f.activation.snapshot('demo').state).toBe('suspended');
    expect(f.sessions.count('demo')).toBe(1);
    expect(f.host.send).toHaveBeenLastCalledWith(
      frames,
      expect.objectContaining({ type: 'connection', state: 'frozen', sessionId: id })
    );
    return { ...f, id };
  }
  it('does not count menus as offscreen, cancels grace at 29s, releases at 30s and stops 60s later', async () => {
    const f = wired();
    const id = await f.mount();
    await f.sessions.frame(f.worker, snapshot(id));
    await f.ack(id);
    f.host.send.mockClear();
    await f.visibility(id, true, false);
    await vi.advanceTimersByTimeAsync(91000);
    expect(f.stop).not.toHaveBeenCalled();
    await f.visibility(id, false);
    await f.sessions.frame(f.worker, snapshot(id, 2));
    await f.sessions.frame(f.worker, snapshot(id, 3));
    expect(f.messages('resync')).toHaveLength(1);
    expect(f.host.send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(29000);
    await f.visibility(id, true);
    await f.sessions.frame(f.worker, snapshot(id, 4));
    await f.ack(id, 4);
    await vi.advanceTimersByTimeAsync(1001);
    expect(f.leases()).toBe(1);
    await f.visibility(id, false);
    await vi.advanceTimersByTimeAsync(29999);
    await f.visibility(id, false);
    expect(f.leases()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.leases()).toBe(0);
    await vi.advanceTimersByTimeAsync(59999);
    expect(f.stop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(f.stop).toHaveBeenCalledOnce();
    await f.visibility(id, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.start).toHaveBeenCalledTimes(2);
    const fresh = f.messages('mount')[0].sessionId;
    expect(fresh).not.toBe(id);
    await f.sessions.frame(f.state.worker, snapshot(fresh));
    expect(f.host.send).toHaveBeenLastCalledWith(frames, snapshot(id));
    f.sessions.dispose();
    await f.activation.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('releases siblings independently without cancelling playback and never revives cleared sessions', async () => {
    const f = wired();
    const [a, b] = await Promise.all([f.mount(), f.mount('b')]);
    await f.sessions.frame(f.worker, snapshot(b));
    await f.ack(b);
    const play = await f.activation.acquireLease('demo', 'manual', {
      kind: 'media',
      owner: 'service',
    });
    await f.visibility(a, false);
    await vi.advanceTimersByTimeAsync(30000);
    expect(f.leases()).toBe(2);
    await f.visibility(b, false);
    await vi.advanceTimersByTimeAsync(90000);
    expect(f.stop).not.toHaveBeenCalled();
    f.sessions.clearPlugin('demo');
    expect(f.activation.snapshot('demo').blockers).toEqual(['media']);
    play.release();
    await vi.advanceTimersByTimeAsync(60000);
    expect(f.stop).toHaveBeenCalledOnce();
    expect(f.start).toHaveBeenCalledOnce();
    expect(f.sessions.count('demo')).toBe(0);
  });
  it('uses a new endpoint and handler, waits for the new ACK and consumes the intent exactly once', async () => {
    const f = await frozen();
    const { sessions, host, worker, id } = f;
    await expect(sessions.frame(worker, snapshot(id, 2))).rejects.toThrow();
    await sessions.send(host, click(id));
    await sessions.send(host, click(id, 2));
    await vi.advanceTimersByTimeAsync(0);
    expect(f.start).toHaveBeenCalledTimes(2);
    expect(f.messages('mount')).toHaveLength(1);
    const binding = f.messages('mount')[0].sessionId;
    expect(binding).not.toBe(id);
    await expect(sessions.frame(worker, snapshot(binding))).rejects.toThrow();
    await expect(sessions.frame(f.state.worker, snapshot(id))).rejects.toThrow();
    await sessions.frame(f.state.worker, snapshot(binding, 1, button(21, 76)));
    expect(f.messages('event')).toEqual([]);
    await f.ack(id);
    await expect(f.ack(id)).rejects.toThrow();
    await expect(sessions.send(host, click(id))).rejects.toThrow();
    expect(f.messages('event')).toEqual([{ ...click(binding), nodeId: 21, bindingId: 76 }]);
    expect(sessions.count('demo')).toBe(1);
    sessions.dispose();
    await f.activation.dispose();
  });
  it.each(['absent', 'changed', 'disabled', 'missing', 'timeout', 'ambiguous', 'label'] as const)(
    'wakes but requires explicit confirmation when %s',
    async (reason) => {
      const f = await frozen(button(1, 7, reason === 'absent' ? '' : 'open'));
      await f.sessions.send(f.host, click(f.id));
      await vi.advanceTimersByTimeAsync(reason === 'timeout' ? 10001 : 0);
      const fresh = f.messages('mount')[0].sessionId;
      let next = button(2, 8, reason === 'changed' ? 'remove' : 'open');
      if (reason === 'disabled') next.props.disabled = true;
      if (reason === 'missing') delete next.events;
      if (reason === 'label') next.text = 'Delete';
      if (reason === 'ambiguous') next = { id: 0, tag: 'div', children: [next, button(3, 9)] };
      await f.sessions.frame(f.state.worker, snapshot(fresh, 1, next));
      await f.ack(f.id);
      expect(f.messages('event')).toEqual([]);
      expect(f.host.send).toHaveBeenLastCalledWith(
        frames,
        expect.objectContaining({ state: 'confirm' })
      );
      f.sessions.dispose();
      await f.activation.dispose();
    }
  );
  it('rechecks the grant at ACK and cancels the old intent and cache on workspace A-B-A', async () => {
    const f = await frozen();
    await f.sessions.send(f.host, click(f.id));
    await vi.advanceTimersByTimeAsync(0);
    const fresh = f.messages('mount')[0].sessionId;
    await f.sessions.frame(f.state.worker, snapshot(fresh, 1, button(2, 8)));
    f.record.approvedPermissions = [];
    await expect(f.ack(f.id)).rejects.toThrow();
    expect(f.messages('event')).toEqual([]);
    expect(f.sessions.count('demo')).toBe(0);
    const g = await frozen();
    await g.sessions.send(g.host, click(g.id));
    g.sessions.closeAll('workspace');
    await vi.advanceTimersByTimeAsync(20000);
    expect(g.messages('event')).toEqual([]);
    expect(g.sessions.cacheMetrics().entries).toBe(0);
    await g.activation.dispose();
  });
  it('restores an ACKed display-only copy without waking, rejects a different installation', async () => {
    const f = await frozen();
    await f.sessions.send(f.host, { type: 'dispose', sessionId: f.id });
    const next = await f.mount();
    expect(next).not.toBe(f.id);
    expect(f.start).toHaveBeenCalledOnce();
    expect(f.host.send).toHaveBeenLastCalledWith(
      frames,
      expect.objectContaining({
        state: 'frozen',
        sessionId: next,
        tree: expect.objectContaining({ root: expect.objectContaining({ events: { click: 1 } }) }),
      })
    );
    await f.sessions.send(f.host, { type: 'dispose', sessionId: next });
    f.record.packageSha256 = 'b'.repeat(64);
    await f.mount();
    expect(f.start).toHaveBeenCalledTimes(2);
    expect(f.sessions.cacheMetrics().entries).toBe(0);
    f.sessions.dispose();
    await f.activation.dispose();
  });
  it('refreshes a scheduled card once on expiry and discards stale async timers on disable', async () => {
    const node = button();
    Object.assign(node.props, { 'data-update-mode': 'scheduled', 'data-cache-ttl-ms': 61000 });
    const f = await frozen(node);
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.messages('mount')).toHaveLength(1);
    f.sessions.clearPlugin('demo');
    await f.activation.unregister('demo');
    await vi.advanceTimersByTimeAsync(120000);
    expect(f.start).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('keeps both intents in their own surfaces and coalesces wake behind an in-flight stop', async () => {
    const f = wired();
    let finish: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    f.stop.mockImplementationOnce(async () => {
      f.sessions.freezePlugin('demo');
      f.sessions.clearRuntime(f.worker.id);
      await gate;
      f.state.worker = endpoint(20);
    });
    const ids = await Promise.all([f.mount(), f.mount('b')]);
    for (const id of ids) {
      await f.sessions.frame(f.worker, snapshot(id, 1, button()));
      await f.ack(id);
    }
    await vi.advanceTimersByTimeAsync(60000);
    expect(f.activation.snapshot('demo').state).toBe('suspending');
    await Promise.all(ids.map((id) => f.sessions.send(f.host, click(id))));
    await vi.advanceTimersByTimeAsync(0);
    expect(f.start).toHaveBeenCalledOnce();
    finish!();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.start).toHaveBeenCalledTimes(2);
    const mounts = f.messages('mount');
    expect(mounts).toHaveLength(2);
    for (const mount of mounts) {
      const index = mount.instanceId === 'a' ? 0 : 1;
      await f.sessions.frame(
        f.state.worker,
        snapshot(mount.sessionId, 1, button(10 + index, 80 + index))
      );
      await f.ack(ids[index]);
      expect(f.messages('event').at(-1)).toMatchObject({
        sessionId: mount.sessionId,
        nodeId: 10 + index,
        bindingId: 80 + index,
      });
    }
    f.sessions.dispose();
    await f.activation.dispose();
  });
  it('reclaims an offscreen cache and remounts without losing the surface identity', async () => {
    const f = await frozen();
    f.sessions.memoryPressure();
    expect(f.sessions.cacheMetrics().entries).toBe(1);
    await f.visibility(f.id, false);
    f.sessions.memoryPressure();
    expect(f.sessions.cacheMetrics()).toMatchObject({ entries: 0, bytes: 0, pressure: 1 });
    expect(f.host.send).toHaveBeenLastCalledWith(
      frames,
      expect.objectContaining({ sessionId: f.id, state: 'detached' })
    );
    await f.visibility(f.id, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.messages('mount')).toHaveLength(1);
    expect(f.sessions.count('demo')).toBe(1);
    f.sessions.dispose();
    await f.activation.dispose();
  });
  it('cancels a stale scheduled refresh and rejects forged host connection frames', async () => {
    const f = wired();
    const id = await f.mount();
    const node = button();
    Object.assign(node.props, { 'data-update-mode': 'scheduled', 'data-cache-ttl-ms': 1000 });
    await f.sessions.frame(f.worker, snapshot(id, 1, node));
    await f.ack(id);
    const forged = { type: 'connection', sessionId: id, state: 'frozen' } as unknown as RemoteFrame;
    await expect(f.sessions.frame(f.worker, forged)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.messages('mount')).toHaveLength(2);
    expect(f.start).toHaveBeenCalledOnce();
    await expect(f.sessions.frame(f.worker, snapshot(id, 2, node))).rejects.toThrow();
    const binding = f.messages('mount')[1].sessionId;
    await f.sessions.frame(f.worker, snapshot(binding, 1, node));
    await f.ack(id);
    f.sessions.clearPlugin('demo');
    await vi.advanceTimersByTimeAsync(5000);
    expect(f.messages('mount')).toHaveLength(2);
    await f.activation.dispose();
  });
  it('does not replay an uncertain write after a delivery failure', async () => {
    const f = await frozen();
    await f.sessions.send(f.host, click(f.id));
    await vi.advanceTimersByTimeAsync(0);
    const binding = f.messages('mount')[0].sessionId;
    await f.sessions.frame(f.state.worker, snapshot(binding, 1, button(4, 5)));
    f.state.worker.send.mockImplementation((_channel: string, msg: { type: string }) => {
      if (msg.type === 'event') throw new Error('delivery unknown');
    });
    await expect(f.ack(f.id)).rejects.toThrow('delivery unknown');
    expect(f.messages('event')).toHaveLength(1);
    await expect(f.ack(f.id)).rejects.toThrow();
    await f.mount();
    expect(f.messages('event')).toHaveLength(1);
    f.sessions.dispose();
    await f.activation.dispose();
  });
  it('does not sleep an editable draft or cache a sensitive card and bounds a silent mount', async () => {
    const f = wired();
    const [id, sensitive, silent] = await Promise.all([
      f.mount(),
      f.mount('sensitive'),
      f.mount('silent'),
    ]);
    await f.sessions.frame(
      f.worker,
      snapshot(id, 1, {
        id: 1,
        tag: 'textarea',
        props: { 'data-restorable': true },
        events: { input: 9 },
      })
    );
    await f.ack(id);
    await f.sessions.send(f.host, { ...click(id), name: 'input', bindingId: 9, value: 'unsaved' });
    const node = button();
    node.props['data-sensitive'] = true;
    await f.sessions.frame(f.worker, snapshot(sensitive, 1, node));
    await f.ack(sensitive);
    expect(f.sessions.cacheMetrics().entries).toBe(0);
    await f.visibility(id, false);
    await vi.advanceTimersByTimeAsync(90000);
    expect(f.leases()).toBe(2);
    expect(f.host.send).toHaveBeenCalledWith(
      frames,
      expect.objectContaining({ sessionId: silent, type: 'error' })
    );
    expect(f.stop).not.toHaveBeenCalled();
    f.sessions.dispose();
    await f.activation.dispose();
  });
  it('rejects an incompatible pooled worker before activation', async () => {
    const f = wired();
    Object.assign(f.record.manifest, { workerRuntime: 'pooled', executionApiVersion: 2 });
    await expect(f.mount()).rejects.toThrow();
    expect(f.start).not.toHaveBeenCalled();
  });
  it('sends only the final compatible slider value to a fresh binding', async () => {
    const node: RemoteNode = {
      id: 1,
      tag: 'input',
      props: {
        type: 'range',
        value: 0,
        min: 0,
        max: 100,
        'data-restorable': true,
        'data-action-key': 'seek',
      },
      events: { input: 6, change: 7 },
    };
    const f = await frozen(node);
    await f.sessions.send(f.host, { ...click(f.id), name: 'change', value: 74 });
    await vi.advanceTimersByTimeAsync(0);
    const binding = f.messages('mount')[0].sessionId;
    await f.sessions.frame(
      f.state.worker,
      snapshot(binding, 1, { ...node, id: 2, events: { change: 33 } })
    );
    await f.ack(f.id);
    expect(f.messages('event')).toEqual([
      { ...click(binding), name: 'change', value: 74, nodeId: 2, bindingId: 33 },
    ]);
    f.sessions.dispose();
    await f.activation.dispose();
  });
});

describe('remote page sessions', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const page = { pluginId: 'demo', pageId: 'main', width: 1050, height: 700 };
  async function pages() {
    const f = setup();
    await f.activation.unregister('demo');
    f.activation.register('demo', { activationEvents: ['onPage:main', 'onWidgetVisible:clock'] });
    Object.assign(f.record.manifest, {
      workerRuntime: 'pooled',
      executionApiVersion: 1,
      entry: { worker: 'dist/worker.js' },
    });
    f.record.manifest.contributes.pages = [{ id: 'main', title: 'Main' }];
    return f;
  }
  it('uses page activation, a host-generated ID and the same event, frame, asset, resize and disposal routes', async () => {
    const { sessions, worker, host, workspace, activation, leases, start, stop } = await pages();
    const spoof = { ...page, instanceId: 'attacker', widgetId: 'clock', colSpan: 1, rowSpan: 1 };
    const a = await sessions.mountPage(host, spoof);
    const b = await sessions.mountPage(host, { ...page, pageTarget: 'source:entry' });
    expect(start).toHaveBeenCalledWith('demo', 'onPage:main', expect.any(AbortSignal));
    const [first, second] = worker.send.mock.calls.map((call) => call[1]);
    expect(first).toMatchObject({
      type: 'mount',
      sessionId: a,
      pluginId: 'demo',
      widgetId: 'page:main',
      width: 1050,
      height: 700,
      colSpan: 12,
      rowSpan: 12,
    });
    expect(first.instanceId).not.toBe('attacker');
    expect(first.instanceId).not.toBe(second.instanceId);
    expect(first.pageTarget).toBeUndefined();
    expect(second.pageTarget).toBe('source:entry');
    expect(a).not.toBe(b);
    expect(leases()).toBe(2);
    await sessions.frame(
      worker,
      snapshot(a, 1, {
        id: 1,
        tag: 'button',
        props: { 'data-restorable': true },
        events: { click: 7 },
      })
    );
    await sessions.send(host, { type: 'ack', sessionId: a, revision: 1 });
    await sessions.send(host, click(a));
    expect(worker.send).toHaveBeenLastCalledWith(channel, click(a));
    await expect(sessions.readAsset(host, a, 'asset:dist/not-present.png')).rejects.toThrow();
    await sessions.send(host, {
      type: 'resize',
      sessionId: a,
      width: 900,
      height: 500,
      colSpan: 1,
      rowSpan: 1,
    });
    expect(worker.send).toHaveBeenLastCalledWith(
      channel,
      expect.objectContaining({ type: 'resize', width: 900, height: 500, colSpan: 12, rowSpan: 12 })
    );
    await sessions.send(host, {
      type: 'visibility',
      sessionId: a,
      visible: false,
      interactive: false,
    });
    await sessions.send(host, { type: 'dispose', sessionId: b });
    await vi.advanceTimersByTimeAsync(180000);
    expect(leases()).toBe(1);
    expect(activation.snapshot('demo').blockers).toEqual(['page']);
    expect(await activation.suspend('demo')).toBe(false);
    expect(sessions.cacheMetrics()).toMatchObject({ entries: 0, hits: 0, misses: 0 });
    expect(workspace.requireWidgetOwner).not.toHaveBeenCalled();
    expect(workspace.requireActive).toHaveBeenCalled();
    await sessions.send(host, { type: 'dispose', sessionId: a });
    expect(leases()).toBe(0);
    await vi.advanceTimersByTimeAsync(60000);
    expect(stop).toHaveBeenCalledOnce();
  });
  it('rejects unknown, unapproved, embedded-only or forged page mounts and rechecks registration after mount', async () => {
    const { sessions, host, worker, record, start, leases } = await pages();
    await expect(sessions.mountPage(worker, page)).rejects.toThrow();
    await expect(sessions.mountPage(host, { ...page, pageId: 'unknown' })).rejects.toThrow();
    await expect(sessions.mount(host, { ...input, widgetId: 'page:main' })).rejects.toThrow();
    await expect(sessions.mountPage(host, { ...page, width: NaN })).rejects.toThrow();
    record.approvedPermissions = [];
    await expect(sessions.mountPage(host, page)).rejects.toThrow();
    record.approvedPermissions = ['ui.contribute'];
    Object.assign(record, { installSource: { type: 'builtin' } });
    Object.assign(record.manifest.contributes, { knowledgeEditors: [{ pageId: 'main' }] });
    await expect(sessions.mountPage(host, page)).rejects.toThrow();
    record.manifest.contributes.knowledgeEditors = [];
    expect(start).not.toHaveBeenCalled();
    const id = await sessions.mountPage(host, page);
    record.manifest.contributes.pages = [];
    await expect(sessions.frame(worker, snapshot(id))).rejects.toThrow();
    expect(leases()).toBe(0);
    sessions.dispose();
  });
});
