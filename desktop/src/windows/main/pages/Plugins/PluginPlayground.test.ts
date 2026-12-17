// @vitest-environment jsdom
import { expect, it, afterEach, vi } from 'vitest';
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils';
import PluginPlayground from './PluginPlayground.vue';
import { readCard } from './PluginPlayground';
import UiSwitch from '../../components/ui/UiSwitch.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiTextarea from '../../components/ui/UiTextarea.vue';

enableAutoUnmount(afterEach);
afterEach(() => vi.unstubAllGlobals());
function setup() {
  const host = vi.fn();
  vi.stubGlobal('pluginHostApi', { executePluginCommand: host });
  const wrapper = mount(PluginPlayground, {
    global: {
      stubs: {
        UiScrollbar: { template: '<div><slot/></div>' },
        UiButton: { template: '<button><slot/></button>' },
      },
    },
  });
  const click = (label: string) =>
    wrapper
      .findAll('button')
      .find((b) => b.text() === label)!
      .trigger('click');
  return { wrapper, click, host };
}
it('renders bounded JSON values, rejecting invalid input and rendering markup as text', async () => {
  expect(readCard('null')).toBeUndefined();
  expect(readCard(JSON.stringify({ progress: 101 }))).toBeUndefined();
  expect(readCard(JSON.stringify({ rows: [{ label: 'a', value: [] }] }))).toBeUndefined();
  const { wrapper, click } = setup();
  const editor = wrapper.getComponent(UiTextarea);
  editor.vm.$emit('update:modelValue', JSON.stringify({ value: '<b>sample</b>' }));
  await flushPromises();
  expect(wrapper.get('article').text()).toContain('<b>sample</b>');
  expect(wrapper.find('article b').exists()).toBe(false);
  editor.vm.$emit('update:modelValue', '[');
  await flushPromises();
  expect(wrapper.get('[role=alert]').text()).toContain('JSON');
  await click('恢复示例');
  expect(wrapper.get('article').text()).toContain('12 / 20');
});
it('changes size and theme, denies and allows events, without real host calls', async () => {
  const { wrapper, click, host } = setup();
  await click('6 × 4');
  expect(wrapper.get('article').attributes('style')).toContain('472px');
  const [theme, grant] = wrapper.findAllComponents(UiSwitch);
  theme.vm.$emit('update:modelValue', true);
  await flushPromises();
  expect(wrapper.find('.stage.dark').exists()).toBe(true);
  wrapper.findAllComponents(UiSelect)[2].vm.$emit('update:modelValue', 'plugin.stateChanged');
  await flushPromises();
  grant.vm.$emit('update:modelValue', false);
  await flushPromises();
  await click('发送事件');
  expect(wrapper.get('[role=status]').text()).toContain('权限拒绝');
  grant.vm.$emit('update:modelValue', true);
  await flushPromises();
  await click('发送事件');
  expect(wrapper.get('[role=status]').text()).toContain('已投递');
  await click('测试存储');
  await flushPromises();
  expect(wrapper.get('ol').text()).toContain('storage.set');
  await click('清空');
  expect(wrapper.findAll('li')).toHaveLength(0);
  expect(host).not.toHaveBeenCalled();
});
