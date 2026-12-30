# 插件页面的 Chromium DevTools

## 当前 pooled Worker

在主窗口打开插件页面后，点击顶栏的代码图标。Remote UI 页面渲染在主窗口内，Chromium DevTools 会打开主窗口的 **Elements** 面板，并定位到当前可见的插件 DOM。页面仍在加载或没有可检查的可见元素时，会打开主窗口 DevTools。

先执行 `doctor --source`、离线 Mock 和 `validate`，再按[工具指南](TOOLING.md)核对 Worker 摘要。`ISOLATION_UNAVAILABLE` 要检查宿主审核记录、安装来源与池是否关闭；`PERMISSION_DENIED` 要检查 API 授权和执行身份。预览源码映射只能辅助定位，不能代替 Electron 端的实际交互验收。

## 独立视图

当前页面具有已挂载的独立 WebContentsView 时，代码图标会打开该视图的 Chromium DevTools。入口由宿主提供，适用于插件页面。旧清单中的 `ui.showDevToolsButton` 可继续解析。

按钮调用宿主 preload 的 `pluginHostApi.openDevTools(pluginId, pageId, point)`。主进程只接受主窗口顶层页面请求，验证已启用的插件和声明的页面，再选择对应的调试目标。

插件资源请求白名单与 DevTools 共享同一个 Electron session。宿主只为该 session 中 Chromium 创建的 `remote` WebContents 放行 `devtools://devtools/bundled/` 内置前端资源和 `devtools://theme/colors.css` 主题样式，并验证实际请求 sender 身份。DevTools 首次加载时 `devToolsWebContents` 尚未赋值，因此不能只依赖该属性来判断首个请求。

插件页面与 Worker 仍不能借此访问 DevTools 内部页面、外网或插件目录外文件。`remoteBase` 查询参数不会授予外网权限。此修复针对 `devtools://...devtools_app.html` 被误拦截为 `ERR_BLOCKED_BY_CLIENT` 的问题。

运行 `node desktop/scripts/verify-plugin-devtools-electron.cjs` 用于在旧传输测试环境中验证真实 DevTools 首次打开、关闭后重开、内置资源加载，以及插件沙箱与直连网络拦截。测试使用临时插件目录和临时 userData，结束后清理，不修改现有应用安装记录。
