// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defineComponent, h, KeepAlive, ref } from 'vue';
import RemotePluginPage from './RemotePluginPage.vue';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import type { RemoteFrame } from '@guyantools/plugin-sdk';
import { useConfirmDialog } from '../../composables/useConfirmDialog';
import { syncRouteToPageTabs } from '../../route_tab_sync';
import { registerPluginRoutes, router as appRouter } from '../../routes/router';
import PluginRuntimePage from './PluginRuntimePage.vue';
import KnowledgeEmbeddedEditor from '../Knowledge/components/KnowledgeEmbeddedEditor.vue';

const { notifyError } = vi.hoisted(() => ({ notifyError: vi.fn() }));
vi.mock('../../composables/useInAppNotification', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../composables/useInAppNotification')>()),
  notifyError,
}));

const pluginId = 'example.demo';
const pageId = 'main';
const routePath = '/plugins/runtime/example.demo/main';
const editor = {
  pluginId,
  pageId,
  editorId: 'text',
  formatId: 'txt',
  knowledgePageId: 'note',
  assetId: 'source',
};
const stubs = { UiButton: { template: '<button><slot /></button>' } };
let wrapper: VueWrapper | undefined;
let resize: () => void;
let intersect: (visible: boolean) => void;
let width: number;
let hidden: boolean;
let overlay: (value: unknown) => void;
let changed: () => void;
const offOverlay = vi.fn();
const offChange = vi.fn();

function setup(runtime = 'pooled') {
  const record = {
    enabled: true,
    status: 'enabled',
    manifest: {
      id: pluginId,
      version: '1',
      workerRuntime: runtime,
      entry: runtime === 'pooled' ? { worker: 'dist/page.js' } : { ui: 'legacy.html' },
      contributes: { pages: [{ id: pageId }], knowledgeEditors: [] as object[] },
    },
  };
  let receive: (frame: RemoteFrame) => void;
  const unsubscribe = vi.fn();
  const api = {
    listPlugins: vi.fn(async () => [record]),
    getHostSummary: vi.fn(async () => ({ safeMode: false, sharedRuntimeOnly: false })),
    onContributionsChanged: vi.fn((listener) => {
      changed = listener;
      return offChange;
    }),
    onRemoteWidgetFrame: vi.fn((listener) => {
      receive = listener;
      return unsubscribe;
    }),
    sendRemoteWidget: vi.fn(async () => {}),
    readRemoteWidgetAsset: vi.fn(),
    mountRemoteWidget: vi.fn(),
    mountRemotePage: vi.fn(async () => {
      receive({
        sessionId: 'page',
        type: 'snapshot',
        revision: 1,
        root: {
          tag: 'main',
          id: 0,
          children: [
            { tag: 'button', id: 1, text: 'Run', events: { click: 1, keydown: 2 } },
            { tag: 'input', id: 2, events: { input: 3 } },
          ],
        },
      });
      return 'page';
    }),
    mountPage: vi.fn(async () => {}),
    unmountPage: vi.fn(async () => {}),
    updateMountedPageBounds: vi.fn(async () => {}),
    mountKnowledgeEditor: vi.fn(async () => ({ mountId: 'legacy' })),
    issueKnowledgeEditorSessionToken: vi.fn(async () => '11111111-1111-4111-8111-111111111111'),
    getKnowledgeEditorSessionState: vi.fn(async () => 'clean'),
    requestKnowledgeEditorClose: vi.fn(async () => ({ allowed: true, state: 'clean' })),
    forceCloseKnowledgeEditor: vi.fn(async () => {}),
    unmountKnowledgeEditor: vi.fn(async () => {}),
    updateKnowledgeEditorView: vi.fn(async () => {}),
  };
  const knowledge = {
    getPage: vi.fn(async () => ({
      page: {
        pageType: 'external_document',
        sourceAssetId: 'source',
        propertiesJson: '{"currentVersion":4}',
      },
    })),
    getAsset: vi.fn(async () => ({ id: 'source', originalName: 'note.txt', sizeBytes: 3 })),
    updatePage: vi.fn(async () => {}),
  };
  vi.stubGlobal('pluginHostApi', api);
  vi.stubGlobal('knowledgeApi', knowledge);
  vi.stubGlobal('hostOverlayApi', {
    onState: (listener: typeof overlay) => {
      overlay = listener;
      return offOverlay;
    },
  });
  return { record, api, knowledge, unsubscribe };
}

