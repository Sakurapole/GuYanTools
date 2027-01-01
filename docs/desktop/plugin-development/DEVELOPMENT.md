# 插件开发流程

平台把**包校验、执行准入、用户授权**分开处理。一个包可以通过 `validate`、完成注册，却在第一次触发命令或打开页面时被拒绝。先判断失败发生在哪一步，再修改插件。

## Rust 原生插件生命周期

Rust 代码与 `guyantools.plugin.json` 放在同一工程。用 `native create` 创建工程，`native preview` 离线检查界面，`native dev` 编译并监听本地变化。开发者手动注册目录和批准原生权限后，连接同一目录即可热更新。发布前依次运行 `native test`、`native package` 和 `native publish --dry-run`。

清单中的 `trustLevel: "trusted"` 是运行模式声明。宿主在运行前校验 `ui.native-window` 授权、平台入口和文件真实路径。参考应用内“Rust 原生插件”或 [完整命令与验收步骤](RUST.md)。

## 在现有 Worker 中使用 AutoHotkey v2

参考 `examples/autohotkey`。把 UTF-8 脚本放入 `scripts/`，在 `autoHotkey.scripts` 中声明 ID、相对路径和 SHA-256，并申请 `autohotkey.execute`。用 CLI 的 `pack` 生成 ZIP，在 Windows 宿主中选择完整运行、手动授权后启用。API 参考中的「Windows 上的 AutoHotkey v2」包含启动和停止示例。

## 谁能执行 Worker

安装普通 pooled Worker 时，主进程显示插件 ID、版本、来源、Worker SHA-256 和风险。可选受限运行、接受风险并完整运行或取消安装。更新、重新安装和回退时重新选择。选择与清单、安装来源和 Worker 内容一起保存在本机安装记录中，启动时复核。直接覆盖已确认的 Worker 后需要重新注册。

- **受限运行（默认）** 使用独立 QuickJS/Wasm 实例，JS 堆上限 64 MiB。允许已授权的 Remote UI、私有存储、设置、命令注册与响应以及必要的生命周期消息。单独批准 `system.metrics.read` 后可读取整机 CPU 和内存占用比例。只支持单文件模块和有限的浏览器 API，网络、其他系统操作和外部进程调用受限。
- **完整运行（高风险）** 允许未经平台审核的 Worker 在完整 Worker 环境中运行，执行域按插件、确认记录和工作区划分。请先核对来源。API 权限仍需批准。包内 EXE 在 JS 沙箱之外执行，使用前还需批准 `process.execute`。
- **取消安装** 放弃此次选择。关闭提示框也会取消。

已安装的旧版 Worker 可在插件管理中停用后再启用，首次手动启用时选择运行方式。内置插件和未迁移的旧安装记录沿用平台审核规则。

打开页面时，执行池最多使用 3 个宿主进程。完整运行的插件可能分别占用不同进程。没有可用位置时，前台请求会尝试提前休眠空闲的 Worker。宿主会重新检查页面、任务、播放和常驻授权，也会保留有命令或请求正在执行的 Worker。只有原进程退出后，其他隔离域才能使用腾出的位置。

如果页面等待分配超过 5 秒，出现「插件运行资源已满」（`RUNTIME_BUSY: wait-timeout`），请先关闭不用的插件页面或等任务完成，再点「重试」。重试只重新挂载当前页面，不会重放先前的操作。排查时可在插件调试面板查看运行状态和阻止休眠的原因。

