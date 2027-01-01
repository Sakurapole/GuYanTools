import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import type { PluginContributionsSummary, PluginPageDescriptor } from '@/contracts/plugin_host';
import PluginAppMenu from './PluginAppMenu.vue';

enableAutoUnmount(afterEach);
afterEach(() => {
  vi.unstubAllGlobals();
});

it('offers both destinations under a single page and only opens the selected submenu item', async () => {
  const page: PluginPageDescriptor = {
    pluginId: 'reader',
    pageId: 'main',
    title: '信息源聚合',
    routePath: '/custom/reader',
    openMode: 'both',
    trustLevel: 'sandboxed',
  };
  const contributions: Pick<PluginContributionsSummary, 'pages' | 'windows' | 'menus'> = {
    pages: [page],
    windows: [
      {
        pluginId: page.pluginId,
        pluginName: page.title,
        contribution: { id: 'main', pageId: page.pageId, title: page.title },
      },
    ],
    menus: [],
  };
  const openPluginWindow = vi.fn();
  vi.stubGlobal('pluginHostApi', {
    listContributions: async () => contributions,
    openPluginWindow,
  });
  const wrapper = mount(PluginAppMenu, { attachTo: document.body });
  async function expand() {
    await wrapper.get('.plugin-app-menu__trigger').trigger('click');
    await flushPromises();
    const parents = document.querySelectorAll<HTMLElement>(
      '.plugin-app-menu__entries > gt-menu-item'
    );
    expect(parents).toHaveLength(1);
    expect(parents[0].querySelector('.plugin-app-menu__title')?.textContent).toBe(page.title);
    expect(document.querySelectorAll('[data-gt-overlay="menu"]')).toHaveLength(1);
    parents[0].dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, composed: true })
    );
    await flushPromises();
    const panels = document.querySelectorAll('[data-gt-overlay="menu"] [role="menu"]');
    expect(panels).toHaveLength(2);
    expect(panels[1].getAttribute('aria-label')).toBe(page.title);
    return [...panels[1].querySelectorAll<HTMLElement>('gt-menu-item')];
  }
  const items = await expand();
  expect(wrapper.emitted('openPage')).toBeUndefined();
  expect(openPluginWindow).not.toHaveBeenCalled();
  expect(items.map((item) => item.textContent?.trim())).toEqual([
    '在主应用中打开',
    '在独立窗口中打开',
  ]);
  expect(
    items.map((item) => item.querySelector('[slot="icon"] svg')?.getAttribute('aria-label'))
  ).toEqual(['主应用页面', '独立窗口']);
  items[0].click();
  await flushPromises();
  expect(wrapper.emitted('openPage')).toEqual([[page]]);
  expect(document.querySelector('[data-gt-overlay="menu"]')).toBeNull();
  const reopened = await expand();
  reopened[1].click();
  await flushPromises();
  expect(openPluginWindow).toHaveBeenCalledExactlyOnceWith('reader', 'main');
  expect(wrapper.emitted('openPage')).toHaveLength(1);
  expect(document.querySelector('[data-gt-overlay="menu"]')).toBeNull();
});
