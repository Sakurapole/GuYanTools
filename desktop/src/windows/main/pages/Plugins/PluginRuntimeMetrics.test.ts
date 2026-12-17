// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import type {
  PluginRuntimeMetrics,
  PluginRuntimeMetricsApi,
} from '@/contracts/plugin_runtime_metrics';
import { useConfirmDialog } from '../../composables/useConfirmDialog';
import PluginRuntimeMetricsPanel from './PluginRuntimeMetrics.vue';

enableAutoUnmount(afterEach);
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const row: PluginRuntimeMetrics = {
  pluginId: 'a',
  status: 'running',
  runtimeCount: 3,
  remoteSessionCount: 0,
  remoteSessions: [],
  processCount: 2,
  sharedProcessCount: 0,
  partial: false,
  cpuPercent: 0,
  workingSetKiB: 1536,
  lastActivatedAt: Date.UTC(2026, 11, 12),
  sampledAt: Date.now(),
  canToggleSuspension: true,
};
function setup(
  visible = true,
  actions: Partial<PluginRuntimeMetricsApi> & {
    disablePlugin?: (id: string) => Promise<unknown>;
  } = {}
) {
  const listPluginRuntimeMetrics = vi
    .fn<PluginRuntimeMetricsApi['listPluginRuntimeMetrics']>()
    .mockResolvedValue([row]);
  const setPluginSuspended = vi
    .fn<PluginRuntimeMetricsApi['setPluginSuspended']>()
    .mockResolvedValue(undefined);
  vi.stubGlobal('pluginHostApi', { listPluginRuntimeMetrics, setPluginSuspended, ...actions });
  const wrapper = mount(PluginRuntimeMetricsPanel, {
    props: { pluginId: 'a', visible },
    global: {
      stubs: {
        UiButton: {
          props: ['disabled'],
          template: "<button :disabled='disabled'><slot/></button>",
        },
      },
    },
  });
  return { wrapper, listPluginRuntimeMetrics, setPluginSuspended };
}
it('shows only the selected plugin, retaining zero readings and formatting KiB', async () => {
  const { wrapper } = setup();
  await flushPromises();
  expect(wrapper.text()).toContain('运行中');
  expect(wrapper.text()).toContain('0.0%');
  expect(wrapper.text()).toContain('1.5 MiB');
  expect(wrapper.text()).toContain('3 / 2');
  expect(wrapper.text()).toContain('2026');
  expect(wrapper.find('details').exists()).toBe(false);
});
it('exposes remote cards separately with an accessible summary and counters only', async () => {
  const { wrapper, listPluginRuntimeMetrics } = setup(false);
  const card = {
    instanceId: 'card-a',
    visible: true,
    nodeCount: 4,
    snapshots: 1,
    patches: 2,
    bytes: 1025,
    resyncs: 3,
    discarded: 5,
    payload: '/private/home/secret',
  };
  listPluginRuntimeMetrics.mockResolvedValue([
    {
      ...row,
      remoteSessionCount: 3,
      remoteSessions: [
        { ...card, firstFrameMs: 0 },
        { ...card, instanceId: 'card-b', visible: false },
      ],
    },
  ]);
  await wrapper.setProps({ visible: true });
  await flushPromises();
  expect(wrapper.text()).toContain('3 / 2');
  expect(wrapper.get('details > summary').text()).toBe('Remote UI 会话 · 3');
  const cards = wrapper.get('ul[aria-label]').findAll('li');
  expect(cards).toHaveLength(2);
  expect(cards[0].findAll('strong, span').map((el) => el.text())).toEqual([
    '实例 card-a',
    '可见',
    '首帧 0 ms',
    '节点 4',
    '累计 1025 B',
    '快照 1',
    '补丁 2',
    '重同步 3',
    '丢弃 5',
  ]);
  expect(cards[1].text()).toContain('隐藏');
  expect(cards[1].text()).toContain('首帧 待确认');
  expect(wrapper.text()).toContain('仅显示前 2 个实例');
  expect(wrapper.html()).not.toContain('secret');
});
it('distinguishes absent and shared metrics and renders runtime failures as plain text', async () => {
  const { wrapper, listPluginRuntimeMetrics } = setup(false);
  listPluginRuntimeMetrics.mockResolvedValue([
    row,
    {
      ...row,
      pluginId: 'b',
      status: 'error',
      cpuPercent: undefined,
      workingSetKiB: undefined,
      partial: true,
      sharedProcessCount: 1,
      lastError: '<b>失败</b>',
    },
  ]);
  await wrapper.setProps({ pluginId: 'b', visible: true });
  await flushPromises();
  expect(wrapper.findAll('dd').map((node) => node.text())).toEqual(['—', '—', '3 / 2']);
  expect(wrapper.text()).toContain('共享进程');
  expect(wrapper.text()).toContain('部分进程');
  expect(wrapper.text()).toContain('<b>失败</b>');
  expect(wrapper.find('b').exists()).toBe(false);
  expect(wrapper.findAll('button')).toHaveLength(1);
});
it('sends one action at a time and refreshes authoritative state after suspend and resume', async () => {
  const { wrapper, listPluginRuntimeMetrics, setPluginSuspended } = setup();
  await flushPromises();
  const button = () => wrapper.findAll('button')[1];
  listPluginRuntimeMetrics.mockResolvedValueOnce([{ ...row, status: 'suspended' }]);
  void button().trigger('click');
  await button().trigger('click');
  await flushPromises();
  expect(setPluginSuspended).toHaveBeenCalledExactlyOnceWith('a', true);
  expect(button().text()).toBe('恢复');
  await button().trigger('click');
  await flushPromises();
  expect(setPluginSuspended).toHaveBeenLastCalledWith('a', false);
  expect(button().text()).toBe('休眠');
});
it('retains the server status and reports refused actions without leaking IPC details', async () => {
  const { wrapper, setPluginSuspended } = setup();
  await flushPromises();
  setPluginSuspended.mockRejectedValueOnce(Error('private'));
  await wrapper.findAll('button')[1].trigger('click');
  await flushPromises();
  expect(wrapper.get('[role=alert]').text()).toContain('休眠失败');
  expect(wrapper.text()).not.toContain('private');
  expect(wrapper.text()).toContain('运行中');
});
it('drops stale samples after owner changes and stops sampling while closed or unmounted', async () => {
  vi.useFakeTimers();
  const { wrapper, listPluginRuntimeMetrics } = setup(false);
  expect(listPluginRuntimeMetrics).not.toHaveBeenCalled();
  let resolve!: (rows: PluginRuntimeMetrics[]) => void;
  listPluginRuntimeMetrics
    .mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      })
    )
    .mockResolvedValue([{ ...row, pluginId: 'b', canToggleSuspension: false, cpuPercent: 6 }]);
  await wrapper.setProps({ visible: true });
  await vi.advanceTimersByTimeAsync(6000);
  expect(listPluginRuntimeMetrics).toHaveBeenCalledTimes(1);
  await wrapper.setProps({ pluginId: 'b' });
  resolve([row]);
  await flushPromises();
  expect(wrapper.text()).toContain('6.0%');
  expect(wrapper.findAll('button')[1].attributes('disabled')).toBeDefined();
  await vi.advanceTimersByTimeAsync(3000);
  expect(listPluginRuntimeMetrics).toHaveBeenCalledTimes(3);
  await wrapper.setProps({ visible: false });
  await vi.advanceTimersByTimeAsync(6000);
  expect(listPluginRuntimeMetrics).toHaveBeenCalledTimes(3);
  await wrapper.setProps({ visible: true });
  await flushPromises();
  wrapper.unmount();
  await vi.advanceTimersByTimeAsync(6000);
  expect(listPluginRuntimeMetrics).toHaveBeenCalledTimes(4);
});
it('allows retry after failed sampling without showing a previous reading', async () => {
  const { wrapper, listPluginRuntimeMetrics } = setup();
  await flushPromises();
  listPluginRuntimeMetrics.mockRejectedValueOnce(Error('error'));
  await wrapper.get('button').trigger('click');
  await flushPromises();
  expect(wrapper.text()).toContain('无法读取');
  expect(wrapper.find('dl').exists()).toBe(false);
  await wrapper.get('button').trigger('click');
  await flushPromises();
  expect(wrapper.text()).toContain('运行中');
});

