import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { nextTick } from 'vue';
import { afterEach, expect, it, vi } from 'vitest';
import { createDefaultAppConfig, type AppConfigPatch } from '@/contracts/app_config';
import { useSettingStore } from '../../stores/settings_store';
import { useAppConfigStore } from '../../stores/app_config_store';
import Settings from '../Settings.vue';
import SettingsSurface from './SettingsSurface.vue';

enableAutoUnmount(afterEach);
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function setup(fromFtp = false) {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'],
  });
  const pinia = createPinia();
  const settings = useSettingStore(pinia);
  if (fromFtp) settings.setActiveSettingsTab('file-transfer');
  const config = createDefaultAppConfig();
  const updateConfig = vi.fn(async (patch: AppConfigPatch) => {
    Object.assign(config.appearance, patch.appearance);
    for (const [path, values] of Object.entries(patch.pageManagement?.pages ?? {})) {
      Object.assign((config.pageManagement.pages[path] ??= {}), values);
    }
    Object.assign(config.features.settings, patch.features?.settings);
    return structuredClone(config);
  });
  vi.stubGlobal('appConfigApi', { updateConfig, listLocalFonts: vi.fn().mockResolvedValue([]) });
  vi.stubGlobal('pluginHostApi', {
    getHostSummary: async () => ({ pluginDirectory: 'plugins' }),
    listPlugins: async () => [
      { manifest: { id: 'example', displayName: 'Example', permissions: [] as string[] } },
    ],
  });
  const page = mount(Settings, {
    attachTo: document.body,
    global: {
      plugins: [pinia],
      stubs: {
        UiDrawer: true,
        UiPersonalizationConfig: true,
        IconPicker: true,
        WebViewKeepAliveList: true,
        PluginExtensionHost: true,
        DesktopComponentsSettings: true,
      },
    },
  });
  const switchLayout = async (value: string) => {
    page
      .get('.settings-layout-switch')
      .element.dispatchEvent(new CustomEvent('gt-change', { detail: { value } }));
    await flushPromises();
  };
  return { page, settings, updateConfig, switchLayout, appConfig: useAppConfigStore(pinia) };
}

it('offers editable global music controls with the default keyboard combinations', async () => {
  const { page, updateConfig } = setup();
  await page.get('[data-tab="shortcuts"] button').trigger('click');
  await page.get('summary[aria-label="系统"]').trigger('click');
  const rows = page.findAll('.settings-row');
  for (const [label, shortcut] of [
    ['音乐播放 / 暂停', 'Ctrl+Alt+P'],
    ['音乐上一首', 'Ctrl+Alt+Left'],
    ['音乐下一首', 'Ctrl+Alt+Right'],
  ]) {
    const row = rows.find((candidate) => candidate.text().includes(label))!;
    expect(row.get('.shortcut-recorder__display').text()).toBe(shortcut);
  }
  const previous = rows.find((row) => row.text().includes('音乐上一首'))!;
  const recorder = previous.get('.shortcut-recorder__display');
  await recorder.trigger('click');
  await recorder.trigger('keydown', {
    key: 'ArrowUp',
    code: 'ArrowUp',
    altKey: true,
    ctrlKey: true,
  });
  await flushPromises();
  expect(updateConfig).toHaveBeenCalledWith({
    shortcuts: { system: { musicPrevious: 'CommandOrControl+Alt+Up' } },
  });
});

it('checks public releases without a token and keeps manual downloads available', async () => {
  const check = vi.fn().mockResolvedValue({ status: 'manual', supported: true });
  const openReleasePage = vi.fn();
  vi.stubGlobal('updateApi', { check, openReleasePage });
  const { page } = setup();
  await page.get('[data-tab="general"] button').trigger('click');
  await page.get('summary[aria-label="更新"]').trigger('click');
  expect(page.text()).not.toContain('私有仓库 Token');
  expect(page.find('.update-auth').exists()).toBe(false);
  const buttons = page.get('.update-actions').findAll('gt-button');
  const button = (name: string) => buttons.find((item) => item.text() === name)!;
  await button('检查更新').trigger('click');
  await flushPromises();
  expect(check).toHaveBeenCalledOnce();
  expect(page.get('.update-status').text()).toContain('当前架构暂无可用的自动更新包');
  expect(button('下载更新').attributes('disabled')).toBeDefined();
  await button('打开 Release 页').trigger('click');
  expect(openReleasePage).toHaveBeenCalledOnce();
});

