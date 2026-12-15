# 桌面端插件开发完整指南

> 本指南面向 GuYanTools 桌面端第三方插件开发者，适用 manifest schema 1.1、Plugin API 1.0.0。请以插件平台权限对话框和当前 SDK 契约为准。

## 1. 插件运行模型

插件由 `guyantools.plugin.json`、一个 UI 页面和可选的 sandbox Worker 构成。普通第三方插件必须声明 `trustLevel: "sandboxed"`，可选择 `ui`、`worker` 或 `hybrid` runtime。UI 和 Worker 使用隔离的 Electron WebContentsView，通过 preload 暴露的 `window.pluginAPI` 调用宿主；不得直接使用 Node、Electron、宿主数据库或任意 shell。

宿主安装时解析 Manifest、检查 host/plugin API 版本和相对入口；权限默认不批准。用户逐项授权后才可以启用。启用时宿主注册命令、capability、页面等贡献并启动 Worker；停用或卸载会清理对应运行时和注册项。

## 2. 开发环境与快速开始

仓库内模板使用 pnpm workspace。构建 SDK/组件库后，以 `examples/hello-plugin` 为最小完整项目：

```powershell
pnpm install
pnpm --dir packages/plugin-cli run build
pnpm run build:ui-vue
pnpm --dir examples/hello-plugin run build
pnpm --dir examples/hello-plugin run validate
```

在插件平台选择本地目录并注册项目，检查权限后确认，再启用并打开插件页面。独立仓库使用 CLI 模板时，需将 `workspace:*` 版本替换为实际可用的包版本。

## 3. 项目结构

```text
my-plugin/
├── guyan-tools.plugin.json  # 身份、入口、权限、贡献声明
├── package.json             # Vue/React、SDK、CLI 和构建脚本
├── index.html               # sandbox UI HTML 入口
├── src/
│   ├── ui/                  # 页面与交互
│   └── worker.ts            # 可选沙箱后台命令
└── dist/                    # CLI 生成的运行入口，不提交源码仓库
```

构建会产生 `dist/index.html`，hybrid 插件还会产生 `dist/worker.html` 和 bootstrap 文件。第三方 Worker 入口必须为 HTML，不能把裸 JS 或 UtilityProcess 作为第三方 worker runtime。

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
  "hostVersionRange": ">=1.1.0",
  "trustLevel": "sandboxed",
  "runtime": "hybrid",
  "ui": { "theme": "guyantools", "components": "@guyantools/plugin-ui" },
  "entry": { "ui": "dist/index.html", "worker": "dist/worker.html" },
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

页面可使用 Vue、React 或原生 Custom Elements。仓库提供 `@guyantools/plugin-ui` 的 Web Components/Vue/React bindings，以及旧桌面 Vue wrapper。通过初始化函数注册组件，引用共享 tokens；只依赖公开 properties、events、parts 和 slots，不穿透 Shadow DOM 访问宿主私有样式。

插件主题从宿主 `ui.getTheme()` 获取，并可用 `ui.onThemeChanged()` 订阅浅色/深色切换。页面应适配宿主主题变量、窗口尺寸和窄布局。

## 6. Worker、命令与任务

命令 ID 要以插件 ID 为命名空间前缀，并在 Manifest 的 `contributes.commands` 中声明。Worker 注册 handler，UI 通过 `commands.execute()` 发送 payload 并处理返回值。打包 bootstrap 在 handler 初始化后完成 Worker ready 握手。

```ts
// src/worker.ts
await window.pluginAPI!.commands.register('com.example.hello.greet', (payload) => ({
  message: `你好，${String((payload as { name?: string })?.name ?? '开发者')}`,
}));
```

长时间工作可用 `jobs.create/list/get/update/cancel/retry/onEvent` 管理插件自己的任务。需要在用户关闭页面、禁用插件或取消任务时正确停止工作并移除事件订阅。后台 schedule 贡献需同时声明并获得 `background.run` 与 `commands.execute`。

## 7. 宿主 SDK API 与权限

`window.pluginAPI` 是唯一插件到宿主的调用面。使用 API 前同时在 Manifest 声明权限，并由用户审批；每个 IPC 路由还会再次检查插件身份和批准权限。

