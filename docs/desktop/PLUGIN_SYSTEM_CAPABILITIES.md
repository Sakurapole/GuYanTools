# GuYanTools 插件系统能力与开发指南

> 当前实现以 pooled Worker / Remote UI 开发文档为准；本页保留完整能力矩阵。

> 适用版本：插件 API `1.0.0`、UI API `1.0.0`、manifest schema `1.1`。

GuYanTools 插件运行在受限的 Electron WebContentsView 中。插件可以使用 Vue 3 或 React 构建 UI，通过 Web Components 和 typed SDK 调用宿主能力；插件不能直接访问 Electron、Node.js、数据库或宿主源代码。

## 1. 能力总览

| 范围         | 当前能力                                                                                                                                                                                |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| UI 框架      | Vue 3、React；任意能使用标准 Custom Elements 的前端框架也可接入                                                                                                                         |
| 共享 UI      | Stencil `@guyantools/ui-core`、Vue 兼容包 `@guyantools/ui-vue`，以及插件 facade `@guyantools/plugin-ui`                                                                                 |
| 主题         | 读取 light/dark 主题描述，订阅主题变更                                                                                                                                                  |
| 页面         | 通过 `contributes.pages` 注册插件页面；由宿主路由加载 sandboxed UI                                                                                                                      |
| Worker       | `ui`、`worker`、`hybrid` runtime；第三方 worker 必须是 sandboxed `worker.html`，由受控 preload 提供 SDK                                                                                 |
| 数据与文件   | 插件私有存储、受时限/目录约束的 FileGrant、目录选择、读取和写入                                                                                                                         |
| 网络与下载   | 受权限控制的 HTTP(S) 请求、重定向控制、直链下载到 FileGrant                                                                                                                             |
| 任务与媒体   | 插件任务队列、媒体探测、转码、预览代理、媒体标签写入                                                                                                                                    |
| 受控外部工具 | 普通第三方插件可声明 bundled Windows EXE，或声明 external: true 后在插件页面让用户选择本机 EXE；用户明确批准 process.execute 后通过 broker 运行，不提供 shell、任意路径或 native window |
| [AutoHotkey v2](./plugin-development/AUTOHOTKEY.md) | Windows 上的 pooled Worker 经用户授权 `autohotkey.execute` 后，通过 `api.autoHotkey` 查询解释器和启停包内脚本。宿主校验入口摘要并按 Worker 回收进程 |
| 其他宿主能力 | 导航、命令分发、通知、日志、插件私有 secrets；命令可由 UI 或 sandboxed worker 注册并返回结果                                                                                            |
| 本地开发     | 插件自有 Vite Server、127.0.0.1 DevSession、热更新、桌面端连接/重连/停止                                                                                                                |
| 交付         | 校验、构建、zip 打包、SHA-256、GitHub Release、Marketplace PR 或 direct 更新                                                                                                            |

## 2. 快速开始

```powershell
pnpm create guyantools-plugin demo-media --framework vue
cd demo-media
pnpm install
pnpm run dev
```

React 项目：

```powershell
pnpm create guyantools-plugin demo-media --framework react
```

模板项目包含 `guyantools.plugin.json`、Vite UI 入口、可选 Worker 入口，以及以下命令：

| 命令                            | 用途                                                                         |
| ------------------------------- | ---------------------------------------------------------------------------- |
| `pnpm run dev`                  | 启动插件本地 Vite Server 并连接本地 DevSession                               |
| `pnpm run validate`             | 校验生产 manifest 和入口路径                                                 |
| `pnpm run build`                | 构建 `dist/index.html` 与可选 `dist/worker.html`、`dist/worker-bootstrap.js` |
| `pnpm run pack`                 | 构建 zip、计算 SHA-256，并生成 `catalog-entry.json`                          |
| `pnpm run publish -- --dry-run` | 预览 tag、Release 和 Marketplace 更新命令                                    |