async function settle() {
  await flushPromises();
  await vi.advanceTimersByTimeAsync(80);
  await flushPromises();
}
async function openPage(query = '') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: routePath, component: PluginRuntimePage, meta: { pluginId, pageId, title: 'Demo' } },
      { path: '/plugins', component: { template: '<div />' } },
    ],
  });
  await router.push(routePath + query);
  wrapper = mount(RouterView, { attachTo: document.body, global: { plugins: [router], stubs } });
  await settle();
  return router;
}
function contributeEditor(record: ReturnType<typeof setup>['record']) {
  record.manifest.contributes.knowledgeEditors.push({
    id: 'text',
    pageId,
    capabilities: ['open'],
    formats: [{ id: 'txt' }],
  });
}
async function openEditor() {
  wrapper = mount(KnowledgeEmbeddedEditor, {
    props: { ...editor, active: true },
    global: { stubs },
  });
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  width = 640;
  hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(12, 24, width, 480)
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: typeof resize) {
        resize = cb;
      }
      observe() {}
      disconnect() {}
    }
  );
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = (visible) => cb([{ isIntersecting: visible }]);
      }
      observe() {
        intersect(true);
      }
      disconnect() {}
    }
  );
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('keeps registered app URLs, query, identity and bottom tabs on the host', () => {
  registerPluginRoutes([{ pluginId, pageId, title: 'Demo', routePath, trustLevel: 'sandboxed' }]);
  const route = appRouter.resolve(routePath + '?filter=active');
  expect(route.meta).toMatchObject({ pluginId, pageId });
  const tabs = { openTab: vi.fn(), activateTabByUrl: vi.fn() };
  syncRouteToPageTabs(route, tabs);
  expect(tabs.openTab).toHaveBeenCalledWith(route.fullPath, 'Demo', expect.any(String));
  appRouter.removeRoute('plugin:' + pluginId + ':' + pageId);
  const fallback = appRouter.resolve(routePath);
  expect(fallback.params).toEqual({ pluginId, pageId });
  expect(fallback.matched).toHaveLength(1);
});

it('mounts a pooled page once, forwards only scoped actions, and suspends background input', async () => {
  const { api, unsubscribe } = setup();
  await openPage('?filter=active');
  expect(api.mountRemotePage.mock.calls).toEqual([[{ pluginId, pageId, width, height: 480 }]]);
  expect(api.mountRemoteWidget).not.toHaveBeenCalled();
  const surface = wrapper!.get('.remote-plugin-page__surface').element as HTMLElement;
  const button = surface.shadowRoot!.querySelector('button')!;
  expect(button.textContent).toBe('Run');
  button.click();
  expect(api.sendRemoteWidget).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'event', name: 'click', sessionId: 'page' })
  );
  const key = () =>
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true, composed: true }));
  api.sendRemoteWidget.mockClear();
  key();
  expect(api.sendRemoteWidget).not.toHaveBeenCalled();
  button.focus();
  key();
  expect(api.sendRemoteWidget).toHaveBeenCalledWith(
    expect.objectContaining({ name: 'keydown', key: 'a' })
  );
  overlay({ kind: 'task-switcher' });
  expect(surface.inert).toBe(true);
  expect(api.sendRemoteWidget).toHaveBeenLastCalledWith({
    type: 'visibility',
    sessionId: 'page',
    visible: true,
    interactive: false,
  });
  api.sendRemoteWidget.mockClear();
  button.click();
  expect(api.sendRemoteWidget).not.toHaveBeenCalled();
  overlay(null);
  window.dispatchEvent(new Event('blur'));
  expect(surface.inert).toBe(true);
  window.dispatchEvent(new Event('focus'));
  expect(surface.inert).toBe(false);
  hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  expect(api.sendRemoteWidget).toHaveBeenLastCalledWith({
    type: 'visibility',
    sessionId: 'page',
    visible: false,
    interactive: false,
  });
  hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  intersect(false);
  width = 800;
  resize();
  intersect(true);
  expect(api.sendRemoteWidget).toHaveBeenLastCalledWith(
    expect.objectContaining({ type: 'resize', width: 800 })
  );
  changed();
  await settle();
  expect(api.mountRemotePage).toHaveBeenCalledOnce();
  wrapper!.unmount();
  wrapper = undefined;
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(offOverlay).toHaveBeenCalledOnce();
  expect(offChange).toHaveBeenCalledOnce();
  expect(api.sendRemoteWidget).toHaveBeenLastCalledWith({ type: 'dispose', sessionId: 'page' });
  expect(api.mountPage).not.toHaveBeenCalled();
  expect(api.unmountPage).not.toHaveBeenCalled();
  expect(api.updateMountedPageBounds).not.toHaveBeenCalled();
});