| API | 示例用途 | 权限 |
| --- | --- | --- |
| `getContext()` | 读取插件 ID、页面、runtime 和批准权限 | runtime context |
| `storage.get/set()` | 插件自己的配置和状态 | `storage.self` |
| `workspace.getCurrent()` | 当前工作区公开摘要 | `workspace.read` |
| `commands.register/execute()` | Worker 命令注册与 UI 调用 | `commands.execute` |
| `ui.getPages/getTheme/onThemeChanged()` | 查询页面和主题 | UI context |
| `network.fetch()` | 受控 HTTP(S) 请求 | `network.fetch` |
| `files.*` | 用户选择或授权范围内读写文件 | `files.read` / `files.write` / `system.dialog` |
| `downloads.direct()` | 下载到指定 FileGrant | `downloads.manage` |
| `jobs.*` | 管理插件自己的异步任务 | `jobs.manage` |
| `media.*` | 媒体探测、转码、预览、标签 | 对应 `media.*` 权限 |
| `secrets.*` | 插件私有凭据 | `secrets.self` |
| `system.showNotification()` | 系统或应用通知 | `system.notifications` |
| `logger.info/error()` | 受配额限制的诊断信息 | `observability.logs` |
| `capabilities.*` | 注册/发现/调用声明的业务能力 | Manifest capability 与依赖 |
| `android.*` | Android 设备、会话、Fastboot | 对应 `android.*` 权限 |

网络 API 只允许受检查的公网 HTTP(S)，阻止 loopback、私网、link-local 和 metadata 地址；默认响应上限、timeout、重定向和并发也由宿主限制。文件 API 通过 FileGrant 绑定插件身份、目录、读写模式、有效期和大小。

SDK 中还存在模型、原生窗口以及数据写入能力，但不代表外部插件可用。模型执行服务会检查安装来源为 builtin；原生窗口需要宿主对可信内置插件显式授权；部分数据写权限仅限 builtin。不要只根据 TypeScript 接口推断第三方权限。

## 8. 页面和系统贡献点

Manifest 可声明 pages、widgets、commands、menus、shortcuts、backgroundTasks 和 knowledgeEditors。宿主负责将声明聚合到对应应用入口，并通过路由/命令 router 分发。菜单、快捷键应引用已声明 command。启用状态、权限、路由和运行时失败由插件平台管理。

插件可以声明 `capabilities`（例如 transformer、importer 或 metadata provider）、operation 和可匹配的 host、scheme、MIME。提供方需在运行时注册 handler；消费插件必须声明 capability dependency。capability 是插件间业务 API，并不会增加宿主权限。

## 9. 安全与隐私

- 保持 `sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`、`webSecurity: true`。
- 不访问 Electron、Node、宿主数据库、绝对路径或任意系统命令。
- 不把 Cookie、token、完整密钥或用户文件内容写入日志。
- 不直接用浏览器 `fetch` 绕过 network service；文件通过 FileGrant。
- 最小化请求权限；marketplace 更新新增权限需要重新让用户审阅。
- 公网请求需要处理超时、限流、无网络和非 2xx 状态。

签名与 marketplace 发布需要 HTTPS、固定源码 ref/commit、真实 manifest 与 catalog 一致。签名策略和发布配置遵循当前插件 CLI/宿主规则。

## 10. 本地调试

运行 `pnpm run dev` 创建 loopback-only 开发服务，并写入 `.guyantools/plugin.dev.json`。在插件平台为已登记的本地项目连接 DevSession；host 校验插件 ID、回环地址和 session token。DevSession 仅用于本地开发，生产 manifest 不可携带 dev URL/token。

排错顺序：检查插件平台状态和兼容性、Manifest 路径/权限、UI 控制台、Worker ready、任务列表和结构化插件错误码。稳定错误包括 `PERMISSION_DENIED`、`PLUGIN_ENTRY_INVALID`、`PLUGIN_WORKER_READY_TIMEOUT`、`QUOTA_EXCEEDED` 和 `TOOL_UNAVAILABLE`。

## 11. 构建、校验、打包与发布

```powershell
pnpm run build
pnpm run validate
pnpm run pack
pnpm run publish -- --dry-run
```

`validate` 检查 Manifest、入口和声明；`build` 生成 UI/Worker sandbox 入口；`pack` 输出发行包、SHA-256 和 catalog entry。确认压缩包不含 `node_modules`、绝对路径、session token 或开发配置。发布流程使用当前 CLI 支持的签名/catalog 策略；direct publish 需要显式打开配置并确认仓库权限。

## 12. 当前支持边界

桌面 v1 的第三方插件 API 已验证于 Windows 桌面端。Flutter 插件执行、第三方 Node 原生模块、第三方 UtilityProcess、activationEvents 和任意 shell 不属于当前支持契约。示例 Demo 的公网请求依赖外网；网络不可用时请求卡片显示错误，可重试，其他示例 API 仍然可用。

## 13. 可运行项目示例

桌面应用“插件平台”提供开发文档入口。打开“示例项目”可以浏览 Hello Plugin 的 Manifest、依赖、页面和 Worker 源码，并在右侧体验真实 PluginHost 沙箱预览。首次预览会请求最小必要权限，取消不会启用；授权状态保留在普通插件平台，后续可从插件管理页停用或卸载。