it('applies liquid glass from the general controls, then restores the previous material', async () => {
  const { page, appConfig, updateConfig } = setup();
  await page.get('[data-tab="general"] button').trigger('click');
  await page.get('summary[aria-label="常规"]').trigger('click');
  const select = page.findAll('.settings-row').find(row => row.text().includes('表面模式'))!.get('gt-select');
  for (const value of ['liquid-glass', 'acrylic', 'normal']) {
    select.element.dispatchEvent(new CustomEvent('gt-change', { detail: { value } }));
    await flushPromises();
    expect(updateConfig).toHaveBeenCalledWith({ appearance: { surfaceMode: value } });
    expect(appConfig.config.appearance.surfaceMode).toBe(value);
    expect(document.documentElement.classList.contains(`surface-${value}`)).toBe(true);
    expect(page.text().includes('玻璃浓度')).toBe(value === 'liquid-glass');
    if (value === 'liquid-glass') {
      const slider = page.get('gt-slider-field[aria-label="玻璃浓度"]');
      slider.element.dispatchEvent(new CustomEvent('gt-change', { detail: { value: 63 } }));
      await flushPromises();
      expect(updateConfig).toHaveBeenCalledWith({ appearance: { windowOpacity: 0.63 } });
      expect(document.documentElement.style.getPropertyValue('--ui-liquid-density')).toBe('0.63');
    }
  }
});

it('shows glass background controls only for glass, saves a color and restores the built-in scene', async () => {
  const { page, appConfig, updateConfig, switchLayout } = setup();
  await switchLayout('tabs');
  expect(page.find('[data-testid="liquid-background"]').exists()).toBe(false);
  await appConfig.updateConfig({ appearance: { surfaceMode: 'liquid-glass' } });
  await flushPromises();
  await page.get('[data-testid="glass-color"]').trigger('click');
  await page.get('gt-color-picker[aria-label="液态玻璃背景颜色"]').trigger('gt-change', {
    detail: { value: '#2d6499' },
  });
  await page.get('.color-editor gt-button').trigger('click');
  await flushPromises();
  expect(updateConfig).toHaveBeenCalledWith({
    appearance: { liquidGlassBackground: { type: 'color', color: '#2d6499', opacity: 0.7 } },
  });
  expect(document.documentElement.dataset.liquidBackground).toBe('color');
  await page.get('gt-slider-field[aria-label="液态玻璃背景强度"]').trigger('gt-change', {
    detail: { value: 47 },
  });
  await flushPromises();
  expect(appConfig.config.appearance.liquidGlassBackground?.opacity).toBe(0.47);
  expect(appConfig.config.appearance.windowOpacity).toBe(1);
  await page.get('[aria-label="恢复默认液态玻璃背景"]').trigger('click');
  await flushPromises();
  expect(appConfig.config.appearance.liquidGlassBackground).toBeNull();
  expect(document.documentElement.dataset.liquidBackground).toBeUndefined();
  appConfig.hydrate(createDefaultAppConfig());
});