it('does not discard typed content on cancelled navigation', async () => {
  setup();
  const router = await openPage();
  const input = wrapper!
    .get('.remote-plugin-page__surface')
    .element.shadowRoot!.querySelector('input')!;
  input.value = 'draft';
  input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  const pending = router.push('/plugins');
  await flushPromises();
  const dialog = useConfirmDialog();
  expect(dialog.visible.value).toBe(true);
  dialog.cancel();
  await pending;
  expect(router.currentRoute.value.path).toBe(routePath);
  expect(input.value).toBe('draft');
  const unload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unload);
  expect(unload.defaultPrevented).toBe(true);
});

it('does not downgrade a failed or replaced shared page to HTML', async () => {
  const { record, api } = setup();
  api.mountRemotePage.mockRejectedValueOnce(new Error('RUNTIME_INCOMPATIBLE: private/path'));
  await openPage();
  expect(wrapper!.text()).not.toContain('private/path');
  expect(notifyError).toHaveBeenCalledWith(
    expect.any(Error),
    '需升级插件',
    expect.objectContaining({ copyText: expect.stringContaining('private/path') })
  );
  record.manifest.workerRuntime = 'browser';
  record.manifest.entry = { ui: 'legacy.html' };
  changed();
  await settle();
  expect(api.mountPage).not.toHaveBeenCalled();
});

it('releases late pooled results even if the page is closed before the first frame', async () => {
  const { api } = setup();
  let resolve!: (value: string) => void;
  api.mountRemotePage.mockImplementationOnce(
    () =>
      new Promise<string>((done) => {
        resolve = done;
      })
  );
  const router = await openPage();
  await router.push('/plugins');
  resolve('late');
  await settle();
  expect(api.sendRemoteWidget).toHaveBeenCalledWith({ type: 'dispose', sessionId: 'late' });
  expect(api.unmountPage).not.toHaveBeenCalled();
});

it('keeps the existing native path for an admitted legacy page only before cutover', async () => {
  const { api } = setup('browser');
  await openPage();
  expect(api.mountPage).toHaveBeenCalledWith(
    pluginId,
    pageId,
    { x: 12, y: 24, width, height: 480 },
    undefined
  );
  expect(api.mountRemotePage).not.toHaveBeenCalled();
  wrapper!.unmount();
  wrapper = undefined;
  expect(api.unmountPage).toHaveBeenCalledWith(pluginId, pageId);
});

it('blocks legacy mounts at cutover and sends a host management notification', async () => {
  vi.stubEnv('VITE_PLUGIN_SHARED_RUNTIME_ONLY', 'true');
  const { api } = setup('browser');
  await openPage();
  expect(notifyError).toHaveBeenCalledWith(
    expect.any(Error),
    '需升级插件',
    expect.objectContaining({ clickRoute: '/plugins', copyText: expect.any(String) })
  );
  expect(api.mountPage).not.toHaveBeenCalled();
  expect(api.unmountPage).not.toHaveBeenCalled();
});

