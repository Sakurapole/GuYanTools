import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { nextTick } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultAppConfig, type AppConfigPatch } from '@/contracts/app_config';
import type { TerminalLayoutMode, TerminalSessionDescriptor } from '@/contracts/terminal';
import { useAppConfigStore } from '../../stores/app_config_store';
import { useSshStore } from '../../stores/ssh_store';
import { useTerminalStore } from '../../stores/terminal_store';
import { useContextMenu } from '../../composables/useContextMenu';
import TerminalPage from './TerminalPage.vue';

const focus = vi.hoisted(() => vi.fn());
vi.mock('./TerminalViewport.vue', () => ({
  default: {
    props: ['sessionId', 'autoFocus'],
    template: '<div class="test-screen" tabindex="0" :data-session="sessionId"></div>',
    methods: {
      focus(this: { $el: HTMLElement }) {
        focus();
        this.$el.focus();
      },
      clear: vi.fn(),
      clearSearchResults: vi.fn(),
    },
  },
}));
vi.mock('../../composables/useInAppNotification', () => ({
  notifySuccess: vi.fn(),
  notifyError: vi.fn(),
}));

enableAutoUnmount(afterEach);
afterEach(() => {
  useContextMenu().close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  focus.mockClear();
});

async function setup(layoutMode: TerminalLayoutMode = 'grid') {
  const pinia = createPinia();
  const config = createDefaultAppConfig();
  config.features.terminal.layoutMode = layoutMode;
  const app = useAppConfigStore(pinia);
  app.hydrate(config);
  const updateConfig = vi.fn(async (patch: AppConfigPatch) => {
    Object.assign(config.features.terminal, patch.features?.terminal);
    return structuredClone(config);
  });

  const local = {
    id: 'pwsh',
    label: 'PowerShell',
    isDefault: true,
    command: 'pwsh.exe',
    args: [] as string[],
  };
  const remote = {
    id: 'build',
    label: '构建机',
    host: 'host.test',
    port: 22,
    username: 'user',
    authType: 'password',
    savePassword: true,
  };
  const sessions: TerminalSessionDescriptor[] = [
    {
      sessionId: 'one',
      profileId: 'pwsh',
      profileLabel: 'PowerShell',
      status: 'running',
      attachedTarget: 'main',
    },
  ];
  const createSession = vi.fn(async () => {
    const session = { ...sessions[0], sessionId: 'two' };
    sessions.push(session);
    return session;
  });
  const connect = vi.fn(async () => ({
    ...remote,
    sessionId: 'server',
    profileId: 'build',
    profileLabel: '构建机',
    status: 'connected',
    attachedTarget: 'main',
  }));
  const disconnect = vi.fn().mockResolvedValue(undefined);
  const killSession = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  vi.stubGlobal('appConfigApi', { updateConfig });
  vi.stubGlobal('terminalApi', {
    listProfiles: async () => [local],
    listSessions: async () => [...sessions],
    getBuffer: async () => '',
    onEvent: vi.fn(),
    createSession,
    killSession,
  });
  const empty = vi.fn().mockResolvedValue([]);
  vi.stubGlobal('sshApi', {
    listProfiles: async () => [remote],
    listSessions: empty,
    listManagedKeys: empty,
    listFolders: empty,
    listForwardStatus: empty,
    listPortForwards: empty,
    onEvent: vi.fn(),
    connect,
    disconnect,
  });

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/terminal', name: 'Terminal', component: TerminalPage }],
  });
  await router.push('/terminal');
  const page = mount(TerminalPage, {
    attachTo: document.body,
    global: {
      plugins: [pinia, router],
      stubs: {
        TerminalProfileDialog: true,
        SshKeyManagerDialog: true,
        SshFingerprintDialog: true,
        PortForwardDialog: true,
        SshSidebarTab: true,
        UiDialog: true,
      },
    },
  });
  await flushPromises();
  const switchMode = async (value: string) => {
    page
      .get('.terminal-view-switch')
      .element.dispatchEvent(new CustomEvent('gt-change', { detail: { value } }));
    await flushPromises();
  };
  return {
    page,
    switchMode,
    router,
    app,
    updateConfig,
    createSession,
    killSession,
    connect,
    disconnect,
    terminal: useTerminalStore(pinia),
    ssh: useSshStore(pinia),
  };
}