1. 生产包仍由宿主检查清单、版本、包内实际路径及授权状态；安装目录、插件 ID、插件自签名或用户批准的 API 权限，都不能单独授予执行资格。未打包桌面端只有在显式连接、已认证且根目录匹配的 DevSession 下，才允许使用本地开发 Worker。
2. 准备执行时，主进程读取目录内的 `dist/worker.js`，限制为常规文件且不超过 8 MiB。对实际文件字节计算 SHA-256，按 `pluginId`、安装来源 `source`、`sha256` 匹配宿主随构建提供的 [approved_workers.json](../../../desktop/src/main/plugin-host/execution/approved_workers.json)。匹配项还需有合法的 `cohort`。这是平台维护的审核记录，不是插件可声明的字段。
3. 只有匹配的 L1 模块可以进入批准的共享域。域按 `cohort`、工作区及工作区代次分隔；同域不共享授权。`source: local` 不匹配 Git 或市场安装，即使 Worker 内容相同。改了代码、SDK 或构建配置就要复核最终字节，不能沿用旧摘要。
4. 每次 API 调用仍受执行身份、当前工作区、安装版本、授权修订及通道权限限制。切换工作区、撤权或停用后，不应继续复用旧会话、资源句柄或异步回包。`context.permissions` 是本次激活的权限快照，不是永久凭证。

| 级别 | 当前处理方式                                                                                   |
| ---- | ---------------------------------------------------------------------------------------------- |
| L0   | 仅静态内容，不执行插件代码。                                                                   |
| L1   | 经平台审核并匹配指定来源与摘要的模块，按共享域调度。                                           |
| L2   | 用户选择受限运行后使用 QuickJS/Wasm 后端。旧包可重新安装选择运行方式。 |
| L3   | 无授权、协议不兼容或已隔离，拒绝执行。                                                         |

判定依据见[执行准备](../../../desktop/src/main/plugin-host/execution/admission.ts)和[隔离决策](../../../desktop/src/main/plugin-host/pool/isolation.ts)。本地示例插件只有在策略列出的精确摘要下才可用。同为示例的 Hello 或自己新建的插件也需要各自独立的记录。测试夹具的批准不代表发布版批准。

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

在桌面端「插件 → 安装插件 → 本地」选择目录或清单后，下次会从该目录打开选择器，重启应用后也会保留记录。选择清单时记住清单所在目录，取消选择时保留上次记录。目录已不存在时使用系统默认位置。

依次执行 `doctor --source`、类型检查、离线测试、`build`、`validate`、`pack`。在新目录解压后再次校验，确认没有开发令牌、绝对路径、`node_modules` 或额外脚本依赖。`build`、`pack` 和测试会运行本机项目工具或代码，只在可信目录执行。

CLI 生成的 `dist/worker.bundle.json` 记录 Worker、卡片逻辑键和资源哈希。若有该索引，校验器会复核它；它不提供信任来源。手写的独立模块没有索引也不能免除平台审批。`pack` 的 ZIP 摘要、市场版本/权限摘要和 `approved_workers.json` 中的 **Worker 文件摘要**用途不同。发布后新增权限仍需用户复核。

## 状态与故障排查

| 症状或错误                                            | 优先检查                                                                                            |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `PLUGIN_ENTRY_INVALID` / `PLUGIN_BUILD_ENTRY_MISSING` | 入口路径、真实文件、模块默认导出和字面量导入；不允许越界路径或符号链接逃逸。                        |
| `PLUGIN_BUNDLE_INVALID`                               | 卡片映射、Worker 或资源摘要不一致；从可信源码重建完整包。                                           |
| `RUNTIME_INCOMPATIBLE`                                | 旧 HTML 视图、协议混用或版本不匹配。                                                                |
| `ISOLATION_UNAVAILABLE` | 检查宿主是否停用了插件池。旧版第三方插件可通过重新安装选择受限运行或完整运行。 |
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

启用插件后，顶栏的「插件」菜单会自动列出已注册的页面，无需额外声明菜单命令。仅支持一种打开方式的页面可直接点击。支持两种方式的页面在一级菜单中只出现一次，悬停或点击后可在二级菜单中选择「在主应用中打开」或「在独立窗口中打开」，不改变默认设置。分栏图标表示主应用页面，右上箭头图标表示独立窗口。