## 3. Manifest

生产 manifest 文件名固定为 `guyantools.plugin.json`。`permissions` 表示宿主 API 授权；`capabilities` 描述插件自身向用户和 Marketplace 声明的业务能力。两者不能互相替代，也不会互相隐式授权。

```json
{
  "schemaVersion": "1.1",
  "id": "example.media-tool",
  "name": "example-media-tool",
  "displayName": "Example Media Tool",
  "version": "0.1.0",
  "description": "A GuYanTools media plugin.",
  "pluginApiVersion": "1.0.0",
  "uiApiVersion": "1.0.0",
  "hostVersionRange": ">=1.0.0",
  "trustLevel": "sandboxed",
  "runtime": "hybrid",
  "ui": {
    "theme": "guyantools",
    "components": "@guyantools/plugin-ui"
  },
  "entry": {
    "ui": "dist/index.html",
    "worker": "dist/worker.html"
  },
  "permissions": ["ui.contribute", "storage.self", "observability.logs"],
  "capabilities": [
    {
      "id": "example.media-tool.transform",
      "kind": "transformer",
      "operations": ["convert"],
      "match": { "mimeTypes": ["video/*"] }
    }
  ],
  "contributes": {
    "pages": [{ "id": "main", "title": "Media Tool", "routePath": "/" }]
  }
}
```

### 字段约束

- `schemaVersion` 支持 `1.0` 和 `1.1`；新项目使用 `1.1`。
- `ui` 存在时必须同时提供兼容的 `uiApiVersion`，且 `ui.theme` 必须为 `guyantools`。
- `runtime` 可为 `ui`、`worker` 或 `hybrid`；第三方 `sandboxed` 插件不能使用 `host`。
- UI runtime 必须提供 `entry.ui`，Worker runtime 必须提供 `entry.worker`。入口必须是插件目录内的相对常规文件。
- `entry.worker` 必须指向插件目录内的 HTML 文档；裸 `.js/.mjs/.cjs` worker 和 `workerRuntime: "utility"` 会在校验阶段拒绝。
- `capabilities.kind` 目前支持 `media-source`、`metadata-provider`、`transformer`、`importer`。
- `contributes.pages`、`widgets`、`commands` 已进入宿主聚合和运行时路径。`menus`、`shortcuts`、`backgroundTasks` 目前仍只有声明和聚合结果，必须等待对应宿主入口接入后才能依赖其行为。

生产 manifest 禁止出现 `dev`、`devServer`、`uiUrl`、`workerUrl`、session token、绝对入口路径和 `node_modules`。

## 4. Vue、React 与共享 UI

UI 包使用稳定的 DOM 合同，因此不绑定框架实现。纯 Custom Element 或任意框架项目使用插件 facade：

```ts
import '@guyantools/plugin-ui/tokens.css';
import { registerGuYanElements } from '@guyantools/plugin-ui';

registerGuYanElements();
```

Vue 插件从 `@guyantools/plugin-ui/vue` 导入生成的 `GtButton`、`GtInput` 等绑定并调用 `registerGuYanVueElements()`；React 插件从 `@guyantools/plugin-ui/react` 导入生成的 `GtButton`、`GtInput` 等 React proxy 并调用 `registerGuYanReactElements()`。桌面旧 `Ui*` 兼容 API 位于独立 `@guyantools/ui-vue`。注册函数都委托同一个幂等 Stencil loader。完整 40 元素 API 见 [UI_COMPONENT_API.md](UI_COMPONENT_API.md)。当前公开元素包括：

