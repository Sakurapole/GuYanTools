# 插件开发流程

平台把**包校验、执行准入、用户授权**分开处理。一个包可以通过 `validate`、完成注册，却在第一次触发命令或打开页面时被拒绝。先判断失败发生在哪一步，再修改插件。

## 谁能执行 Worker

第三方 Windows 工具包另有一条**用户确认**路径：安装、更新和回退前由主进程核对 Worker、清单与包内 EXE 的摘要并弹出系统警告。拒绝则不启用该版本。确认只准许这份包的 Worker 在独立于 L1 共享组的执行域运行，不能自授 trusted 或替代普通 L2 审核。实际启动 EXE 还需在权限页手动勾选 `process.execute`（默认不选）。EXE **不在 JS 沙箱中**，拥有当前用户的文件和网络权限，请只安装你信任的来源。 具体参数见 [SDK 参考](API_REFERENCE.md)。

以下是普通包的审核规则：

1. 生产包仍由宿主检查清单、版本、包内实际路径及授权状态；安装目录、插件 ID、插件自签名或用户批准的 API 权限，都不能单独授予执行资格。未打包桌面端只有在显式连接、已认证且根目录匹配的 DevSession 下，才允许使用本地开发 Worker。
2. 准备执行时，主进程读取目录内的 `dist/worker.js`，限制为常规文件且不超过 8 MiB。对实际文件字节计算 SHA-256，按 `pluginId`、安装来源 `source`、`sha256` 匹配宿主随构建提供的 [approved_workers.json](../../../desktop/src/main/plugin-host/execution/approved_workers.json)。匹配项还需有合法的 `cohort`。这是平台维护的审核记录，不是插件可声明的字段。
3. 只有匹配的 L1 模块可以进入批准的共享域。域按 `cohort`、工作区及工作区代次分隔；同域不共享授权。`source: local` 不匹配 Git 或市场安装，即使 Worker 内容相同。改了代码、SDK 或构建配置就要复核最终字节，不能沿用旧摘要。
4. 每次 API 调用仍受执行身份、当前工作区、安装版本、授权修订及通道权限限制。切换工作区、撤权或停用后，不应继续复用旧会话、资源句柄或异步回包。`context.permissions` 是本次激活的权限快照，不是永久凭证。

| 级别 | 当前处理方式                                                                                   |
| ---- | ---------------------------------------------------------------------------------------------- |
| L0   | 仅静态内容，不执行插件代码。                                                                   |
| L1   | 经平台审核并匹配指定来源与摘要的模块，按共享域调度。                                           |
| L2   | 未命中审核记录的模块需要受限后端；**该后端尚不可用**，拒绝执行并返回 `ISOLATION_UNAVAILABLE`。 |
| L3   | 无授权、协议不兼容或已隔离，拒绝执行。                                                         |

判定依据见[执行准备](../../../desktop/src/main/plugin-host/execution/admission.ts)和[隔离决策](../../../desktop/src/main/plugin-host/pool/isolation.ts)。例子：`guyantools.music-player` 对应本地来源和 `reviewed-examples` 组，只有策略中列出的精确摘要才可用。同为示例的 Hello 或自己新建的插件也需要各自独立的记录。测试夹具的批准不代表发布版批准。

配置执行策略的桌面宿主默认关闭旧 HTML Worker、独立 HTML 页面、旧编辑器和 `custom` 卡片的专属视图。保留旧包解析与测试代码不代表宿主允许执行。`GUYANTOOLS_DISABLE_PLUGIN_POOL=1` 用于停止池执行，**不会**恢复旧视图。没有合规版本时应停用插件、保留数据并等待升级。

## 清单与入口

生产清单至少声明身份、版本、运行时、入口、权限、业务能力和贡献点。`permissions` 是宿主原语授权，`capabilities` 是插件对外提供的业务功能，互不替代。下面是示例项目的关键字段：

```json
{
  "schemaVersion": "1.1",
  "id": "guyantools.hello-plugin",
  "pluginApiVersion": "1.0.0",
  "trustLevel": "sandboxed",
  "hostVersionRange": ">=1.2.0",
  "runtime": "worker",
  "workerRuntime": "pooled",
  "executionApiVersion": 1,
  "entry": { "worker": "dist/worker.js" },
  "permissions": [
    "ui.contribute",
    "storage.self",
    "settings.self",
    "commands.execute",
    "workspace.read",
    "network.fetch"
  ],
  "capabilities": [],
  "contributes": {
    "pages": [{ "id": "main", "title": "Hello Plugin" }],
    "commands": [{ "id": "guyantools.hello-plugin.greet", "title": "生成问候语" }]
  }
}
```

这是节选，完整字段见 [Hello 清单](../../../examples/hello-plugin/guyantools.plugin.json)。`schemaVersion` 为字符串 `1.1`，`executionApiVersion` 为数字 `1`。`pluginApiVersion`、`uiApiVersion`、卡片节点协议 `remoteUiVersion` 与执行协议独立。`runtime` 可用 `worker` 或 `hybrid`，两者都只声明 `entry.worker`，不允许 `entry.ui`。页面不需要 HTML 入口。

## 从 HTML 插件迁移

1. **保留身份和数据。** 记录旧版插件、页面、命令、卡片 ID、路由、设置与存储键。备份用户数据，移除 HTML 入口和额外的 Rollup 输入。不要直接把 HTML 改名为 JS。
2. **改造启动。** 把顶层 `window.pluginAPI` 调用移到下列函数。先注册处理器和页面，最后显式调用 `api.lifecycle.ready()`。不要在模块导入时发起网络、播放或长期订阅。用 `signal` 清理执行期资源，组件自己的订阅则在卸载时释放。

