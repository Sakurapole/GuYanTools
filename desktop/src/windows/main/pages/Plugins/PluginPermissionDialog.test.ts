// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import UiDialog from '../../components/ui/UiDialog.vue';
import UiCheckbox from '../../components/ui/UiCheckbox.vue';
import PluginPermissionDialog from './PluginPermissionDialog.vue';
import type { PluginPermission } from '@/contracts/plugin_host';

enableAutoUnmount(afterEach);
afterEach(() => vi.unstubAllGlobals());

it('disposes old portal slots and keeps declined and newly requested permissions unchecked on reinstall', async () => {
  const permissions: PluginPermission[] = ['settings.self', 'network.fetch', 'native.execute'];
  vi.stubGlobal('pluginHostApi', {
    getPermissionCopy: vi.fn().mockResolvedValue([
      {
        permission: 'settings.self',
        tier: 'default',
        title: '管理插件自身偏好',
        description: '插件设置',
      },
    ]),
  });
  const wrapper = mount(PluginPermissionDialog, {
    props: { visible: true, mode: 'install', plugin: { name: 'Test', permissions } },
  });
  await flushPromises();
  expect(wrapper.text()).toContain('管理插件自身偏好');
  const first = wrapper.findComponent(UiDialog).vm;
  await wrapper.setProps({ visible: false, plugin: null });
  expect(wrapper.findComponent(UiDialog).exists()).toBe(false);
  await wrapper.setProps({
    visible: true,
    plugin: { name: 'Test', permissions, approvedPermissions: ['settings.self'] },
  });
  expect(wrapper.findComponent(UiDialog).vm).not.toBe(first);
  const checks = () => wrapper.findAllComponents(UiCheckbox).map((c) => c.props('modelValue'));
  expect(checks()).toEqual([true, false, false]);
  await wrapper.setProps({ plugin: { name: 'Test', permissions, approvedPermissions: [] } });
  expect(checks()).toEqual([false, false, false]);
});