| 元素                                                                                           | 用途                                                                                  |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `gt-button`                                                                                    | 按钮；`variant` 支持 `primary`、`secondary`、`ghost`、`danger`；点击事件为 `gt-click` |
| `gt-input`                                                                                     | 文本输入；输入事件为 `gt-input`，detail 包含 `value`                                  |
| `gt-card`、`gt-field`                                                                          | 内容容器与表单字段；支持 `muted`、`elevated`、label、hint、error                      |
| `gt-textarea`、`gt-checkbox`、`gt-radio`、`gt-switch`、`gt-tabs`                               | 多行输入、选择和标签页；通过 `gt-input` 或 `gt-change` 返回稳定 detail                |
| `gt-empty-state`、`gt-state-card`                                                              | 空态、加载、错误和信息反馈；支持命名 icon/actions slots                               |
| `gt-tooltip`、`gt-dialog`、`gt-drawer`                                                         | body-level 浮层；以 `open` 控制状态，Dialog/Drawer 用 `gt-open-change` 通知关闭原因   |
| `gt-select`、`gt-menu`、`gt-menu-item`、`gt-menu-divider`、`gt-disclosure`、`gt-popup-surface` | 下拉选择、菜单项、分组分隔、折叠和通用浮层；面板通过共享 overlay layer 渲染到 body    |
| `gt-date-picker`、`gt-time-picker`、`gt-date-time-picker`                                      | 日期、时间和组合选择；支持清除、分钟步长、SQL/时间戳格式与 body-level 日历/时间面板   |

其余共享元素包括 Range/SliderField、Scrollbar、PanelHeader/Toolbar/SettingRow、TagChip/Link、FileIcon/FileInput、ColorPicker、SuggestInput/FontPicker、Tree/TreeNodeItem 和 TransferBox。

使用 `--gt-*` token 而不是复制宿主 SCSS。Token 同时包含浅色和深色主题，组件在 Shadow DOM 中继承这些变量。元素实现、键盘无障碍、焦点管理和浮层清理由 Stencil core 负责；桌面 Vue wrappers 只映射 `v-model`、slots、事件与 `focus/select` 等 API，不接管视觉与浮层。

## 5. Runtime SDK

宿主 preload 将 `pluginAPI` 注入插件页面的 `window`。`@guyantools/plugin-sdk` 提供 `PluginRuntimeApi` 类型和 `createPluginApi` 工厂；插件业务代码使用注入的 `window.pluginAPI`：

```ts
import type { PluginRuntimeApi } from '@guyantools/plugin-sdk';

declare global {
  interface Window {
    pluginAPI: PluginRuntimeApi;
  }
}

const context = await window.pluginAPI.getContext();
const theme = await window.pluginAPI.ui.getTheme();
const stopListening = window.pluginAPI.ui.onThemeChanged((nextTheme) => {
  document.documentElement.dataset.theme = nextTheme.mode;
});

await window.pluginAPI.commands.register('example.media-tool.resolve', async (payload) => {
  return { accepted: true, payload };
});
```

`commands.register` 只登记当前 UI/Worker runtime 的本地 handler。宿主命令执行会校验插件命名空间，转发到活动 runtime，并在 10 秒内返回结果或结构化错误；runtime 停止、插件禁用和卸载时注册自动失效。第三方 Worker 在 sandboxed WebContentsView 中加载 `worker.html`，通过受控 preload 获得同一套 SDK 和 Job 事件桥；宿主内置 worker 的 UtilityProcess 不属于第三方插件运行时契约。

| SDK 范畴               | 方法/能力                                                                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 上下文                 | `getContext`、`workspace.getCurrent`、`data.getCapabilities`                                                                                                              |
| 本地状态               | `storage.get/set`，按插件 ID 隔离                                                                                                                                         |
| UI 与导航              | `ui.getPages`、`ui.getTheme`、`ui.onThemeChanged`、`navigation.openRoute`                                                                                                 |
| 命令与系统             | `commands.execute`、`commands.register`、`system.getCapabilities`、`system.showNotification`、`system.openExternal`（仅 HTTPS）                                           |
| 可观测性               | `logger.info/error`，敏感字段会被宿主脱敏                                                                                                                                 |
| 网络                   | `network.fetch`，只允许 HTTP(S)，可配置超时、最大响应和重定向                                                                                                             |
| 文件                   | `files.createDataGrant`、`pickDirectoryGrant`、`read/write/revoke`                                                                                                        |
| 下载与任务             | `downloads.direct`，以及 `jobs.create/list/get/update/cancel/retry/onEvent`；Job 终态会释放插件并发配额                                                                   |
| 媒体                   | `media.probe/transcode/preview/writeTags`                                                                                                                                 |
| 本机模型（仅内置插件） | `models.listPython/installMiniforge/createEnvironment/checkDependencies/installDependencies/pickFile/startInference/cancel`，见 [模型插件运行](./MODEL_PLUGIN_RUNTIME.md) |
| 密钥                   | `secrets.get/set/delete`，按插件隔离                                                                                                                                      |