function pointer(target: EventTarget, type: string, x: number, y: number) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  target.dispatchEvent(Object.assign(event, { pointerId: 1 }));
}

describe('terminal cards', () => {
  it('only grants live startup responses to the first viewport of a newly created local shell', async () => {
    const { page, terminal } = await setup();
    expect(terminal.claimSessionStart('one')).toBe(false);
    await page.get('[data-card-open="profile:local:pwsh"]').trigger('click');
    await flushPromises();
    expect(terminal.claimSessionStart('two')).toBe(true);
    expect(terminal.claimSessionStart('two')).toBe(false);
    await terminal.refreshSessions();
    expect(terminal.claimSessionStart('two')).toBe(false);
  });

  it('opens local and SSH sessions from launchers, preserves live viewports and returns to the board after close', async () => {
    const { page, connect, disconnect, createSession, killSession } = await setup();
    expect(page.find('.terminal-sidebar').exists()).toBe(false);
    expect(page.findAll('.terminal-card--profile')).toHaveLength(2);
    expect(page.findAll('.terminal-card .test-screen')).toHaveLength(1);
    expect(page.find('.terminal-pane-resizer').exists()).toBe(false);
    await page.get('[data-card-open="profile:local:pwsh"]').trigger('click');
    await flushPromises();
    expect(createSession).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(page.get('[data-session="two"]').element);
    await page.get('[data-card-open="profile:ssh:build"]').trigger('click');
    await flushPromises();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(page.findAll('.terminal-pane')).toHaveLength(3);
    const session = page.get('[data-session="server"]').element;
    expect(session.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(session);
    focus.mockClear();
    await page.get('[data-card-open="ssh:server"]').trigger('click');
    await flushPromises();
    expect(page.get('.terminal-card--expanded .test-screen').element).toBe(session);
    expect(session.hasAttribute('inert')).toBe(false);
    expect(page.findAll('.terminal-pane[inert]')).toHaveLength(2);
    expect(page.findAll('.terminal-toolbar gt-select')).toHaveLength(2);
    expect(page.find('[aria-label="恢复布局大小"]').exists()).toBe(false);
    expect(page.find('[title="保存当前连接布局"]').exists()).toBe(false);
    expect(focus).toHaveBeenCalledTimes(1);
    await page.get('.terminal-toolbar__back').trigger('click');
    await flushPromises();
    expect(page.get('[data-session="server"]').element).toBe(session);
    expect(document.activeElement).toBe(session);
    expect(disconnect).not.toHaveBeenCalled();
    expect(killSession).not.toHaveBeenCalled();
    await page.get('[data-card-open="ssh:server"]').trigger('click');
    await page.get('[aria-label="关闭终端"]').trigger('click');
    await flushPromises();
    expect(disconnect).toHaveBeenCalledWith('server');
    expect(page.find('.terminal-canvas--board').exists()).toBe(true);
    expect(page.findAll('.terminal-pane')).toHaveLength(2);
  });

  it.each([
    'tabbed',
    'split-horizontal',
    'split-vertical',
    'grid',
    'master-stack',
    'dwindle',
  ] as const)(
    'retains the classic %s layout without exposing its controls on the board',
    async (layout) => {
      const { page, switchMode, app, createSession } = await setup(layout);
      await page.get('[data-card-open="profile:local:pwsh"]').trigger('click');
      await flushPromises();
      await switchMode('classic');
      expect(page.find('.terminal-sidebar').exists()).toBe(true);
      expect(page.find('.terminal-stage--' + layout).exists()).toBe(true);
      expect(page.findAll('.terminal-toolbar gt-select')).toHaveLength(4);
      const selector = layout === 'tabbed' ? '.terminal-pane-tabs' : '.terminal-pane-resizer';
      expect(page.find(selector).exists()).toBe(true);
      await switchMode('cards');
      expect(page.find(selector).exists()).toBe(false);
      expect(page.findAll('.terminal-pane')).toHaveLength(2);
      expect(app.config.features.terminal.layoutMode).toBe(layout);
      expect(createSession).toHaveBeenCalledTimes(1);
    }
  );

  it('keeps the board available with no sessions and expands an explicit route request', async () => {
    const { page, terminal, router } = await setup('tabbed');
    terminal.sessions = [];
    await nextTick();
    expect(page.find('.terminal-empty').exists()).toBe(false);
    expect(page.findAll('.terminal-card--profile')).toHaveLength(2);
    await router.push({
      path: '/terminal',
      query: { openTerminalRequestId: 'from-home', openLocalProfileId: 'pwsh' },
    });
    await flushPromises();
    expect(page.get('.terminal-card--expanded').attributes('data-terminal-pane-key')).toBe(
      'local:two'
    );
  });

  it('transfers the expanded card and its size to a reconnected SSH session', async () => {
    const { page, ssh, updateConfig } = await setup();
    await page.get('[data-card-open="profile:ssh:build"]').trigger('click');
    await flushPromises();
    const pane = page.get('[data-terminal-pane-key="ssh:server"]');
    const grip = pane.get('[data-edge="s"]').element;
    pointer(grip, 'pointerdown', 120, 100);
    pointer(grip, 'pointerup', 120, 164);
    await nextTick();
    const size = (pane.element as HTMLElement).style.height;
    expect(size).toBe('310px');
    await pane.get('[data-card-open]').trigger('click');
    vi.spyOn(ssh, 'consumeSessionReplacements').mockReturnValueOnce({ server: 'reconnected' });
    ssh.sessions = [{ ...ssh.sessions[0], sessionId: 'reconnected' }];
    await flushPromises();
    expect(page.get('.terminal-card--expanded').attributes('data-terminal-pane-key')).toBe(
      'ssh:reconnected'
    );
    await page.get('.terminal-toolbar__back').trigger('click');
    const restored = page.get('[data-terminal-pane-key="ssh:reconnected"]');
    expect((restored.element as HTMLElement).style.height).toBe(size);
    expect(updateConfig).not.toHaveBeenCalled();
  });

  it('lets pointer and keyboard focus switch terminals without expanding or panning the board', async () => {
    const { page, terminal } = await setup();
    await page.get('[data-card-open="profile:local:pwsh"]').trigger('click');
    await flushPromises();
    const first = page.get('[data-session="one"]');
    const second = page.get('[data-session="two"]');
    const world = page.get('.terminal-pane-workspace');
    const before = world.attributes('style');
    pointer(first.element, 'pointerdown', 50, 90);
    pointer(first.element, 'pointermove', 160, 90);
    pointer(first.element, 'pointermove', 180, 90);
    pointer(first.element, 'pointerup', 180, 90);
    await first.trigger('wheel', { deltaY: 117 });
    expect(world.attributes('style')).toBe(before);
    expect(page.find('.terminal-card--editing').exists()).toBe(false);
    expect(terminal.activeSessionId).toBe('one');
    await first.trigger('click');
    (first.element as HTMLElement).focus();
    (second.element as HTMLElement).focus();
    await nextTick();
    expect(terminal.activeSessionId).toBe('two');
    expect(page.get('.terminal-pane--active .test-screen').element).toBe(second.element);
    expect(page.find('.terminal-card--expanded').exists()).toBe(false);
    expect(page.findAll('.test-screen[inert]')).toHaveLength(0);
    await world.trigger('wheel', { deltaY: 117 });
    expect(world.attributes('style')).not.toBe(before);
  });

  it('keeps input in the chosen card if an SSH connection finishes later', async () => {
    const { page, connect } = await setup();
    const initialConnect = connect.getMockImplementation()!;
    let finish: () => void;
    const waiting = new Promise<void>((resolve) => {
      finish = resolve;
    });
    connect.mockImplementationOnce(async () => {
      await waiting;
      return initialConnect();
    });
    await page.get('[data-card-open="profile:ssh:build"]').trigger('click');
    const local = page.get('[data-session="one"]').element as HTMLElement;
    local.focus();
    finish();
    await flushPromises();
    expect(page.find('[data-session="server"]').exists()).toBe(true);
    expect(document.activeElement).toBe(local);
    expect(page.get('.terminal-pane--active .test-screen').element).toBe(local);
  });

  it('leaves connecting cards inert, prevents a duplicate attempt and clears them on failure', async () => {
    const { page, connect } = await setup();
    let reject: (error: Error) => void;
    connect.mockImplementationOnce(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        })
    );
    const open = page.get('[data-card-open="profile:ssh:build"]');
    await open.trigger('click');
    expect(page.find('[data-terminal-pane-key="ssh-pending:build"]').exists()).toBe(true);
    expect(open.attributes('aria-disabled')).toBe('true');
    await open.trigger('click');
    expect(connect).toHaveBeenCalledTimes(1);
    const warning = vi.spyOn(console, 'warn').mockImplementation((): void => undefined);
    reject(new Error('unavailable'));
    await flushPromises();
    expect(warning).toHaveBeenCalledWith('[TerminalPage] SSH connect failed:', 'unavailable');
    expect(page.find('.terminal-pane--pending').exists()).toBe(false);
    expect(open.attributes('aria-disabled')).toBe('false');
    expect(page.find('.terminal-canvas--board').exists()).toBe(true);
  });

  it('previews drag and resize, cancels cleanly, and writes only launcher placements on drop', async () => {
    const { page, updateConfig, createSession } = await setup();
    const profile = page.get('.terminal-card--profile');
    const grip = profile.get('[data-edge="w"]').element;
    const original = profile.attributes('style');
    const initial = page.get('.terminal-pane').attributes('style');
    pointer(grip, 'pointerdown', 240, 105);
    pointer(grip, 'pointermove', 166, 105);
    await nextTick();
    expect(profile.attributes('style')).not.toBe(original);
    expect(page.get('.terminal-pane').attributes('style')).not.toBe(initial);
    expect(updateConfig).not.toHaveBeenCalled();
    pointer(grip, 'pointercancel', 166, 105);
    await nextTick();
    expect(profile.attributes('style')).toBe(original);
    expect(page.get('.terminal-pane').attributes('style')).toBe(initial);
    const corner = page.get('.terminal-pane [data-edge="se"]').element;
    pointer(corner, 'pointerdown', 100, 100);
    pointer(corner, 'pointerup', 132, 132);
    await nextTick();
    expect(updateConfig).not.toHaveBeenCalled();
    const button = profile.get('button').element;
    pointer(button, 'pointerdown', 100, 68);
    pointer(button, 'pointermove', 145, 80);
    pointer(button, 'pointerup', 145, 80);
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    await flushPromises();
    expect(createSession).not.toHaveBeenCalled();
    expect(updateConfig).toHaveBeenCalledTimes(1);
    const saved = updateConfig.mock.calls[0][0].features?.terminal?.profileCardPlacements;
    expect(Object.keys(saved ?? {})).toEqual(['profile:local:pwsh']);
    await page.get('[aria-label="恢复默认卡片布局"]').trigger('click');
    await flushPromises();
    expect(profile.attributes('style')).toBe(original);
    expect(page.get('.terminal-pane').attributes('style')).toBe(initial);
  });

  it('keeps profile menus, keyboard resizing and the original selection after a failed mode write', async () => {
    const { page, updateConfig, switchMode } = await setup();
    const launcher = page.get('[data-card-open="profile:ssh:build"]');
    await launcher.trigger('contextmenu', { clientX: 250, clientY: 80 });
    const menu = useContextMenu();
    expect(menu.items.value.map((item) => item.label)).toContain('编辑配置');
    menu.close();
    await launcher.trigger('keydown', { key: 'ArrowRight', altKey: true, shiftKey: true });
    await flushPromises();
    expect(
      updateConfig.mock.calls[0][0].features?.terminal?.profileCardPlacements?.['profile:ssh:build']
        ?.size
    ).toBeDefined();
    updateConfig.mockRejectedValueOnce(new Error('write failed'));
    await switchMode('classic');
    expect(page.find('.terminal-canvas--board').exists()).toBe(true);
    expect(page.get('.terminal-view-switch').element).toHaveProperty('value', 'cards');
  });
});