it('reads one physical snapshot even when the selected plugin is not the first row', async () => {
  const { wrapper, listPluginRuntimeMetrics } = setup(false);
  listPluginRuntimeMetrics.mockResolvedValue([
    {
      ...row,
      pluginId: 'other-plugin',
      lastError: 'not-for-this-panel',
      infrastructure: {
        processes: [
          {
            pid: 42,
            pooled: true,
            playback: true,
            pluginCount: 2,
            cpuPercent: 0,
            workingSetKiB: 2048,
            privateKiB: 512,
          },
        ],
        totals: { cpuPercent: 0, workingSetKiB: 2048, privateKiB: 512, partial: true },
        pool: {
          active: 2,
          waiting: 1,
          rejected: 2,
          expired: 1,
          migrations: 3,
          migrationFailures: 1,
          workerFailures: 1,
          slotFailures: 2,
          slots: [
            {
              id: 'pool-1',
              pid: 42,
              phase: 'ready',
              pluginCount: 2,
              active: 2,
              reserved: 0,
              queueMs: 0,
              updatesPerSecond: 5,
            },
            { id: 'pool-2', phase: 'starting', active: 0, pluginCount: 0, reserved: 1 },
          ],
          recovery: {
            pending: 1,
            running: 0,
            retries: 3,
            recovered: 2,
            denied: 1,
            failed: 0,
            quarantined: 0,
            hostFailures: [
              { reason: 'slot-exit', failures: 3, nextAt: 600, autoRecoveryStopped: true },
            ],
          },
        },
      },
    },
    {
      ...row,
      cpuPercent: undefined,
      workingSetKiB: undefined,
      sharedProcessCount: 1,
      pool: {
        contexts: [{ slotId: 'pool-1', generation: 7, refs: 2, health: 'healthy' }],
        queue: [],
        blocked: false,
      },
    },
  ]);
  await wrapper.setProps({ visible: true });
  await flushPromises();
  expect(wrapper.text()).not.toContain('not-for-this-panel');
  expect(wrapper.text()).toContain('代次 7');
  const physical = wrapper.get('ul[aria-label="物理进程"]');
  expect(physical.findAll('li')).toHaveLength(1);
  for (const label of ['PID 42', '共享播放服务', 'CPU 0.0%', '工作集 2.0 MiB', '私有内存 512 KiB'])
    expect(physical.text()).toContain(label);
  const slots = wrapper.get('ul[aria-label="执行池槽位"]').findAll('li');
  expect(slots).toHaveLength(2);
  expect(slots[0].text()).toContain('排队延迟 0 ms');
  expect(slots[1].text()).toContain('PID —');
  expect(slots[1].text()).toContain('启动中');
  expect(wrapper.get('details > summary').text()).toContain('1 个 PID');
  expect(wrapper.text()).toContain('已暂停自动恢复');
  expect(wrapper.text()).toContain('部分共享进程数据不可用');
});