文件 API 必须先获得 FileGrant。grant 绑定插件、目录、访问模式、最大字节数和有效期；不能借由相对路径逃逸到授权目录外。

## 6. 权限模型

所有能力都必须在 manifest 的 `permissions` 中声明，并在 Marketplace 安装时由用户批准。sandboxed 插件可申请以下权限：

插件需要在 manifest 中声明 `system.notifications`，并经用户批准后调用 `system.showNotification({ type, size, tone, title, message, duration })`。宿主会把消息送入统一应用通知窗口，并按插件运行时权限校验；通知调用失败不会替插件吞掉业务错误，插件应保留页面内的诊断信息。

| 分类          | 权限                                                                                              |
| ------------- | ------------------------------------------------------------------------------------------------- |
| 工作区与数据  | `workspace.read`、`data.user.read`、`data.project.read`、`data.settings.read`                     |
| 私有状态与 UI | `storage.self`、`navigation.open`、`ui.contribute`、`commands.execute`                            |
| 系统交互      | `system.dialog`、`system.clipboard`、`system.notifications`、`system.shortcuts`、`background.run` |
| 网络与文件    | `network.fetch`、`network.unrestricted`（单独批准后可访问任意 HTTP(S) 地址）、`downloads.manage`、`jobs.manage`、`files.read`、`files.write` |
| 媒体与工具    | `tools.ffmpeg`、`media.preview`、`media.transcode`、`media.tag`                                   |
| 本机模型      | `models.execute`；首期仅内置插件可实际调用，本机代码执行权限需要明确确认                          |
| 安全与日志    | `secrets.self`、`observability.logs`                                                              |

`trusted` 插件在上述基础上才可申请 `data.project.write` 和 `data.settings.write`。权限声明不等于绕过运行时校验：调用仍按 sender、插件归属、grant 和 manifest 权限逐项验证。

模型插件还必须在 manifest 中声明 `modelRuntime` 的 Python 入口和依赖组。普通第三方插件即使声明并获批 `models.execute`，宿主也会拒绝执行；官方签名插件需要先建立固定发布者公钥信任根。

## 7. 本地热加载开发

`pnpm run dev` 启动插件自己的 Vite Server，固定监听 `127.0.0.1`。开发态桌面启动不再编译插件；CLI 识别 Vite 实际端口后创建：

```text
.guyantools/plugin.dev.json
```

其中包含插件 ID、loopback UI/Worker URL 和随机 session token。桌面端的 DevChannel 首选 Windows named pipe，必要时回退到带 token 校验的 loopback HTTP；只接受活动 DevSession 的 `127.0.0.1:<port>` URL。CLI 监听源码变化，重新构建后通过 DevChannel 重新连接活动 Worker；停止 CLI、连接失败或窗口关闭会清理 session。未连接开发会话时，运行时使用当前已注册的静态入口；打包桌面端始终使用 `resources/` 中的插件产物。

在桌面端“插件”页面的已安装插件区域选择本地 checkout 后，可连接、重连或停止 DevSession。Marketplace 记录不会自动被当作本地开发目录。

## 8. 构建、打包与发布