it('never sends document query parameters into an ordinary pooled session', async () => {
  const { api } = setup();
  await openPage('?knowledgePageId=note&assetId=source&editorId=text&formatId=txt');
  expect(notifyError).toHaveBeenCalledWith(
    expect.any(Error),
    '编辑器暂不支持共享运行时',
    expect.objectContaining({ clickRoute: '/knowledge?nodeId=note' })
  );
  expect(api.mountPage).not.toHaveBeenCalled();
  expect(api.mountRemotePage).not.toHaveBeenCalled();
});

it('offers original bytes without touching document metadata, versions or either mount API', async () => {
  const { api, knowledge } = setup();
  const fetch = vi.fn(async () => ({ status: 200, blob: async () => new Blob(['abc']) }));
  vi.stubGlobal('fetch', fetch);
  const createObjectURL = vi.fn(() => 'blob:original');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = revokeObjectURL;
    }
  );
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  await openEditor();
  expect(wrapper!.text()).toContain('不包含工作副本');
  await wrapper!
    .findAll('button')
    .find((button) => button.text() === '导出原件')!
    .trigger('click');
  await settle();
  expect(fetch).toHaveBeenCalledWith('app://knowledge-assets/id/source', expect.anything());
  expect(click).toHaveBeenCalledOnce();
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:original');
  expect(knowledge.updatePage).not.toHaveBeenCalled();
  expect(api.mountKnowledgeEditor).not.toHaveBeenCalled();
  expect(api.mountRemotePage).not.toHaveBeenCalled();
});

it('leaves distinct working copies intact and refuses legacy writes after cutover', async () => {
  const { api, knowledge, record } = setup('browser');
  contributeEditor(record);
  knowledge.getPage.mockResolvedValueOnce({
    page: {
      pageType: 'external_document',
      sourceAssetId: 'source',
      propertiesJson: '{"workingAssetId":"other"}',
    },
  });
  await openEditor();
  expect(wrapper!.emitted('error')).toBeTruthy();
  wrapper!.unmount();
  api.getHostSummary.mockResolvedValue({ safeMode: false, sharedRuntimeOnly: true });
  await openEditor();
  expect(wrapper!.text()).toContain('需升级插件');
  expect(knowledge.updatePage).not.toHaveBeenCalled();
  expect(api.mountKnowledgeEditor).not.toHaveBeenCalled();
});

it('retains host-owned legacy editor identity across inactive tabs and cleans up once', async () => {
  const { api, knowledge, record } = setup('browser');
  contributeEditor(record);
  await openEditor();
  expect(knowledge.updatePage).not.toHaveBeenCalled();
  expect(wrapper!.emitted('ready')).toEqual([['legacy']]);
  await wrapper!.setProps({ active: false });
  expect(api.updateKnowledgeEditorView).toHaveBeenLastCalledWith(
    'legacy',
    expect.anything(),
    false
  );
  await wrapper!.setProps({ active: true });
  expect(api.mountKnowledgeEditor).toHaveBeenCalledOnce();
  wrapper!.unmount();
  wrapper = undefined;
  expect(api.unmountKnowledgeEditor).toHaveBeenCalledWith('legacy');
});

it('checks membership on canonical links and never tries a removed or unknown runtime', async () => {
  const { api, record } = setup('unknown');
  await openPage();
  expect(notifyError).toHaveBeenCalledWith(expect.any(Error), '需升级插件', expect.anything());
  record.manifest.contributes.pages = [];
  changed();
  await settle();
  expect(notifyError).toHaveBeenCalledWith(expect.any(Error), '插件页面不可用', expect.anything());
  expect(api.mountPage).not.toHaveBeenCalled();
  expect(api.mountRemotePage).not.toHaveBeenCalled();
});

it('does not fall back to HTML when the preload has not been upgraded yet', async () => {
  const { api } = setup();
  vi.stubGlobal('pluginHostApi', { ...api, mountRemotePage: undefined });
  await openPage();
  expect(notifyError).toHaveBeenCalledWith(expect.any(Error), '需升级插件', expect.anything());
  expect(api.mountPage).not.toHaveBeenCalled();
});

