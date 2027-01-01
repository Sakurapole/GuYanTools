# 桌面端插件开发完整指南

> 本指南面向 GuYanTools 桌面端第三方插件开发者，适用平台 1.2.0、manifest schema 1.1、Plugin API 1.0.0、执行协议 1 和 Remote UI v1。请以插件平台权限对话框和当前 SDK 契约为准。

## 1. 插件运行模型

开发 Rust 插件可直接打开应用内的“Rust 原生插件”章节。独立的 [Rust 原生插件开发指南](RUST.md) 覆盖 CLI、Slint / GPUI / wgpu、窗口握手、权限、托盘、热更新和 Git 发行。原生窗口使用 `native-ui` 和 `ui.native-window`，以当前用户身份运行，安装时需单独确认。

以下架构图保留旧版视图和传输关系，不能作为当前执行准入依据。

![GuYanTools 桌面端插件架构，展示宿主界面、插件沙箱与主进程之间的调用和事件流](./plugin-system-architecture.svg)

[查看矢量原图](./plugin-system-architecture.svg) · [编辑 draw.io 源文件](./plugin-system-architecture.drawio)

第三方 Web 插件声明 `trustLevel: 'sandboxed'`。当前宿主只对获平台准入的 pooled 模块开放共享执行路径。页面和交互卡片通过 Remote UI 传递节点与事件；宿主绘制界面，Worker 处理业务。插件不能直接访问 Node、Electron、宿主数据库或任意 shell。