it('imports a decoded glass image through managed storage, updates fit and keeps it after a bad file', async () => {
  const { page, appConfig, switchLayout } = setup();
  await switchLayout('tabs');
  await appConfig.updateConfig({ appearance: { surfaceMode: 'liquid-glass' } });
  await flushPromises();
  const url = `app://home-layout-assets/${'b'.repeat(64)}.png`;
  const saveMedia = vi.fn(async () => ({ url, sizeBytes: 3 }));
  vi.stubGlobal('homeLayoutApi', { saveMedia });
  const decode = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal(
    'Image',
    class {
      decode = decode;
    }
  );
  const revoke = vi.fn();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = () => 'blob:preview';
      static revokeObjectURL = revoke;
    }
  );
  const input = page.get('[data-testid="liquid-background"] gt-file-input');
  async function choose(file: File) {
    await input.trigger('gt-change', { detail: { event: { target: { files: [file] } } } });
    await flushPromises();
  }
  const file = new File(['png'], 'image.png', { type: 'image/png' });
  Object.defineProperty(file, 'arrayBuffer', { value: async () => Uint8Array.of(1, 2, 3).buffer });
  await choose(file);
  expect(saveMedia).toHaveBeenCalledWith({
    fileName: 'image.png',
    mimeType: 'image/png',
    data: Uint8Array.of(1, 2, 3),
  });
  expect(revoke).toHaveBeenCalledWith('blob:preview');
  expect(appConfig.config.appearance.liquidGlassBackground).toEqual({
    type: 'image',
    url,
    fit: 'cover',
    opacity: 0.7,
  });
  await page.get('gt-select[aria-label="玻璃背景图片适配"]').trigger('gt-change', {
    detail: { value: 'contain' },
  });
  await flushPromises();
  decode.mockRejectedValueOnce(new Error('decode failure'));
  await choose(file);
  expect(page.get('[data-testid="liquid-background"] [role="alert"]').text()).toContain(
    '图片无法读取'
  );
  expect(saveMedia).toHaveBeenCalledOnce();
  expect(revoke).toHaveBeenCalledTimes(2);
  expect(appConfig.config.appearance.liquidGlassBackground).toEqual({
    type: 'image',
    url,
    fit: 'contain',
    opacity: 0.7,
  });
  appConfig.hydrate(createDefaultAppConfig());
});

it('updates acrylic opacity and keeps the card radius independent of material and layout', async () => {
  const { page, appConfig, updateConfig, switchLayout } = setup();
  await page.get('[data-tab="general"] button').trigger('click');
  await page.get('summary[aria-label="常规"]').trigger('click');
  const surface = page
    .findAll('.settings-row')
    .find((row) => row.text().includes('表面模式'))!
    .get('gt-select');
  const change = async (element: Element, value: number | string) => {
    element.dispatchEvent(new CustomEvent('gt-change', { detail: { value } }));
    await flushPromises();
  };
  const radius = () => page.get('gt-slider-field[aria-label="卡片圆角"]').element;
  const token = () => document.documentElement.style.getPropertyValue('--ui-layout-card-radius');
  await change(surface.element, 'acrylic');
  await change(page.get('gt-slider-field[aria-label="主窗口透明度"]').element, 77);
  expect(updateConfig).toHaveBeenCalledWith({ appearance: { windowOpacity: 0.77 } });
  await change(radius(), 24);
  expect(token()).toBe('24px');
  await change(surface.element, 'liquid-glass');
  expect(token()).toBe('24px');
  await change(radius(), 0);
  expect(token()).toBe('0px');
  await switchLayout('tabs');
  expect(token()).toBe('0px');
  await page.get('[aria-label="恢复默认卡片圆角"]').trigger('click');
  await flushPromises();
  expect(token()).toBe('');
  expect(appConfig.config.appearance).toMatchObject({
    cardRadius: null,
    surfaceMode: 'liquid-glass',
    windowOpacity: 0.77,
  });
  appConfig.hydrate(createDefaultAppConfig());
});

