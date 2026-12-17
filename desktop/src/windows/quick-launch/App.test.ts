// @vitest-environment jsdom
import { mount, flushPromises } from '@vue/test-utils';
import { afterEach, describe, it, expect, vi } from 'vitest';
import type { QuickLaunchResult, QuickLaunchSearchInput } from '@/contracts/quick_launch';
import App from './App.vue';
vi.mock('@/windows/main/components/ui/UiScrollbar.vue', () => ({
  default: { template: '<div><slot/></div>', methods: { refresh() {}, scrollTo() {} } },
}));
const offer: QuickLaunchResult = {
  id: 'input',
  providerId: 'plugin',
  title: 'Translate',
  score: 1,
  primaryLabel: '发送所选输入',
  confirmation: 'Send to Demo?',
  action: { type: 'plugin-selection', token: 'offer' },
};
const row: QuickLaunchResult = {
  id: 'translated',
  providerId: 'plugin',
  title: 'Result',
  score: 1,
  detail: 'Preview text',
  glyph: '文',
  primaryLabel: 'Copy',
  action: { type: 'plugin-selection', token: 'copy' },
  extraActions: [{ label: 'Use result', action: { type: 'plugin-selection', token: 'use' } }],
};
async function setup(result = offer) {
  const search = vi.fn(async (input: QuickLaunchSearchInput) => ({
    sessionId: input.sessionId,
    results: input.liveToken ? [row] : [result],
    errors: [],
  }));
  const execute = vi.fn().mockResolvedValue({ output: 'Command output' });
  let hide: () => void;
  let reveal: () => Promise<void>;
  const close = vi.fn();
  vi.stubGlobal('quickLaunchApi', {
    search,
    execute,
    close,
    notifyReady: vi.fn(),
    getGameModeStatus: vi.fn(),
    onReveal: (fn: () => Promise<void>) => {
      reveal = fn;
    },
    onHidden: (fn: () => void) => {
      hide = fn;
    },
    onSearchProgress: vi.fn(),
    onSearchResults: vi.fn(),
  });
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => fn());
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const wrapper = mount(App, { attachTo: document.body });
  await flushPromises();
  const input = wrapper.get('.quick-launch-search__input');
  const key = async (key: string, modifiers = {}) => {
    await input.trigger('keydown', { key, ...modifiers });
    await flushPromises();
  };
  return {
    wrapper,
    search,
    execute,
    key,
    input,
    close,
    reveal: () => reveal(),
    hide: () => hide(),
  };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
});
describe('launcher plugin interactions', () => {
  it('requires opt-in, previews live results, filters actions privately and displays their output', async () => {
    const { wrapper, search, execute, key, input, hide } = await setup();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await input.setValue('tr secret');
    await vi.advanceTimersByTimeAsync(200);
    await key('Enter');
    expect(wrapper.text()).toContain('Send to Demo?');
    expect(execute).not.toHaveBeenCalled();
    execute.mockResolvedValueOnce({ live: { token: 'live', label: 'Demo' } });
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(search).toHaveBeenLastCalledWith(
      expect.objectContaining({ liveToken: 'live', query: 'tr secret' })
    );
    expect(wrapper.text()).toContain('Preview text');
    await input.setValue('tr next');
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ cancel: true }));
    await vi.advanceTimersByTimeAsync(200);
    await key('Enter', { shiftKey: true });
    const calls = search.mock.calls.length;
    await input.setValue('Use');
    await vi.advanceTimersByTimeAsync(200);
    expect(search).toHaveBeenCalledTimes(calls);
    await key('Enter');
    expect(execute.mock.calls.at(-1)?.[0].action.token).toBe('use');
    expect(wrapper.text()).toContain('Command output');
    expect(localStorage.length).toBe(0);
    await key('Escape');
    await key('Escape');
    expect(wrapper.text()).not.toContain('实时 · Demo');
    hide();
    await flushPromises();
    expect(wrapper.text()).not.toContain('Preview text');
    wrapper.unmount();
  });
  it('stops live delivery before opening saved queries', async () => {
    localStorage.setItem('guyantools.quickLaunch.queryHistory', JSON.stringify(['saved text']));
    const { wrapper, key, execute, search } = await setup();
    await key('Enter');
    execute.mockResolvedValueOnce({ live: { token: 'live', label: 'Demo' } });
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    await key('h', { ctrlKey: true });
    expect(wrapper.text()).toContain('saved text');
    expect(search.mock.calls.at(-1)?.[0].liveToken).toBeUndefined();
    wrapper.unmount();
  });
  it('checks argument ranges, sends typed values, and lets Escape dismiss the form', async () => {
    const { wrapper, execute, key } = await setup({
      ...offer,
      confirmation: undefined,
      action: { type: 'execute-plugin-command', pluginId: 'demo', commandId: 'demo.run' },
      arguments: [{ name: 'count', type: 'integer', required: true, min: 1, max: 5 }],
    });
    await key('Enter');
    await wrapper.get('form input').trigger('keydown', { key: 'Escape' });
    expect(wrapper.find('form').exists()).toBe(false);
    await key('Enter');
    await wrapper.get('form input').setValue('7');
    await wrapper.get('form').trigger('submit');
    expect(execute).not.toHaveBeenCalled();
    await wrapper.get('form input').setValue('4');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(execute.mock.calls[0][1].arguments).toEqual({ count: 4 });
    expect(wrapper.text()).toContain('Command output');
    wrapper.unmount();
  });
});

it('mounts launcher extensions only while revealed and closes only after success', async () => {
  const item = {
    pluginId: 'demo',
    pluginName: 'Demo',
    location: 'quick-launch',
    id: 'go',
    title: 'Run',
    order: 0,
  };
  const listExtensions = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([item]);
  const executeExtension = vi
    .fn()
    .mockRejectedValueOnce(Error('denied'))
    .mockResolvedValue(undefined);
  const off = vi.fn();
  let refresh!: () => void;
  vi.stubGlobal('pluginHostApi', {
    listExtensions,
    executeExtension,
    onContributionsChanged: (fn: () => void) => {
      refresh = fn;
      return off;
    },
  });
  const { wrapper, input, close, reveal, hide } = await setup();
  expect(listExtensions).not.toHaveBeenCalled();
  const original = wrapper.get('.quick-launch-search').element.childElementCount;
  await reveal();
  await flushPromises();
  expect(wrapper.get('.quick-launch-search').element.childElementCount).toBe(original);
  expect(wrapper.find('.plugin-extensions').exists()).toBe(false);
  refresh();
  await flushPromises();
  expect(listExtensions).toHaveBeenLastCalledWith('quick-launch', {});
  const button = wrapper.get('.quick-launch-search .plugin-extensions__action');
  await input.setValue('private query');
  await button.trigger('click');
  await flushPromises();
  expect(close).not.toHaveBeenCalled();
  await button.trigger('click');
  await flushPromises();
  expect(executeExtension).toHaveBeenLastCalledWith('demo', 'go', 'quick-launch', {});
  expect(close).toHaveBeenCalledOnce();
  hide();
  await flushPromises();
  expect(off).toHaveBeenCalledOnce();
  expect(wrapper.find('.plugin-extensions').exists()).toBe(false);
  await reveal();
  await flushPromises();
  await wrapper.get('.plugin-extensions__action').trigger('keydown', { key: 'Escape' });
  expect(close).toHaveBeenCalledTimes(2);
  wrapper.unmount();
  expect(off).toHaveBeenCalledTimes(2);
});