it('waits for a visible non-empty viewport and releases the page on disable', async () => {
  const { api, record } = setup();
  width = 0;
  await openPage();
  expect(api.mountRemotePage).not.toHaveBeenCalled();
  intersect(false);
  width = 500;
  resize();
  expect(api.mountRemotePage).not.toHaveBeenCalled();
  intersect(true);
  await settle();
  record.enabled = false;
  changed();
  await settle();
  expect(notifyError).toHaveBeenCalledWith(expect.any(Error), '插件页面不可用', expect.anything());
  expect(api.sendRemoteWidget).toHaveBeenLastCalledWith({ type: 'dispose', sessionId: 'page' });
});

it('rejects mismatched source data without exporting, rebinding or opening a document', async () => {
  const { knowledge, api } = setup();
  knowledge.getPage.mockResolvedValue({
    page: { pageType: 'external_document', sourceAssetId: 'changed', propertiesJson: '{}' },
  });
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  await openEditor();
  await wrapper!
    .findAll('button')
    .find((button) => button.text() === '导出原件')!
    .trigger('click');
  await settle();
  expect(wrapper!.emitted('error')).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
  expect(knowledge.updatePage).not.toHaveBeenCalled();
  expect(api.mountKnowledgeEditor).not.toHaveBeenCalled();
});

it('preserves the document version during an explicit change of legacy editor', async () => {
  const { record, api, knowledge } = setup('browser');
  contributeEditor(record);
  knowledge.getPage.mockResolvedValue({
    page: {
      pageType: 'external_document',
      sourceAssetId: 'source',
      propertiesJson: '{"pluginId":"old","currentVersion":4,"workingAssetId":"source"}',
    },
  });
  await openEditor();
  expect(knowledge.updatePage).toHaveBeenCalledWith('note', {
    propertiesJson: expect.stringContaining('"currentVersion":4'),
  });
  expect(api.mountKnowledgeEditor).toHaveBeenCalledOnce();
});

it('mounts a pooled knowledge editor inside the embedded surface with an editor session token', async () => {
  const { api, record } = setup('pooled');
  contributeEditor(record);
  await openEditor();
  expect(api.mountRemotePage).toHaveBeenCalledOnce();
  const input = (api.mountRemotePage.mock.calls[0] as unknown as [Record<string, any>])[0];
  expect(input).toMatchObject({
    pluginId,
    pageId,
    width,
    height: 480,
    knowledgeEditor: {
      knowledgePageId: 'note',
      assetId: 'source',
      editorId: 'text',
      formatId: 'txt',
    },
  });
  expect(input.knowledgeEditor.editorSessionToken).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  );
  expect(wrapper!.emitted('ready')).toEqual([['page']]);
  await wrapper!.setProps({ active: false });
  expect(api.sendRemoteWidget).toHaveBeenLastCalledWith({
    type: 'visibility',
    sessionId: 'page',
    visible: false,
    interactive: false,
  });
  wrapper!.unmount();
  expect(api.sendRemoteWidget).toHaveBeenLastCalledWith({
    type: 'dispose',
    sessionId: 'page',
  });
});

it('blocks close while the pooled editor is dirty, then force-closes after confirmation', async () => {
  const { api, record } = setup('pooled');
  contributeEditor(record);
  await openEditor();
  const surface = wrapper!.get('.knowledge-embedded-editor').element as HTMLElement;
  surface.shadowRoot!.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  const first = await (
    wrapper!.vm as unknown as { requestClose: () => Promise<{ ok: boolean; reason?: string }> }
  ).requestClose();
  expect(first).toEqual({ ok: false, reason: 'dirty' });
  const forced = await (
    wrapper!.vm as unknown as { requestClose: (force: boolean) => Promise<{ ok: boolean }> }
  ).requestClose(true);
  expect(forced).toEqual({ ok: true });
  expect(api.sendRemoteWidget).toHaveBeenLastCalledWith({ type: 'dispose', sessionId: 'page' });
});