it('lets each page follow or override the global card radius without changing other pages', async () => {
  const { page, appConfig, updateConfig, switchLayout } = setup();
  await page.get('[data-tab="general"] button').trigger('click');
  await page.get('summary[aria-label="常规"]').trigger('click');
  const change = async (label: string, detail: { value: number } | { checked: boolean }) => {
    page
      .get(`[aria-label="${label}"]`)
      .element.dispatchEvent(new CustomEvent('gt-change', { detail }));
    await flushPromises();
  };
  const radius = (path: string) => appConfig.config.pageManagement.pages[path]?.cardRadius;
  await change('卡片圆角', { value: 16 });
  await change('首页卡片圆角', { value: 0 });
  expect(updateConfig).toHaveBeenLastCalledWith({
    pageManagement: { pages: { '/home': { cardRadius: 0 } } },
  });
  await change('设置卡片圆角', { value: 22 });
  await change('终端卡片圆角跟随全局', { checked: false });
  await change('卡片圆角', { value: 30 });
  expect(radius('/home')).toBe(0);
  expect(radius('/settings')).toBe(22);
  expect(radius('/terminal')).toBe(16);
  expect(radius('/music')).toBeUndefined();
  expect(document.documentElement.style.getPropertyValue('--ui-layout-card-radius')).toBe('30px');

  await switchLayout('tabs');
  await change('首页卡片圆角跟随全局', { checked: true });
  expect(updateConfig).toHaveBeenLastCalledWith({
    pageManagement: { pages: { '/home': { cardRadius: null } } },
  });
  expect(appConfig.config.appearance.cardRadius).toBe(30);
  await page.get('[aria-label="恢复默认卡片圆角"]').trigger('click');
  await flushPromises();
  expect(radius('/settings')).toBe(22);
  expect(radius('/terminal')).toBe(16);
  appConfig.hydrate(createDefaultAppConfig());
});

it('keeps playback selection in general settings and leaves editing to the plugin', async () => {
  const { page, appConfig } = setup();
  const id = 'example.intro';
  const listSplashAnimations = vi.fn().mockResolvedValue([
    { id, title: '白描回彩', pluginName: '映线', editable: true },
  ]);
  Object.assign(window.pluginHostApi!, { listSplashAnimations });
  appConfig.config.appearance.splashAnimationMode = 'specific';
  appConfig.config.appearance.splashAnimationId = id;
  await page.get('[data-tab="general"] button').trigger('click');
  await page.get('summary[aria-label="常规"]').trigger('click');
  await vi.advanceTimersByTimeAsync(120);
  await flushPromises();
  expect(listSplashAnimations).toHaveBeenCalled();
  expect(page.find('[aria-label="启动动画播放方式"]').exists()).toBe(true);
  expect(page.find('[aria-label="指定启动动画"]').exists()).toBe(true);
  expect(page.text()).not.toContain('动画素材与参数');
  expect(page.text()).not.toContain('编辑启动动画');
});

it('opens an external FTP request, including a repeat request while searching in the cached page', async () => {
  const { page, settings } = setup(true);
  expect(page.get('.settings-tile--open').attributes('data-tab')).toBe('file-transfer');
  expect(page.findAll('.settings-section')).toHaveLength(1);
  expect(page.findAll('.settings-block')).toHaveLength(3);
  expect(page.find('.settings-row').exists()).toBe(false);
  await page.get('summary[aria-label="浏览行为"]').trigger('click');
  await page.get('.settings-tile__header gt-button').trigger('click');
  expect(page.findAll('.settings-tile__cover')).toHaveLength(10);
  expect(page.find('.settings-section').exists()).toBe(false);
  settings.settingsSearchQuery = '终端复制';
  await nextTick();
  await nextTick();
  expect(page.find('.settings-world').exists()).toBe(false);
  const matches = page.findAll('.settings-section:not(.settings-section--search-empty)');
  expect(matches).toHaveLength(1);
  expect(matches[0].text()).toContain('终端复制');
  settings.setActiveSettingsTab('file-transfer');
  await nextTick();
  expect(settings.settingsSearchQuery).toBe('');
  expect(page.get('.settings-tile--open').attributes('data-tab')).toBe('file-transfer');
  expect(page.get('.settings-block[open] .settings-row').text()).toContain('联动导航');
});