安装第三方 Worker 时，宿主显示来源、版本和摘要。默认使用 QuickJS 受限运行，接受高风险后可使用完整 Worker 环境。安装方式和 API 权限分别确认。详见[插件开发流程](DEVELOPMENT.md#谁能执行-worker)。

首页卡片统一在 `contributes.widgets` 声明，支持固定尺寸和响应式布局。按交互需求选择 `render`：

| 模式                     | 适合场景                          | 执行与绘制                                                                                       |
| ------------------------ | --------------------------------- | ------------------------------------------------------------------------------------------------ |
| `declarative`（默认）    | 指标、列表、进度和少量按钮        | 宿主调用命令获取 `PluginWidgetView` 并绘制，不填 `entry`。                                       |
| `remote`（Remote UI v1） | 自定义布局、表单、连续调节        | 插件 Worker 执行 Vue 组件，首页按校验后的节点树和补丁绘制，事件回传 Worker。每张卡片不另开视图。 |
| `custom`                 | 依赖完整浏览器 DOM 的旧 HTML 卡片 | 只用于识别旧包。默认关闭专属视图，pooled 清单不接受该模式。                                      |

注册时宿主校验清单和入口，启用时登记贡献。pooled 省略 `activationEvents` 时默认按 `onCommand`、`onWidgetVisible`、`onPage` 和 `onEvent` 激活，不自动启动。显式触发器替换默认集合。停用、撤权或切换工作区后，不要再使用旧代次的句柄或回包。

带有普通页面的插件也支持「插件设置 → 随应用启动打开窗口」，默认关闭。开启后，宿主会在启动时为已启用且已授权界面贡献的插件打开主窗口标签页，优先选择 `main` 页面，其次选择首个可独立打开的页面。安全模式不打开这些标签页。

可信内置插件的独立工具窗口和桌面挂件默认不会随应用打开。启用后可在插件详情的「详情说明」中点击「打开窗口」。如需自动打开，请在该插件的「插件设置」中开启「随应用启动打开窗口」。宿主按插件保存这个选择，只有已启用且获得原生窗口授权的插件才会自动打开。正常关闭窗口会保留插件的启用状态。截图浮层仍由截图操作触发。

## 2. 开发环境与快速开始

仓库内模板使用 pnpm workspace。构建 SDK 和工具链后，以 `examples/hello-plugin` 为最小完整项目：

```powershell
pnpm install
pnpm --dir packages/plugin-sdk run build
pnpm --dir packages/plugin-vite run build
pnpm --dir packages/plugin-cli run build
pnpm --dir examples/hello-plugin exec vue-tsc --noEmit
pnpm --dir examples/hello-plugin run test
pnpm --dir examples/hello-plugin run build
pnpm --dir examples/hello-plugin run validate
```

测试在临时目录完成。真实宿主上须先确认该来源和 Worker 摘要获准，再注册项目根目录、核对权限并打开页面。本仓库 `examples/` 下创建的项目自动使用 `workspace:*`。复制到独立仓库时需换成可获取的版本或路径。新建独立项目时模板保留版本号。

## 3. 项目结构

```text
my-plugin/
├── guyantools.plugin.json  # 身份、入口、权限、贡献声明
├── package.json             # Vue/React、SDK、CLI 和构建脚本
├── tsconfig.json            # 插件类型检查配置
├── src/
│   ├── ui/                  # 可选 Remote UI 页面
│   └── worker.ts            # 导出 activate
├── widgets/                 # 可选交互卡片模块
└── dist/
    ├── worker.js            # 唯一可执行 ES 模块
    ├── worker.bundle.json   # 卡片映射、Worker 与资源摘要
    └── assets/              # 可选包内资源
```

`worker` 和 `hybrid` 均可声明 Remote UI 页面。pooled 模式不使用 `entry.ui`、HTML bootstrap 或 UtilityProcess。旧包仍可解析，但不能把 `worker.html` 改名为 JS 迁移。

## 4. Manifest

Manifest 至少声明唯一插件 ID、名称、版本、宿主/API 兼容范围、信任级别、runtime、入口、权限、capabilities 和 contributes。`permissions` 请求宿主原语；`capabilities` 声明插件对外提供的业务操作；`contributes` 决定宿主入口。三者不可互相替代。

```json
{
  "schemaVersion": "1.1",
  "id": "com.example.hello",
  "name": "hello",
  "displayName": "Hello",
  "version": "1.0.0",
  "description": "示例插件",
  "pluginApiVersion": "1.0.0",
  "uiApiVersion": "1.0.0",
  "hostVersionRange": ">=1.2.0",
  "trustLevel": "sandboxed",
  "runtime": "worker",
  "workerRuntime": "pooled",
  "executionApiVersion": 1,
  "ui": { "theme": "guyantools", "components": "@guyantools/plugin-ui" },
  "entry": { "worker": "dist/worker.js" },
  "permissions": ["ui.contribute", "storage.self", "commands.execute"],
  "capabilities": [],
  "contributes": {
    "pages": [{ "id": "main", "title": "Hello" }],
    "commands": [{ "id": "com.example.hello.greet", "title": "问候" }]
  }
}
```

入口必须是插件目录内的相对常规文件；越界路径、绝对路径和符号链接逃逸会被拒绝。版本不兼容或声明未知权限时插件不能启用。

## 5. UI、主题与组件

页面 ID `main` 对应 `registerRemoteWidgets` 中的 `page:main` 加载器。组件使用 [Remote UI 支持的节点、属性与事件](API_REFERENCE.md)，不要在 Worker 内调用浏览器 DOM、挂载 Web Components 或访问宿主 Shadow DOM。把 CSS 作为模块字符串返回；API 通过参数传递，组件订阅在卸载时清理。

插件主题从宿主 `ui.getTheme()` 获取，并可用 `ui.onThemeChanged()` 订阅浅色/深色切换。页面应适配宿主主题变量、窗口尺寸和窄布局。

## 6. Worker、命令与任务

命令 ID 要以插件 ID 为命名空间前缀，并在 Manifest 的 `contributes.commands` 中声明。Worker 注册 handler，UI 通过 `commands.execute()` 发送 payload 并处理返回值。在 `activate` 内完成注册和就绪握手。下例的页面工厂与 [Hello 的实现](../../../examples/hello-plugin/src/ui/main.ts) 形状相同；页面调用的命令 ID 必须与项目清单一致。

```ts
import type { PooledPluginActivation } from '@guyantools/plugin-sdk';
import { registerRemoteWidgets } from '@guyantools/plugin-sdk/vue';

export const activate: PooledPluginActivation = async (api, context, signal) => {
  if (signal.aborted) return;
  if (context.permissions.includes('commands.execute')) {
    await api.commands.register('com.example.hello.greet', () => ({ message: '你好！' }));
  }
  if (signal.aborted) return;
  const stop = registerRemoteWidgets(api, {
    'page:main': async () => (await import('./ui/main')).createPage(api),
  });
  signal.addEventListener('abort', stop, { once: true });
  await api.lifecycle.ready();
};
```

长时间工作可用 `jobs.create/list/get/update/cancel/retry/onEvent` 管理插件自己的任务。需要在用户关闭页面、禁用插件或取消任务时正确停止工作并移除事件订阅。后台 schedule 贡献需同时声明并获得 `background.run` 与 `commands.execute`。

## 7. 宿主 SDK API 与权限

以下方法均通过 `activate` 收到的 `api` 调用。使用 API 前同时在 Manifest 声明权限，并由用户审批；每个 IPC 路由还会再次检查插件身份和批准权限。

| API                                     | 示例用途                              | 权限                                           |
| --------------------------------------- | ------------------------------------- | ---------------------------------------------- |
| `getContext()`                          | 读取插件 ID、页面、runtime 和批准权限 | runtime context                                |
| `storage.get/set()`                     | 插件自己的配置和状态                  | `storage.self`                                 |
| `workspace.getCurrent()`                | 当前工作区公开摘要                    | `workspace.read`                               |
| `commands.register/execute()`           | Worker 命令注册与 UI 调用             | `commands.execute`                             |
| `ui.getPages/getTheme/onThemeChanged()` | 查询页面和主题                        | UI context                                     |
| `network.fetch()`                       | 受控 HTTP(S) 请求                     | `network.fetch`                                |
| `files.*`                               | 用户选择或授权范围内读写文件          | `files.read` / `files.write` / `system.dialog` |
| `downloads.direct()`                    | 下载到指定 FileGrant                  | `downloads.manage`                             |
| `jobs.*`                                | 管理插件自己的异步任务                | `jobs.manage`                                  |
| `media.createPlayer()`                  | 宿主播放会话，按音源另查授权          | `media.playback`                               |
| `media.*`                               | 媒体探测、转码、预览、标签            | 对应 `media.*` 权限                            |
| `secrets.*`                             | 插件私有凭据                          | `secrets.self`                                 |
| `system.showNotification()`             | 系统或应用通知                        | `system.notifications`                         |
| `system.getResourceUsage()`             | 整机 CPU 和物理内存使用率             | `system.metrics.read`，需单独勾选                |
| `logger.info/error()`                   | 受配额限制的诊断信息                  | `observability.logs`                           |
| `capabilities.*`                        | 注册/发现/调用声明的业务能力          | Manifest capability 与依赖                     |
| `android.*`                             | Android 设备、会话、Fastboot          | 对应 `android.*` 权限                          |

网络 API 默认访问公网 HTTP(S) 并遵循宿主白名单。下载器等插件可声明 `network.unrestricted`，用户单独授权后即可访问任意 HTTP(S) 地址，包括本机、局域网和代理合成地址。宿主继续限制响应大小、超时、重定向次数和并发。文件 API 通过 FileGrant 绑定插件身份、目录、读写模式、有效期和大小。

卸载时选择「保留设置和私有数据，供重装后使用」，重装同一 Manifest ID 的插件后，可以继续读取原有的私有存储和设置。重装后的 API 调用仍需相应的权限审批。

SDK 中还存在模型、原生窗口以及数据写入能力，但不代表外部插件可用。模型执行服务会检查安装来源为 builtin；原生窗口需要宿主对可信内置插件显式授权；部分数据写权限仅限 builtin。不要只根据 TypeScript 接口推断第三方权限。

## 8. 页面和系统贡献点

Manifest 可声明 pages、widgets、desktopWidgets、commands、menus、shortcuts、backgroundTasks、knowledgeEditors、extensions、events、quickLaunch 和 aiTools。宿主负责将声明聚合到对应应用入口，并通过路由/命令 router 分发。菜单、快捷键应引用已声明 command。启用状态、权限、路由和运行时失败由插件平台管理。

插件可以声明 `capabilities`（例如 transformer、importer 或 metadata provider）、operation 和可匹配的 host、scheme、MIME。提供方需在运行时注册 handler；消费插件必须声明 capability dependency。capability 是插件间业务 API，并不会增加宿主权限。

### 8.1 首页卡片

在 `guyantools.plugin.json` 的 `contributes.widgets` 中声明卡片，每张卡片在同一个插件内使用唯一的 `id`。启用插件后，右键首页空白处，选择「新建组件 → 类型 → 插件卡片」，再选择插件和首页卡片。可多次添加同一张卡片，每个实例有独立的 `instanceId`。

以下片段适用于 ID 为 `demo.tools` 的插件。

```json
{
  "permissions": ["ui.contribute", "commands.execute", "storage.self"],
  "contributes": {
    "commands": [
      { "id": "demo.tools.read", "title": "读取进度" },
      { "id": "demo.tools.start", "title": "开始任务" }
    ],
    "widgets": [
      {
        "id": "progress",
        "target": "home",
        "title": "当前进度",
        "layout": "responsive",
        "size": { "colSpan": 4, "rowSpan": 2 },
        "responsiveSizes": { "narrow": { "colSpan": 2, "rowSpan": 2 } },
        "dataCommandId": "demo.tools.read"
      },
      {
        "id": "start",
        "target": "home",
        "title": "快捷任务",
        "layout": "fixed",
        "size": { "colSpan": 3, "rowSpan": 2 },
        "actionId": "demo.tools.start",
        "actionLabel": "开始"
      }
    ]
  }
}
```

- `target` 默认值为 `home`。只有已启用且已获批 `ui.contribute` 的插件可以提供首页卡片。使用命令还需要 `commands.execute`，并在本插件的 `contributes.commands` 中声明对应 ID。
- `layout: "fixed"` 必须声明 `size`。列数和行数均为 1 到 12 的整数。卡片在所有窗口宽度下占用相同的格数，编辑器锁定尺寸。
- `layout` 默认值为 `responsive`。首页依据窗口宽度选择 `narrow`（≤1024 px）、`standard`（1025–1599 px）或 `wide`（≥1600 px）。未配置的断点回退到 `size` 或 4 × 2。两种尺寸字段都省略时，依次采用 2 × 2、4 × 2、4 × 3。用户可以在组件编辑器中逐个调整。
- `dataCommandId` 用于读取数据，可能在挂载、尺寸改变、插件贡献变化或手动刷新时重复执行。请将写入、下载等有副作用的操作放在 `actionId` 对应的命令中，该命令仅在用户按下按钮时执行。若同时设置两个命令，操作成功后重新读取数据。预览不会调用命令。
- 单操作的声明式首页卡片可以填写 `actionIconPath`，提供 24 × 24 坐标系中的 SVG 路径 `d`。宿主将图标按钮和下方的 `actionLabel` 居中显示，省略 `actionLabel` 时使用卡片标题。必须声明 `actionId`，且不得同时声明 `dataCommandId`、`actions`、`pageId` 或 `windowId`。卡片编辑仍可通过右键菜单打开。

建议在 Worker 启动时注册命令，以便插件页面关闭时也能使用卡片。SDK 导出 `PluginWidgetContribution`、`PluginWidgetContext` 和 `PluginWidgetView`。命令收到 `{ widgetId, instanceId, colSpan, rowSpan, trigger }`，其中 `trigger` 为 `load` 或 `action`。

```ts
import type { PluginWidgetView } from '@guyantools/plugin-sdk';

await api.commands.register('demo.tools.read', async () => {
  const progress = Number((await api.storage.get('progress')) ?? 0);
  return { value: progress + '%', progress, message: '任务进度' } satisfies PluginWidgetView;
});
```

宿主渲染纯文本、数值、百分比进度条和最多 12 行 `rows: [{ label, value }]`。命令不能向首页注入 HTML 或脚本。首页保存插件 ID、卡片 ID 和布局信息，停用或卸载插件后保留占位。重新启用同一插件和卡片后，首页自动恢复显示。完整实现见 `examples/hello-plugin`。

### 8.2 自定义卡片与 Remote UI

**新建 Vue 交互卡片**。使用 `--remote-widget` 模板，宿主平台范围设为 `>=1.2.0`，申请 `ui.contribute`。下面是 `contributes.widgets` 数组中的一项：

```json
{
  "id": "counter",
  "title": "计数器",
  "target": "home",
  "render": "remote",
  "remoteUiVersion": 1,
  "entry": "dist/widgets/counter.js"
}
```

显式填写 `target: "home"`。pooled 的卡片入口是逻辑键，不需要对应的物理 JS 文件。不要同时填写 `dataCommandId`、`actionId`、`actionLabel` 或 `actions`。只有 `remote` 使用 `remoteUiVersion`。

1. 按[工具指南](TOOLING.md)创建 Vue 计数器。查看 [Worker 注册表](../../../packages/plugin-cli/src/templates/remote-widget/src/worker.ts)：先按 `counter` 注册动态导入，再显式调用 `api.lifecycle.ready()`。
2. [卡片模块](../../../packages/plugin-cli/src/templates/remote-widget/widgets/counter.ts)默认导出 [Counter.vue](../../../packages/plugin-cli/src/templates/remote-widget/widgets/Counter.vue)，另用 `css` 导出样式。组件内的 `ref` 保存点击次数。需要根据尺寸切换布局时，在 `setup()` 中调用 [useWidget()](API_REFERENCE.md)。
3. 先做离线 Mock。仅在匹配执行策略的宿主上注册、批准权限并启用，按第 8.1 节添加两张卡片。点击其中一张，只有该实例的计数应改变。宿主内置音乐的架构见[音乐内置化文档](../music/README.md)。

**旧版 HTML 卡片迁移**。保留 `id`、`pageId` 和布局。只有命令按钮和数字时用声明式卡片，多个按钮使用 `actions` 数组，每项包含 `id`、`label`、`commandId`。自定义布局则迁移为上述 Remote UI 模块。`custom` 的实例视图不会作为失败时的回退路径。

### 8.3 命令、激活与扩展位置

把供用户直接操作的命令标为 `public`，卡片数据读取用 `widget`，仅本插件运行时使用的命令用 `internal`。后台事件使用 `background`，右键菜单专用操作使用 `context`。用 `keywords`、`arguments`、`resultType`、`timeoutMs`、`cancellable` 和 `idempotent` 说明输入输出和执行约束。旧清单可继续使用原有命令。自动化需要显式 `automation`。

`activationEvents` 可填写 `onStartup`、`onCommand`、`onPage`、`onEvent`、`onWidgetVisible`，也可按名称限定，例如 `onWidgetVisible:player`。`idleTimeoutMs` 控制空闲期限。对常驻插件，`keepAlive` 需要同时申请 `background.resident` 并获用户批准。调试面板提供当前运行状态、资源指标和休眠操作。

原生 UI 插件如果支持应用启动后运行，应显式声明 `activationEvents: ["onStartup"]`。用户在插件设置中打开“应用启动后运行插件”后，宿主只启动该插件运行时，不会自动打开设置窗口。`openWindowOnStartup` 仍只负责窗口或页面打开，两者分别保存。

`contributes.extensions` 支持 toolbar、statusbar、sidebar.left、sidebar.right、tray、settings、file.preview、knowledge.toolbar、notification、home、quick-launch。每个入口绑定同插件的命令 ID。`when` 使用受限字段，例如 `resource.kind == 'image'`。菜单输入需用户明确同意。文件以只读临时授权交付。快速启动的 `quickLaunch` 声明匹配规则和可选动态查询，用户选择后才交付输入。

### 8.4 自动化、治理和恢复

在插件平台的工作流页面创建或导入定义。`examples/workflows` 中的三份示例需要对应的提供者，默认停用。每个工作区独立保存定义和执行记录。写入节点须指定目标和冲突策略，并经过用户确认。`contributes.aiTools` 只接受显式绑定的自动化命令，用户需在插件面板授权并在对应对话中选中工具。切换工作区或停用插件后清除授权。

插件市场提供发布渠道、版本锁定、更新检查、签名来源、评价与反馈。用户可在插件管理中导出、导入、重置自身设置和存储。使用 `--plugin-safe-mode` 启动应用可临时跳过第三方插件。退出后正常启动会恢复之前的启用状态。

开发和诊断见 [工具链指南](TOOLING.md)，接口和权限见 [API 参考](API_REFERENCE.md)。

## 9. 安全与隐私

- 隔离策略由平台设置，清单不能自选执行域、声明可信签名或自行提升到 L1。
- 不访问 Electron、Node、宿主数据库、绝对路径或任意系统命令。
- 不把 Cookie、token、完整密钥或用户文件内容写入日志。
- 不直接用浏览器 `fetch` 绕过 network service；文件通过 FileGrant。只读选择目录可使用 `files.pickDirectoryGrant('read')`，申请 `system.dialog` 和 `files.read`，具体调用见「API 参考 → 文件授权」。
- 最小化请求权限；marketplace 更新新增权限需要重新让用户审阅。
- 公网请求需要处理超时、限流、无网络和非 2xx 状态。

市场发布需要 HTTPS 和固定的提交。Release ZIP 还需要与生产清单、包摘要和签名一致。版本升级会保留既有版本供用户选择。具体步骤见[插件市场发布与安装](./MARKETPLACE.md)。

## 10. 本地调试

`pnpm run dev` 为 pooled 模块生成带源码映射的预览，写入 `.guyantools/plugin.dev.json`。开发服务只监听回环地址，不授予生产权限；修改后需重启预览。生产清单不可携带开发 URL 或令牌。

排错顺序：先核对清单与打包结果，再核对宿主的准入策略和 API 授权，最后检查触发器、就绪握手及会话错误。`ISOLATION_UNAVAILABLE` 不是网络或媒体权限不足的提示。不要通过打开旧视图或增加权限来消除它。

## 11. 构建、校验、打包与发布

```powershell
pnpm run build
pnpm run validate
pnpm run pack
pnpm run publish -- --dry-run
```

`validate` 检查 Manifest、入口和声明；`build` 为 pooled 生成单模块和资源索引；`pack` 输出发行包、SHA-256 和 catalog entry。确认压缩包不含 `node_modules`、绝对路径、session token 或开发配置。发布流程使用当前 CLI 支持的签名/catalog 策略；direct publish 需要显式打开配置并确认仓库权限。

## 12. 当前支持边界

旧 HTML 专属视图默认关闭。Flutter 插件、第三方 Node 原生模块、第三方 UtilityProcess 和任意 shell 的支持范围见[开发流程](DEVELOPMENT.md)。

## 13. 示例与复测

- [链接解析下载器](LINK_DOWNLOADER.md) 演示了 Windows 下的 Remote UI、浏览器链接命令和 `nativeCore` 如何共享一个下载会话。[构建与上游更新](../../../examples/link-downloader/README.md) 包括锁定版本、候选包验证和本地 ZIP 安装。
- [Hello Plugin](../../../examples/hello-plugin/README.md)：`page:main` 与两张声明式卡片复用命令和私有存储。离线测试覆盖工作区摘要、网络失败后重试及卸载；桌面示例源码浏览不等于真实页面预览已验收。
- [音乐内置化](../music/README.md)：宿主负责播放器、队列、音频分析和视觉器，网易云通过音源插件接入。
- [任务面板](../../../examples/remote-dashboard/guyantools.plugin.json)：检查清单是否仍使用 `browser` 和 HTML Worker。旧版只作协议参考，不是 pooled 准入示例。

## 独立窗口

插件可以使用 contributes.windows 注册由页面驱动的独立窗口。窗口必须绑定一个已声明的 contributes.pages 页面，并申请 ui.contribute 权限。

    {
      "contributes": {
        "pages": [{ "id": "main", "title": "播放器", "openMode": "both" }],
        "windows": [{
          "id": "player",
          "title": "播放器",
          "pageId": "main",
          "width": 1120,
          "height": 760,
          "minWidth": 720,
          "minHeight": 520
        }],
        "widgets": [{
          "id": "player-card",
          "title": "播放器",
          "windowId": "player",
          "render": "remote",
          "remoteUiVersion": 1,
          "entry": "dist/widgets/player.js"
        }]
      }
    }

页面 openMode 可声明为 main（仅主窗口）、window（仅独立窗口）或 both（两者都允许）。both 页面可在插件设置中选择默认打开方式；首页卡片还可以用 windowId 和卡片打开方式单独覆盖全局设置。快速启动会按全局设置打开页面，已注册的独立窗口结果仍可直接打开或聚焦。

启用插件后，顶栏的「插件」菜单会自动列出已注册的页面，无需额外声明菜单命令。仅支持一种打开方式的页面可直接点击。支持两种方式的页面在一级菜单中只出现一次，悬停或点击后可在二级菜单中选择「在主应用中打开」或「在独立窗口中打开」，不改变默认设置。分栏图标表示主应用页面，右上箭头图标表示独立窗口。