```ts
import type { PluginRuntimeApi, PluginRuntimeContext } from '@guyantools/plugin-sdk';
import { registerRemoteWidgets } from '@guyantools/plugin-sdk/vue';

export async function activate(
  api: PluginRuntimeApi,
  context: PluginRuntimeContext,
  signal: AbortSignal
) {
  if (signal.aborted) return;
  if (context.permissions.includes('commands.execute')) {
    await api.commands.register('guyantools.hello-plugin.greet', () => ({ message: '你好！' }));
  }
  if (signal.aborted) return;
  const dispose = registerRemoteWidgets(api, {
    'page:main': async () => (await import('./ui/main')).createPage(api),
  });
  signal.addEventListener('abort', dispose, { once: true });
  await api.lifecycle.ready();
}
```

3. **迁移界面。** 在 `contributes.pages` 保留 `main` 及路由。`page:main` 是加载器键，不是新卡片 ID。参考 [createPage](../../../examples/hello-plugin/src/ui/main.ts) 返回 `{ default: Component, css }`，通过属性显式传入 API。不调用 `createApp().mount()`，不依赖 `document`、浏览器事件对象或 DOM 组件库。给可重复触发的控件设置稳定的 `data-action-key`。
4. **选择卡片实现。** 简单按钮和统计沿用 `actionId`、`dataCommandId`；复杂卡片改为 `render: 'remote'` 并按卡片 ID 注册字面量动态导入。移除 `custom` 和 HTML。不要在同一张 remote 卡片上保留声明式命令字段。
5. **迁移资源与播放。** 资源用 `asset:dist/assets/…`；不用 `import.meta.url` 解析 Blob 相对路径。将 `new Audio()` 改为 `api.media.createPlayer`，单独申请 `media.playback`，拒绝授权时保留无声界面。见[音乐示例](MUSIC_PLAYER.md)。
6. **检查唤醒和恢复。** 省略 `activationEvents` 时 pooled 默认只响应 `onCommand`、`onWidgetVisible`、`onPage`、`onEvent`，不在启用时自动启动。显式列表替换默认值，别漏掉 `onPage:main`。旧清单保留原先的激活语义，但仍受执行策略约束。不能靠常驻计时器维持状态。

## 权限与调用

安装不会自动批准权限。用户可逐项批准；未获批准的 API 调用返回结构化权限错误。插件声明命令或 capability 后，运行时还要注册相应 handler，宿主才能转发调用。命令 ID 必须以插件 ID 为前缀。

`contributes` 支持页面、widget、命令、应用/上下文菜单、快捷键和后台任务。菜单和快捷键引用已声明命令；后台任务使用 `every:<分钟>m` 调度，并要求 `background.run`、`commands.execute` 两项已批准。对用户可见的入口以宿主的启用状态和实际注册结果为准。

## 本地开发与交付

依次执行 `doctor --source`、类型检查、离线测试、`build`、`validate`、`pack`。在新目录解压后再次校验，确认没有开发令牌、绝对路径、`node_modules` 或额外脚本依赖。`build`、`pack` 和测试会运行本机项目工具或代码，只在可信目录执行。

CLI 生成的 `dist/worker.bundle.json` 记录 Worker、卡片逻辑键和资源哈希。若有该索引，校验器会复核它；它不提供信任来源。手写的独立模块没有索引也不能免除平台审批。`pack` 的 ZIP 摘要、市场版本/权限摘要和 `approved_workers.json` 中的 **Worker 文件摘要**用途不同。发布后新增权限仍需用户复核。

## 状态与故障排查

| 症状或错误                                            | 优先检查                                                                                            |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `PLUGIN_ENTRY_INVALID` / `PLUGIN_BUILD_ENTRY_MISSING` | 入口路径、真实文件、模块默认导出和字面量导入；不允许越界路径或符号链接逃逸。                        |
| `PLUGIN_BUNDLE_INVALID`                               | 卡片映射、Worker 或资源摘要不一致；从可信源码重建完整包。                                           |
| `RUNTIME_INCOMPATIBLE`                                | 旧 HTML 视图、协议混用或版本不匹配。                                                                |
| `ISOLATION_UNAVAILABLE`                               | 核对安装来源、最终 Worker 摘要与宿主审批记录；同时检查是否停用了池。L2 不可用时没有插件端修复开关。 |
| `PERMISSION_DENIED`                                   | 核对声明、用户批准、当前执行身份和文件授权，不要为排错一次申请全部权限。                            |
| 未就绪或 handler 不可用                               | 检查触发器、`activate` 导出、异步注册错误和 `ready()` 顺序。                                        |

## 还没有验收的范围

CLI 校验通过只说明包形态满足检查；Mock 成功只说明离线行为符合预期。不能据此宣称第三方 L2、安全隔离全项、真实 Electron 多插件满载、冷启动与休眠恢复、旧版无损升级回退、复杂编辑器、各平台真实音频与设备切换均已验收。发布前需按目标宿主分别记录真实执行、撤权、异常中断、资源占用和交互结果。

### 本地开发会话

非打包桌面端允许已认证的本地 DevSession 使用当前开发 Worker。会话必须由 `guyantools-plugin dev` 创建，URL 只能指向 `127.0.0.1`，并且 Worker 根目录必须与已注册的本地插件目录一致。该模式仍然执行 manifest、权限和 sender 校验，但不会改变打包程序的执行准入；打包程序始终只读取 `resources/` 中的发行产物。

## 独立窗口贡献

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
