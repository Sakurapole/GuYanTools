import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import 'katex/dist/katex.min.css';
import { createPinia } from 'pinia';
import { createApp, nextTick } from 'vue';
import App from './App.vue';
import ripple from './directives/ripple';
import tooltip from './directives/tooltip';
import './global.css';
import { installInAppErrorHandlers } from './composables/useInAppNotification';
import { registerPluginRoutes, router } from './routes/router';
import { useAppConfigStore } from './stores/app_config_store';
import { useBarStore } from './stores/bar_store';
import { useGlobalStore } from './stores/global_store';
import { useUpdaterStore } from './stores/updater_store';
import { syncRouteToPageTabs } from './route_tab_sync';

import en from './i18n/en';
import zh from './i18n/zh';
import { createDefaultAppConfig } from '@/contracts/app_config';
import { createI18n } from 'vue-i18n';

function reportSplashProgress(percent: number) {
  window.splashApi?.reportMainRendererProgress(percent);
}

async function bootstrap() {
  reportSplashProgress(0);
  const initialConfig = window.appConfigApi
    ? await window.appConfigApi.getConfig()
    : createDefaultAppConfig();
  reportSplashProgress(20);

  const i18n = createI18n({
    locale: initialConfig.appearance.language,
    fallbackLocale: 'en',
    legacy: false,
    messages: {
      zh,
      en,
    },
  });

  if (window.pluginHostApi) {
    const pluginPages = await window.pluginHostApi.listPages();
    registerPluginRoutes(pluginPages);
  }
  reportSplashProgress(40);

  const pinia = createPinia();
  const app = createApp(App);
  app.directive('ripple', ripple);
  app.directive('tooltip', tooltip);
  app.use(router);
  app.use(pinia);
  app.use(i18n);
  installInAppErrorHandlers(app);

  const appConfigStore = useAppConfigStore(pinia);
  appConfigStore.setLanguageApplier((language) => {
    i18n.global.locale.value = language;
  });
  appConfigStore.hydrate(initialConfig);
  reportSplashProgress(55);

  const barStore = useBarStore(pinia);
  barStore.ensureFixedTabs();

  const updaterStore = useUpdaterStore(pinia);
  await updaterStore.initialize();
  reportSplashProgress(75);

  const globalStore = useGlobalStore(pinia);
  const syncPageTitle = (title: unknown) =>
    globalStore.setCurrentPage(typeof title === 'string' ? title : 'GuYanTools');
  router.afterEach((to, _from, failure) => {
    // A tab action can select or close the old tab before a plugin's leave guard runs.
    if (failure) {
      syncRouteToPageTabs(router.currentRoute.value, barStore);
      return;
    }
    syncPageTitle(to.meta.title);
    syncRouteToPageTabs(to, barStore);
  });

  await router.isReady();
  // The initial hash can finish navigating before the async bootstrap installs afterEach.
  syncPageTitle(router.currentRoute.value.meta.title);
  syncRouteToPageTabs(router.currentRoute.value, barStore);
  reportSplashProgress(90);
  app.mount('#guyan-tools');
  await nextTick();
  reportSplashProgress(100);
  window.pluginHostApi?.onStartupPages?.((pages) => {
    if (!pages.length) return;
    registerPluginRoutes(pages);
    // Open all tabs, but mount only the selected page surface.
    for (const page of pages.slice(0, -1)) {
      syncRouteToPageTabs(router.resolve(page.routePath), barStore);
    }
    void router.push(pages[pages.length - 1].routePath);
  });
  window.splashApi?.notifyMainRendererReady();

  // Font enumeration can be slow on Windows and is only needed by Settings.
  // Keep it out of the first renderer paint and page navigation path.
  void appConfigStore.loadLocalFonts().catch((): void => undefined);
}

void bootstrap().catch((error) => {
  console.error('Failed to bootstrap main renderer:', error);
});
