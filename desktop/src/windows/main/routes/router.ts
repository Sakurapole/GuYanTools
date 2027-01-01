import type { PluginPageDescriptor } from '@/contracts/plugin_host';
import { createRouter, createWebHashHistory, RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  { path: '/', redirect: '/home' },
  {
    path: '/home',
    name: 'Home',
    component: () => import('../pages/Home/Home.vue'),
    meta: { title: '首页', keepAlive: true },
  },
  {
    path: '/ai-workbench',
    name: 'AiWorkbench',
    component: () => import('../pages/AiWorkbench/AiWorkbenchPage.vue'),
    meta: { title: 'AI 工作台', keepAlive: true, icon: 'iconify:lucide:messages-square' },
  },
  {
    path: '/music',
    name: 'Music',
    component: () => import('../pages/Music/MusicPage.vue'),
    meta: { title: '音乐', keepAlive: true, icon: 'iconify:mdi:music-note' },
  },
  {
    path: '/desktop-widgets',
    name: 'DesktopWidgets',
    component: () => import('../pages/DesktopWidgets/DesktopWidgetsPage.vue'),
    meta: { title: '桌面组件', icon: 'iconify:lucide:panels-top-left' },
  },
  {
    path: '/android-tools',
    name: 'AndroidTools',
    component: () => import('../pages/AndroidTools/AndroidTools.vue'),
    meta: { title: 'Android 工具箱', keepAlive: true },
  },
  { path: '/settings', component: () => import('../pages/Settings.vue'), meta: { title: '设置' } },
  {
    path: '/plugins',
    component: () => import('../pages/Plugins/Plugins.vue'),
    meta: { title: '插件平台' },
  },
  // Keep canonical links actionable even after removal or a failed upgrade. Registered
  // static routes win; the runtime page independently checks the installed contribution.
  {
    path: '/plugins/runtime/:pluginId/:pageId',
    component: () => import('../pages/Plugins/PluginRuntimePage.vue'),
    meta: { title: '插件页面' },
  },
  {
    path: '/plugins/logs',
    component: () => import('../pages/Plugins/PluginRuntimeLogs.vue'),
    meta: { title: '插件运行日志', icon: 'iconify:lucide:logs' },
  },
  {
    path: '/plugins/docs',
    component: () => import('../pages/Plugins/PluginDevelopmentDocs.vue'),
    meta: { title: '插件开发文档', viewKey: '/plugins/docs' },
  },
  {
    path: '/plugins/docs/demo',
    component: () => import('../pages/Plugins/PluginDemoProject.vue'),
    meta: { title: '插件项目示例' },
  },
  {
    path: '/components/:componentId?',
    name: 'ComponentLibrary',
    component: () => import('../pages/ComponentLibrary.vue'),
    meta: { title: '组件库', viewKey: '/components' },
  },
  {
    path: '/terminal',
    name: 'Terminal',
    component: () => import('../pages/Terminal/TerminalPage.vue'),
    meta: { title: '终端', keepAlive: true },
  },
  {
    path: '/ftp',
    name: 'FileTransfer',
    component: () => import('../pages/Ftp/FtpPage.vue'),
    meta: { title: '文件传输', keepAlive: true },
  },
  {
    path: '/todo',
    name: 'Todo',
    component: () => import('../pages/Todo/TodoApp.vue'),
    meta: { title: 'Todo', keepAlive: true },
  },
  {
    path: '/knowledge',
    name: 'Knowledge',
    component: () => import('../pages/Knowledge/KnowledgePage.vue'),
    meta: { title: '知识库', keepAlive: true },
  },
  {
    path: '/webview',
    name: 'WebView',
    component: () => import('../pages/WebViewPage.vue'),
    meta: { title: '网页' },
  },
  {
    path: '/script-editor',
    name: 'ScriptEditor',
    component: () => import('../pages/ScriptEditor.vue'),
    meta: { title: '脚本编辑器' },
  },
];

// 开发模式加载调试工具页面
if (import.meta.env.DEV) {
  routes.push({
    path: '/devtools',
    component: () => import('../pages/DevTools.vue'),
    meta: { title: '调试工具' },
  });
  routes.push({
    path: '/devtools/ui-migration',
    component: () => import('../pages/UiMigrationComparison.vue'),
    meta: { title: '组件迁移对比' },
  });
}

const router = createRouter({
  history: createWebHashHistory(),
  routes,
});

export function registerPluginRoutes(pluginPages: PluginPageDescriptor[]) {
  for (const page of pluginPages) {
    const routeName = `plugin:${page.pluginId}:${page.pageId}`;
    if (router.hasRoute(routeName)) {
      const registered = router.getRoutes().find((item) => item.name === routeName);
      if (registered) registered.meta.showDevToolsButton = page.showDevToolsButton === true;
      continue;
    }

    router.addRoute({
      name: routeName,
      path: page.routePath,
      component: () => import('../pages/Plugins/PluginRuntimePage.vue'),
      props: true,
      meta: {
        title: page.title,
        pluginId: page.pluginId,
        pageId: page.pageId,
        showDevToolsButton: page.showDevToolsButton === true,
        icon: page.icon ?? 'iconify:lucide:puzzle',
      },
    });
  }
}

export { router };