it('reports saving and conflict states instead of silently closing a pooled editor', async () => {
  const { api, record } = setup('pooled');
  contributeEditor(record);
  await openEditor();
  api.getKnowledgeEditorSessionState.mockResolvedValueOnce('saving');
  expect(
    await (wrapper!.vm as unknown as { requestClose: () => Promise<unknown> }).requestClose()
  ).toEqual({
    ok: false,
    reason: 'loading',
  });
  api.getKnowledgeEditorSessionState.mockResolvedValueOnce('conflict');
  expect(
    await (wrapper!.vm as unknown as { requestClose: () => Promise<unknown> }).requestClose()
  ).toEqual({
    ok: false,
    reason: 'conflict',
  });
  expect(api.sendRemoteWidget).not.toHaveBeenCalledWith({ type: 'dispose', sessionId: 'page' });
});

it('redirects embedded editor deep links back into the Knowledge route', async () => {
  const { api, record: baseRecord } = setup('pooled');
  const record = baseRecord as typeof baseRecord & {
    installSource?: { type: string; value: string };
  };
  record.installSource = { type: 'builtin', value: 'knowledge-test' };
  contributeEditor(record);
  const router = await openPage(
    '?knowledgePageId=note&assetId=source&editorId=text&formatId=txt'
  );
  await settle();
  expect(router.currentRoute.value.path).toBe('/knowledge');
  expect(router.currentRoute.value.query).toMatchObject({
    nodeId: 'note',
    pluginId,
    editorId: 'text',
    formatId: 'txt',
  });
  expect(api.mountRemotePage).not.toHaveBeenCalled();
});

it('deactivates and resumes an existing keep-alive session without a second mount', async () => {
  const { api } = setup();
  const active = ref(true);
  wrapper = mount(
    defineComponent({
      setup: () => () =>
        h(KeepAlive, null, {
          default: () => (active.value ? h(RemotePluginPage, { pluginId, pageId }) : null),
        }),
    }),
    { attachTo: document.body, global: { stubs } }
  );
  await settle();
  active.value = false;
  await settle();
  expect(api.sendRemoteWidget).toHaveBeenLastCalledWith({
    type: 'visibility',
    sessionId: 'page',
    visible: false,
    interactive: false,
  });
  active.value = true;
  await settle();
  expect(api.sendRemoteWidget).toHaveBeenLastCalledWith({
    type: 'visibility',
    sessionId: 'page',
    visible: true,
    interactive: true,
  });
  expect(api.mountRemotePage).toHaveBeenCalledOnce();
});

it('offers explicit retry without replay or an HTML fallback after a transient error', async () => {
  const { api } = setup();
  api.mountRemotePage.mockRejectedValueOnce(new Error('RUNTIME_BUSY'));
  await openPage('?assetId=tool-input');
  expect(notifyError).toHaveBeenCalledWith(
    expect.any(Error),
    '页面加载失败',
    expect.objectContaining({ copyText: expect.stringContaining('RUNTIME_BUSY') })
  );
  expect(api.mountRemotePage).toHaveBeenCalledTimes(1);
  expect(api.mountPage).not.toHaveBeenCalled();
});

it('explains an exhausted pool and retries only the requested remote page on demand', async () => {
  const { api, unsubscribe } = setup();
  api.mountRemotePage.mockRejectedValueOnce(
    new Error(
      "Error invoking remote method 'plugin-host:remote-ui:page': PoolError: RUNTIME_BUSY: wait-timeout"
    )
  );
  await openPage('?pluginTarget=input-1');
  expect(wrapper!.text()).toContain('插件运行资源已满');
  expect(wrapper!.text()).not.toContain('正在加载插件页面');
  expect(unsubscribe).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(30000);
  expect(api.mountRemotePage).toHaveBeenCalledOnce();
  await wrapper!.get('.remote-plugin-page__retry button').trigger('click');
  await settle();
  expect(api.mountRemotePage).toHaveBeenCalledTimes(2);
  expect(api.mountRemotePage.mock.calls[1]).toEqual(api.mountRemotePage.mock.calls[0]);
  expect(wrapper!.find('.remote-plugin-page__retry').exists()).toBe(false);
  expect(api.mountPage).not.toHaveBeenCalled();
  expect(api.sendRemoteWidget.mock.calls.flat()).not.toContainEqual(
    expect.objectContaining({ type: 'event' })
  );
});