`build` 使用 `@guyantools/plugin-vite` 编译共享池 Worker，输出 `dist/worker.js`、`dist/worker.bundle.json`、声明的资源和生产清单。Rust 原生窗口单独使用 Cargo 构建。工作区的发布批次和安装步骤见[插件市场发布与安装](./plugin-development/MARKETPLACE.md)。

`pack` 会校验并构建，将运行文件、清单、声明的包内程序或原生核心、可选说明和许可证写入 ZIP，输出包与清单的 SHA-256 及 `catalog-entry.json`。设置 `GUYANTOOLS_PLUGIN_SIGNING_KEY` 后同时生成分离签名。不要提交 ZIP、`dist/`、`.vite/` 或 `node_modules`。

发布配置示例：

```json
{
  "repository": "https://github.com/example/example-media-tool",
  "marketplace": "sakurapole",
  "catalogMode": "pull-request",
  "releaseAsset": true,
  "catalogRepository": "Sakurapole/guyantools-plugin-marketplace",
  "catalogBranch": "main"
}
```

流程如下：

1. 先运行 `pnpm run publish -- --dry-run` 检查 tag、Release 和 catalog 命令。
2. 真实发布要求 `GH_TOKEN`，或有效的 `gh auth status` 登录会话。
3. CLI 读取目录并检查目标市场和版本，再推送只含生产文件的标签，按配置创建 GitHub Release。
4. 签名市场需要开启 `releaseAsset` 并提供插件签名密钥。`pull-request` 只提交 `submissions/<id>-<version>.json` 供维护者审查，未签名市场仍可直接提交目录差异。
5. `direct` 还必须设置 `allowDirectPublish: true`，并且 `gh api` 返回目录仓库的写权限。更新已签名目录需要持有对应目录私钥。

传入 `--no-push` 时，CLI 只创建本地 tag 和 zip，不创建 Release、不提交 Marketplace，也不创建 PR。

## 9. 安全边界与不支持事项

- 第三方插件保持 `sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`、`webSecurity: true`；第三方代码不会进入 Node UtilityProcess。
- 插件不能运行任意 shell 命令，不能直接访问宿主数据库、Electron API、Node 模块或其他插件数据。
- 宿主只提供通用原语。站点专用 URL 解析、下载策略、媒体规则和业务匹配必须实现于插件自己的 UI/Worker。
- Marketplace 条目必须使用 HTTPS 仓库、固定 ref 和 `resolvedCommit`；安装时会与真实 manifest 的 ID、版本、权限和 capabilities 比对。
- Vite 热加载 URL 只在显式本地 DevSession 内有效，生产 manifest 不能携带开发 URL。

## 10. 验收清单

发布前至少确认：

```powershell
pnpm run validate
pnpm run build
pnpm run pack
pnpm run publish -- --dry-run
```

并检查 manifest 权限最小化、`capabilities` 与实际功能一致、UI 不包含 Electron/Node 直接访问、文件操作都使用 FileGrant，以及生产包没有开发 session 信息。

## 11. 第三方包内 EXE：用户确认后的受控 broker

第三方 Windows 工具包安装、更新和回退前由主进程核对 Worker、清单与包内 EXE 的摘要并弹出系统警告。用户拒绝则不启用该版本；实际启动 EXE 还需在权限页手动勾选 process.execute，该项默认不选。EXE 不在 JS 沙箱中，以当前用户身份运行，可能访问系统资源。

普通第三方插件仍保持 trustLevel: sandboxed，只能通过 api.process.run 调用 manifest 的 bundledProcesses，不能传入任意路径、shell、cwd 或 env。宿主在独立于普通 L1 审核组的用户确认域中重新验证 exe SHA-256，停用、撤权、页面卸载和退出时停止直接子进程。

完整契约见 [第三方可执行插件与 NCM 转换器规格](../superpowers/specs/2026-12-18-third-party-executable-plugin-and-ncm-converter.md)。
