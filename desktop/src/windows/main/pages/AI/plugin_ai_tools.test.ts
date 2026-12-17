// @vitest-environment jsdom
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Panel from '../Plugins/PluginAIToolsPanel.vue';
import Chat from '../Plugins/PluginAIToolsChat.vue';
import type { PluginAiToolSummary } from '@/contracts/plugin_ai_tools';

vi.mock('../../components/ui/UiButton.vue', () => ({
  default: { template: '<button><slot /></button>' },
}));
const scope = { conversationId: 'chat', providerId: 'local', modelId: 'demo' };
const tool: PluginAiToolSummary = {
  id: 'count',
  title: 'Count',
  pluginId: 'demo',
  pluginName: 'Example',
  description: 'Count items',
  commandId: 'demo.count',
  effect: 'read',
  approved: false,
  selected: false,
  arguments: [],
  output: 'integer',
};
function setup() {
  let item = { ...tool };
  let refresh!: () => void;
  const api = {
    list: vi.fn(async () => [item]),
    setApproval: vi.fn(async (_plugin: string, _tool: string, approved: boolean) => {
      item = { ...item, approved };
    }),
    setChatTools: vi.fn(async (_scope: unknown, tools: unknown[]) => {
      item = { ...item, selected: !!tools.length };
    }),
  };
  const off = vi.fn();
  vi.stubGlobal('pluginHostApi', {
    aiTools: api,
    onContributionsChanged: (fn: () => void) => {
      refresh = fn;
      return off;
    },
  });
  return { api, off, refresh: () => refresh() };
}
enableAutoUnmount(afterEach);
afterEach(() => vi.unstubAllGlobals());
describe('AI plugin tool controls', () => {
  it('requires an explicit grant and supports revocation without activating chat', async () => {
    const { api, off } = setup();
    const panel = mount(Panel, { props: { pluginId: 'demo' } });
    await flushPromises();
    expect(panel.text()).toContain('允许选择');
    expect(api.setApproval).not.toHaveBeenCalled();
    await panel.get('button').trigger('click');
    await flushPromises();
    expect(api.setApproval).toHaveBeenCalledWith('demo', 'count', true);
    expect(panel.text()).toContain('撤回授权');
    await panel.get('button').trigger('click');
    await flushPromises();
    expect(api.setApproval).toHaveBeenLastCalledWith('demo', 'count', false);
    expect(api.setChatTools).not.toHaveBeenCalled();
    panel.unmount();
    expect(off).toHaveBeenCalledOnce();
  });
  it('shows approved tools only, discloses provider scope and allows deselection', async () => {
    const { api, refresh } = setup();
    const panel = mount(Chat, { props: scope });
    await flushPromises();
    expect(panel.find('button').exists()).toBe(false);
    await api.setApproval('demo', 'count', true);
    refresh();
    await flushPromises();
    expect(panel.text()).toContain('local');
    expect(api.setChatTools).not.toHaveBeenCalled();
    await panel.get('button').trigger('click');
    await flushPromises();
    expect(api.setChatTools).toHaveBeenCalledWith(scope, [{ pluginId: 'demo', toolId: 'count' }]);
    await panel.get('button').trigger('click');
    await flushPromises();
    expect(api.setChatTools).toHaveBeenLastCalledWith(scope, []);
    await panel.setProps({ modelId: 'other' });
    await flushPromises();
    expect(api.list).toHaveBeenLastCalledWith(undefined, { ...scope, modelId: 'other' });
  });
});