it('explains lease deadlines and media blockers, and stops only the selected plugin when supported', async () => {
  const stopPluginPlayback = vi.fn(async () => {});
  const { wrapper, listPluginRuntimeMetrics, setPluginSuspended } = setup(false, {
    stopPluginPlayback,
  });
  listPluginRuntimeMetrics.mockResolvedValue([
    {
      ...row,
      canToggleSuspension: false,
      activePlayback: true,
      activation: {
        activationCount: 0,
        lastWake: 'onPage',
        leases: 2,
        blockers: ['page', 'media'],
        leaseDetails: [
          { reason: 'page', createdAt: 0, deadline: 12000 },
          { reason: 'media', createdAt: 0 },
        ],
      },
    },
  ]);
  await wrapper.setProps({ visible: true });
  await flushPromises();
  for (const label of [
    '打开页面',
    '共 0 次',
    '暂不能休眠',
    '活动页面',
    '媒体播放或缓冲',
    '到期',
    '任务结束时释放',
  ])
    expect(wrapper.text()).toContain(label);
  expect(wrapper.get('details > summary').text()).toContain('活动租约 · 2');
  expect(wrapper.findAll('button')[1].attributes('disabled')).toBeDefined();
  await wrapper
    .findAll('button')
    .find((b) => b.text() === '停止播放')!
    .trigger('click');
  await flushPromises();
  expect(stopPluginPlayback).toHaveBeenCalledExactlyOnceWith('a');
  expect(setPluginSuspended).not.toHaveBeenCalled();
});

