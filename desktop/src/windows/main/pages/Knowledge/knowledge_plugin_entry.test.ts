// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import { syncRouteToPageTabs } from '../../route_tab_sync';
import PluginRuntimePage from '../Plugins/PluginRuntimePage.vue';
import { getPluginPageDescriptors } from '../Plugins/plugin_page_links';
import KnowledgePluginEditorDialog from './components/KnowledgePluginEditorDialog.vue';
import { isKnowledgeDraftPlugin, listKnowledgeDraftPages } from './knowledge_plugin_entry';

const names = ['knowledge-text', 'knowledge-drawio', 'knowledge-excalidraw'];
let wrapper: VueWrapper | undefined;

function setup() {
  const records = names.map((name): InstalledPluginRecord => {
    const manifest = JSON.parse(
      readFileSync('../examples/' + name + '/guyantools.plugin.json', 'utf8')
    );
    return {
      manifest,
      approvedPermissions: manifest.permissions,
      enabled: true,
      status: 'enabled',
      installSource: { type: 'builtin', value: name },
    } as InstalledPluginRecord;
  });
  const pages = records.flatMap((record) => getPluginPageDescriptors(record, []));
  const unsubscribe = vi.fn();
  const api = {
    listPlugins: vi.fn(async () => records),
    listPages: vi.fn(async () => pages),
    onContributionsChanged: vi.fn(() => unsubscribe),
    mountRemotePage: vi.fn(),
    mountPage: vi.fn(),
    mountKnowledgeEditor: vi.fn(),
  };
  vi.stubGlobal('pluginHostApi', api);
  const knowledge = { getPage: vi.fn(), updatePage: vi.fn(), getAsset: vi.fn() };
  vi.stubGlobal('knowledgeApi', knowledge);
  return { records, pages, api, unsubscribe, knowledge };
}

async function openDialog() {
  const data = setup();
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/knowledge', component: KnowledgePluginEditorDialog },
      ...data.pages.map((page) => ({
        path: page.routePath,
        meta: { ...page },
        component: PluginRuntimePage,
      })),
    ],
  });
  await router.push('/knowledge?nodeId=original&assetId=source');
  const tabs = { activateTabByUrl: vi.fn(), openTab: vi.fn() };
  router.afterEach((to, _from, failure) => {
    if (!failure) syncRouteToPageTabs(to, tabs);
  });
  wrapper = mount(RouterView, {
    attachTo: document.body,
    global: { plugins: [router], stubs: { RemotePluginPage: true } },
  });
  await flushPromises();
  return { ...data, router, tabs };
}

function button(label: string) {
  const target = Array.from(document.querySelectorAll('button')).find(
    (item) => item.textContent.trim() === label
  );
  expect(target, document.body.textContent).toBeDefined();
  return target;
}

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it.each(names)(
  'routes %s to the remote page and its tab without binding an asset',
  async (name) => {
    const { pages, api, unsubscribe, knowledge, router, tabs } = await openDialog();
    const page = pages.find((item) => item.pluginId === 'guyantools.' + name);
    expect(isKnowledgeDraftPlugin(page.pluginId)).toBe(true);
    expect(document.body.textContent).toContain('草稿仅保存在插件内');
    button('打开 ' + page.title).click();
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe(
      '/plugins/runtime/' + page.pluginId + '/editor'
    );
    expect(tabs.openTab).toHaveBeenCalledWith(page.routePath, page.title, expect.any(String));
    expect(wrapper.findComponent({ name: 'RemotePluginPage' }).exists()).toBe(true);
    expect(unsubscribe).toHaveBeenCalled();
    expect(api.mountPage).not.toHaveBeenCalled();
    expect(api.mountKnowledgeEditor).not.toHaveBeenCalled();
    for (const method of Object.values(knowledge)) expect(method).not.toHaveBeenCalled();
  }
);

it('rejects legacy runtimes, disabled records, missing permission and document links', async () => {
  const { api, records, pages } = setup();
  records[0].manifest.workerRuntime = 'browser';
  records[1].enabled = false;
  records[2].approvedPermissions = ['ui.contribute'];
  expect(await listKnowledgeDraftPages(api)).toEqual([]);
  records[1].enabled = true;
  pages[1].routePath += '?knowledgePageId=old&assetId=source';
  expect(await listKnowledgeDraftPages(api)).toEqual([]);
  expect(isKnowledgeDraftPlugin('third.party')).toBe(false);
});

it('rechecks availability on click and allows retry without opening a legacy view', async () => {
  const { records, pages, api, router, tabs } = await openDialog();
  records[0].manifest.workerRuntime = 'browser';
  button('打开 ' + pages[0].title).click();
  await flushPromises();
  expect(document.querySelector('[role=alert]')?.textContent).toContain('不可用');
  expect(router.currentRoute.value.path).toBe('/knowledge');
  expect(tabs.openTab).not.toHaveBeenCalled();
  expect(api.mountPage).not.toHaveBeenCalled();
  records[0].manifest.workerRuntime = 'pooled';
  button('重试').click();
  await flushPromises();
  expect(button('打开 ' + pages[0].title).disabled).toBe(false);
});

it('does not navigate after cancellation during a delayed check', async () => {
  const { api, pages, router } = await openDialog();
  let finish: () => void;
  api.listPages.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () => resolve(pages);
    })
  );
  button('打开 ' + pages[0].title).click();
  button('取消').click();
  finish();
  await flushPromises();
  expect(router.currentRoute.value.path).toBe('/knowledge');
});