it('keeps groups independent and restores their expansion after direct search and classic tabs', async () => {
  const { page, settings, switchLayout } = setup();
  await page.get('[data-tab="general"] button').trigger('click');
  expect(page.findAll('.settings-block')).toHaveLength(4);
  expect(page.find('.settings-row').exists()).toBe(false);
  const general = page.get('summary[aria-label="常规"]');
  await general.trigger('click');
  await page.get('summary[aria-label="编辑器"]').trigger('click');
  expect(page.findAll('.settings-block[open]')).toHaveLength(2);
  await page.get('.settings-row').trigger('click');
  expect(page.findAll('.settings-block[open]')).toHaveLength(2);
  await general.trigger('click');
  expect(page.findAll('.settings-block[open]')).toHaveLength(1);
  expect(page.get('.settings-block[open]').text()).toContain('代码块字体');

  settings.settingsSearchQuery = '应用语言';
  await nextTick();
  await nextTick();
  expect(page.find('details.settings-block').exists()).toBe(false);
  expect(page.get('.settings-row:not(.is-search-hidden)').text()).toContain('应用语言');
  settings.settingsSearchQuery = '';
  await nextTick();
  expect(page.get('.settings-block[open]').text()).toContain('代码块字体');
  await switchLayout('tabs');
  expect(page.find('details.settings-block').exists()).toBe(false);
  expect(page.findAll('.settings-group')).toHaveLength(4);
  expect(page.get('.settings-section').text()).toContain('应用语言');
});

it('rolls back both the view and the switch when the layout write fails', async () => {
  const { page, updateConfig, switchLayout } = setup();
  updateConfig.mockRejectedValueOnce(new Error('write failed'));
  await switchLayout('tabs');
  expect(page.findAll('.settings-tile')).toHaveLength(10);
  expect(page.get('.settings-layout-switch').element).toHaveProperty('value', 'cards');
  await switchLayout('tabs');
  expect(page.find('.settings-world').exists()).toBe(false);
  expect(page.get('.settings-layout-switch').element).toHaveProperty('value', 'tabs');
});

it('keeps the latest saved placement after a rejected edit and resets all geometry on request', async () => {
  const { page, updateConfig, switchLayout } = setup();
  const surface = page.getComponent(SettingsSurface);
  const custom = { general: { position: { x: -670, y: 1300 }, size: { width: 500, height: 215 } } };
  surface.vm.$emit('placements', custom);
  await flushPromises();
  expect(surface.props('placements')).toEqual(custom);
  expect(page.get('[data-tab="general"]').attributes('style')).toContain(
    'translate3d(-670px, 1300px, 0)'
  );
  await switchLayout('tabs');
  await switchLayout('cards');
  expect(surface.props('placements')).toEqual(custom);
  updateConfig.mockRejectedValueOnce(new Error('write failed'));
  surface.vm.$emit('placements', { general: { position: { x: 1, y: 1 } } });
  await flushPromises();
  expect(surface.props('placements')).toEqual(custom);
  await page.get('[aria-label="恢复默认布局"]').trigger('click');
  await flushPromises();
  expect(surface.props('placements')).toEqual({});
  expect(page.find('[aria-label="恢复默认布局"]').exists()).toBe(false);
});

it('retains unsaved plugin JSON when toggling layouts or persisting a new order', async () => {
  const { page, updateConfig, switchLayout } = setup();
  expect(page.findAll('.settings-tile')).toHaveLength(10);
  await page.get('[data-tab="plugins"] button').trigger('click');
  await vi.advanceTimersByTimeAsync(50);
  await nextTick();
  await page.get('summary[aria-label="独立配置"]').trigger('click');
  const draft = '{"unsaved":true}';
  page
    .get('.plugin-json-editor')
    .element.dispatchEvent(new CustomEvent('gt-input', { detail: { value: draft } }));
  await nextTick();
  await switchLayout('tabs');
  expect(updateConfig).toHaveBeenCalledWith({ features: { settings: { layout: 'tabs' } } });
  expect(page.find('.settings-world').exists()).toBe(false);
  expect(page.get('.plugin-json-editor').element).toHaveProperty('value', draft);
  await switchLayout('cards');
  await page
    .get('[data-tab="plugins"] button')
    .trigger('keydown', { key: 'ArrowUp', altKey: true });
  await flushPromises();
  expect(page.findAll('.settings-tile')[2].attributes('data-tab')).toBe('plugins');
  await page.get('[data-tab="plugins"] button').trigger('click');
  expect(page.get('.plugin-json-editor').element).toHaveProperty('value', draft);
});