it('stops the selected active player immediately without a media blocker, then refreshes', async () => {
  let finish!: () => void;
  const stopPluginPlayback = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      })
  );
  const { wrapper, listPluginRuntimeMetrics, setPluginSuspended } = setup(false, {
    stopPluginPlayback,
  });
  const other = { ...row, pluginId: 'b', activePlayback: true };
  listPluginRuntimeMetrics.mockResolvedValue([other, { ...row, activePlayback: true }]);
  await wrapper.setProps({ visible: true });
  await flushPromises();
  const stop = () => wrapper.findAll('button').find((button) => button.text() === '停止播放');
  const button = stop()!;
  await button.trigger('click');
  expect(stopPluginPlayback).toHaveBeenCalledExactlyOnceWith('a');
  expect(button.attributes('disabled')).toBeDefined();
  await button.trigger('click');
  listPluginRuntimeMetrics.mockResolvedValue([other, { ...row, activePlayback: false }]);
  finish();
  await flushPromises();
  expect(stopPluginPlayback).toHaveBeenCalledOnce();
  expect(listPluginRuntimeMetrics).toHaveBeenCalledTimes(2);
  expect(setPluginSuspended).not.toHaveBeenCalled();
  expect(stop()).toBeUndefined();
  await wrapper.setProps({ pluginId: 'b' });
  await flushPromises();
  stopPluginPlayback.mockResolvedValueOnce(undefined);
  await stop()!.trigger('click');
  await flushPromises();
  expect(stopPluginPlayback).toHaveBeenLastCalledWith('b');
});

it('stops during a slow poll and ignores a late pre-stop result', async () => {
  vi.useFakeTimers();
  const stopPluginPlayback = vi.fn(async () => {});
  const { wrapper, listPluginRuntimeMetrics } = setup(false, { stopPluginPlayback });
  const playing = { ...row, activePlayback: true };
  let finish!: (rows: PluginRuntimeMetrics[]) => void;
  listPluginRuntimeMetrics
    .mockResolvedValueOnce([playing])
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    )
    .mockResolvedValue([{ ...row, activePlayback: false }]);
  await wrapper.setProps({ visible: true });
  await flushPromises();
  await vi.advanceTimersByTimeAsync(3000);
  expect(listPluginRuntimeMetrics).toHaveBeenCalledTimes(2);
  await wrapper
    .findAll('button')
    .find((b) => b.text() === '停止播放')!
    .trigger('click');
  expect(stopPluginPlayback).toHaveBeenCalledExactlyOnceWith('a');
  await flushPromises();
  expect(listPluginRuntimeMetrics).toHaveBeenCalledTimes(3);
  finish([playing]);
  await flushPromises();
  expect(wrapper.text()).not.toContain('停止播放');
});

it('keeps the stop action available after a refused stop without exposing IPC details', async () => {
  const stopPluginPlayback = vi.fn().mockRejectedValue(new Error('private stream'));
  const { wrapper, listPluginRuntimeMetrics } = setup(false, { stopPluginPlayback });
  listPluginRuntimeMetrics.mockResolvedValue([{ ...row, activePlayback: true }]);
  await wrapper.setProps({ visible: true });
  await flushPromises();
  const stop = () => wrapper.findAll('button').find((b) => b.text() === '停止播放')!;
  await stop().trigger('click');
  await flushPromises();
  expect(wrapper.get('[role=alert]').text()).toContain('停止播放失败');
  expect(wrapper.text()).not.toContain('private stream');
  expect(stop().attributes('disabled')).toBeUndefined();
  expect(stopPluginPlayback).toHaveBeenCalledOnce();
});

it('never infers playback from media blockers or another plugin', async () => {
  const stopPluginPlayback = vi.fn(async () => {});
  const { wrapper, listPluginRuntimeMetrics } = setup(false, { stopPluginPlayback });
  listPluginRuntimeMetrics.mockResolvedValue([
    { ...row, pluginId: 'b', activePlayback: true },
    { ...row, activePlayback: false, activation: { blockers: ['media'], leaseDetails: [] } },
  ]);
  await wrapper.setProps({ visible: true });
  await flushPromises();
  expect(wrapper.text()).not.toContain('停止播放');
  expect(stopPluginPlayback).not.toHaveBeenCalled();
});

it('hides the action on hosts without stop support even when playback is active', async () => {
  const { wrapper, listPluginRuntimeMetrics } = setup(false);
  listPluginRuntimeMetrics.mockResolvedValue([{ ...row, activePlayback: true }]);
  await wrapper.setProps({ visible: true });
  await flushPromises();
  expect(wrapper.text()).not.toContain('停止播放');
});

it('shows recovery policy and never silently wakes a quarantined context', async () => {
  const retryPluginRuntime = vi.fn(async () => {});
  const { wrapper, listPluginRuntimeMetrics, setPluginSuspended } = setup(false, {
    retryPluginRuntime,
  });
  listPluginRuntimeMetrics.mockResolvedValue([
    {
      ...row,
      status: 'restricted',
      canToggleSuspension: false,
      pool: {
        contexts: [],
        queue: [],
        blocked: false,
        recovery: { reason: 'timeout', failures: 4, quarantined: true },
      },
    },
  ]);
  await wrapper.setProps({ visible: true });
  await flushPromises();
  for (const label of ['受限', '响应超时', '已隔离', '不会重放'])
    expect(wrapper.text()).toContain(label);
  expect(retryPluginRuntime).not.toHaveBeenCalled();
  await wrapper
    .findAll('button')
    .find((b) => b.text() === '手动重试')!
    .trigger('click');
  await flushPromises();
  expect(retryPluginRuntime).toHaveBeenCalledExactlyOnceWith('a');
  expect(setPluginSuspended).not.toHaveBeenCalled();
});

it('shows foreground queue, scheduled recovery and idle deadline without asserting automatic success', async () => {
  const { wrapper, listPluginRuntimeMetrics } = setup(false);
  listPluginRuntimeMetrics.mockResolvedValueOnce([
    {
      ...row,
      status: 'queued',
      canToggleSuspension: false,
      pool: {
        contexts: [],
        blocked: false,
        queue: [{ priority: 'foreground', reason: 'capacity', waitMs: 0 }],
        recovery: { reason: 'overload', failures: 1, nextAt: 0, quarantined: false },
      },
    },
  ]);
  await wrapper.setProps({ visible: true });
  await flushPromises();
  expect(wrapper.text()).toContain('等待可用槽位');
  expect(wrapper.text()).toContain('计划重试');
  expect(wrapper.findAll('button')).toHaveLength(1);
  listPluginRuntimeMetrics.mockResolvedValueOnce([
    { ...row, activation: { idle: true, idleDeadline: 1200, blockers: [], leaseDetails: [] } },
  ]);
  await wrapper.get('button').trigger('click');
  await flushPromises();
  expect(wrapper.text()).toContain('空闲');
  expect(wrapper.text()).toContain('下次空闲检查');
  expect(wrapper.text()).not.toContain('计划重试');
});

it('never disables another plugin when selection changes during a confirmation', async () => {
  const disablePlugin = vi.fn(async () => {});
  const { wrapper, listPluginRuntimeMetrics } = setup(true, { disablePlugin });
  await flushPromises();
  const dialog = useConfirmDialog();
  await wrapper
    .findAll('button')
    .find((b) => b.text() === '停用')!
    .trigger('click');
  expect(dialog.visible.value).toBe(true);
  listPluginRuntimeMetrics.mockResolvedValue([{ ...row, pluginId: 'b' }]);
  await wrapper.setProps({ pluginId: 'b' });
  dialog.confirm();
  await flushPromises();
  expect(disablePlugin).not.toHaveBeenCalled();
  await wrapper
    .findAll('button')
    .find((b) => b.text() === '停用')!
    .trigger('click');
  dialog.confirm();
  await flushPromises();
  expect(disablePlugin).toHaveBeenCalledExactlyOnceWith('b');
});

it('does not duplicate a wake across a visibility change and stops polling while hidden', async () => {
  vi.useFakeTimers();
  const { wrapper, listPluginRuntimeMetrics, setPluginSuspended } = setup(false);
  listPluginRuntimeMetrics.mockResolvedValue([{ ...row, status: 'registered' }]);
  let finish!: () => void;
  setPluginSuspended.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    })
  );
  await wrapper.setProps({ visible: true });
  await flushPromises();
  await wrapper
    .findAll('button')
    .find((b) => b.text() === '唤醒')!
    .trigger('click');
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(6000);
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event('visibilitychange'));
  await flushPromises();
  expect(listPluginRuntimeMetrics).toHaveBeenCalledOnce();
  finish();
  await flushPromises();
  expect(setPluginSuspended).toHaveBeenCalledExactlyOnceWith('a', false);
  expect(listPluginRuntimeMetrics).toHaveBeenCalledTimes(2);
});

it('does not restart sampling when an in-flight action resolves after unmount', async () => {
  vi.useFakeTimers();
  const { wrapper, listPluginRuntimeMetrics, setPluginSuspended } = setup();
  await flushPromises();
  let finish!: () => void;
  setPluginSuspended.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    })
  );
  await wrapper.findAll('button')[1].trigger('click');
  wrapper.unmount();
  finish();
  await flushPromises();
  await vi.advanceTimersByTimeAsync(10000);
  expect(listPluginRuntimeMetrics).toHaveBeenCalledOnce();
});
