# API 与组件参考

当前 pooled Worker 从 `activate` 获得 `PluginRuntimeApi`，没有浏览器页面全局对象。下文 `api` 均指该参数，除非明确标为旧版。宿主逐次验证执行身份与批准权限；SDK 存在某个方法，不表示所有来源都能执行或调用它。

## 启动动画与编辑器

通过 `contributes.splashAnimations` 声明动画列表。每项填写带插件 ID 前缀的 `id`、`title` 和包内 HTML `entry`，例如 `splash/index.html`。需要 `ui.contribute`。受限 Worker 的 `dist/` 不接收 HTML，打包时应保留独立的 `splash/` 目录。示例见 [PixiJS 启动动画](../../../examples/pixi-splash/README.md) 和 [映线编辑器](../../../examples/linea-splash/README.md)。

主进程在数据库与配置就绪后读取已安装、启用并获授权的动画，首次显示窗口前选定一个入口。选中插件时直接打开该入口，参数为 `guyantoolsSplash=1`。此时插件 Worker 和其他宿主服务可能尚未启动。随机模式每次启动只抽取一次。指定动画不可用或插件入口加载失败时回退到内置动画。

通过 `window.splashApi.onProgress` 订阅并用 `getProgress()` 读取当前进度，就绪后响应用户操作调用 `enterApp()`。收到 `onStartExit` 后执行退场并调用 `notifyExitFinished()`。窗口退出时应释放订阅和媒体资源。

### 主窗口编辑页

可编辑动画需声明并获批 `ui.contribute` 和 `storage.self`。在 `contributes` 下声明主窗口页面，并用 `editorPageId` 将它绑定到同包内的一项动画。每个编辑页只能对应一个动画。旧包仅声明 `editable` 时可继续播放，插件设置会提示升级。

```json
{
  "pages": [{ "id": "studio", "title": "动画编辑器", "openMode": "main" }],
  "splashAnimations": [
    {
      "id": "demo.intro",
      "title": "开场",
      "entry": "splash/index.html",
      "editable": true,
      "editorPageId": "studio"
    }
  ]
}
```

「插件 → 已安装 → 插件详情 → 插件设置 → 编辑启动动画」打开标准 Remote UI 主窗口页。宿主向 pooled Worker 发送 `widgetId: "page:studio"` 的挂载消息。状态按 `sessionId` 隔离。保存项目只更新该项动画，播放方式和默认动画仍由「设置 → 基础设置 → 常规」管理。

### 受控媒体画布

每个已绑定的主窗口编辑页最多可挂载一个无子节点的 `gt-motion-canvas`。它要求 `settings`、`timeline`、`samples` 和 `gt-change` 事件绑定。类型见 [Remote UI 媒体协议](../../../packages/plugin-sdk/src/remote_motion.ts)，完整示例见[映线 Worker](../../../examples/linea-splash/src/worker.ts)。

- `settings` 定义时长、线稿细节、线宽、镜头和标题。数值、文本长度和位置由 SDK 校验。编辑过程中通过 `setProperty` 更新设置。
- `timeline.tracks` 由 2 至 144 组等间隔数据组成。每组七个数字依次表示描线进度、线稿不透明度、原画不透明度、标题不透明度、整体不透明度、缩放倍率和无轮廓时的原画不透明度。缩放范围为 1 至 2，其余值均在 0 至 1 之间。`colorAt`、`hold` 和 `inspect` 分别给出视频开始、线稿检查和无轮廓检查的归一化时间。
- `samples` 声明 1 至 16 个唯一素材，使用 `dist/assets/<id>.png` 或 `dist/assets/<id>.mp4`。缩略图沿用 `asset:dist/…`。画布的 `gt-change` 返回 `MotionStatus`，包括恢复的设置、时间、尺寸、处理状态和未保存标记。原始字节和文件路径不交给 Worker。
- 通过 `invoke` 发送 `toggle`、`replay`、`seek`（秒）、`compare`、`select`（素材 ID）、`selectFrame` 或 `cancel`。需用户点击的按钮设置 `data-motion-action`，其值为 `save`、`importFile`、`fullscreen`、`preview` 或 `exportFile:image|video|html` 中对应的单个操作，例如 `exportFile:video`。Worker 收到点击后发同名指令，`exportFile` 另传格式参数。宿主校验同页真实点击，限时、单次使用。
- 项目按插件及动画 ID 存放并原子替换。v1 项目由一行 UTF-8 JSON、换行和可选原始媒体组成。导出位置通过系统另存为对话框选取。PNG、无声 MP4 或 WebM、内嵌无声视频的离线 HTML 均可导出。单次上限为 128 MiB。

启动页仅使用只读的 `window.splashProjectApi`。`read()` 返回该项作品的 `Uint8Array` 或 `null`，`sample(id, type)` 读取本包示例，`maxBytes` 为传输上限。编辑器复用宿主主窗口和执行池，插件的播放 HTML 仅用于应用启动。

## 音乐音源 API

音乐音源插件可以通过 `api.music.sources.register` 注册平台无关的搜索、歌曲、音频地址和歌词能力。播放器、队列、音频分析和视觉器由宿主内置音乐域负责。

## Windows 桌面组件

在「桌面组件 → 扩展组件 → 开发桌面组件」可查阅清单、调用示例和构建步骤。资源监视示例位于 `examples/desktop-resources`。申请并获批 `system.metrics.read` 后，受限 Worker 可调用 `api.system.getResourceUsage()`。快照包含毫秒时间戳 `sampledAt` 和整机使用百分比 `cpuPercent`、`memoryPercent`。缺少有效读数的字段为 `null`。一秒内共用采样，无可见会话时应停止请求。

Windows 的桌面整理、文件盒和绘制引擎随应用提供。所有桌面组件插件单独安装，用户在“插件”页启用并授权后，才会出现在“桌面组件 → 扩展组件”。清单入口为 `contributes.desktopWidgets`。受限 pooled Worker 和受信任 Rust 插件均可声明 `render: "card"`，由同一个原生引擎绘制。Worker 还可以选用 `remote` 或 `declarative` Web 组件。独立 `native` 窗口按插件进程管理。

取得 `ui.contribute` 后，`api.desktop.list()`、`get(instanceId)`、`refresh(instanceId)`、`publish(instanceId, view)` 和 `onChanged(listener)` 仅作用于本插件在当前工作区内的宿主管理实例。`publish` 只接受共享卡片视图。`desktop.instance` 事件仅提供组件 ID、实例 ID 和变化类型。额外勾选 `desktop.instances.manage` 后才可调用 `pin`、`unpin`、`update`、`setBounds`、`setAppearance` 和 `setVisible`。桌面图标、文件和其他插件的布局不在授权范围内。详见[各渲染方式的接口、限制与示例](../DesktopComponents/plugin-api.md)。

## TypeScript 接入

在仓库根目录安装依赖，按 SDK → Vite → CLI 的顺序构建工作区包，见[入门](GETTING_STARTED.md)。`PooledPluginActivation` 的三个参数分别是 API、只读上下文摘要和取消信号。

```ts
import type { PooledPluginActivation } from '@guyantools/plugin-sdk';

export const activate: PooledPluginActivation = async (api, context, signal) => {
  if (signal.aborted) return;
  // 在这里注册本次激活需要的命令、页面和卡片，并绑定取消清理。
  await api.lifecycle.ready();
};
```

每次激活只报告一次就绪。加载器不得依赖 `window.pluginAPI`、`document`、Node 或独立 HTML。宿主决定是否准入，详见[开发流程](DEVELOPMENT.md)。

## 运行时与状态

`getContext()` 返回插件 ID、运行时和当前获批权限等上下文。Worker 上下文不是某一张卡片或某一个页面：实例和尺寸由各自的 Remote UI 会话提供。`storage.get(key)` 和 `storage.set(key, value)` 只读写当前插件的私有状态。以下片段放在已授权的命令处理器内。

```ts
const previous = await api.storage.get('greetingCount');
await api.storage.set('greetingCount', Number(previous ?? 0) + 1);
```

### 语言与实时卡片

使用 `i18n.getLocale()` 读取当前语言，`i18n.onLocaleChanged(listener)` 订阅语言变化，回调参数为语言代码。插件把翻译资源随包发布，按代码查找对应的翻译，并给未知代码提供默认语言。调用订阅返回的清理函数后不再更新。

使用 `widgets.refresh(widgetId, instanceId?)` 请求宿主重新调用本插件声明式卡片的数据命令。需要 `ui.contribute`，传入实例 ID 时还会核对当前工作区的归属。省略实例 ID 时刷新所有当前可见的同类卡片。建议在修改数据完成后调用，避免在加载命令内部刷新自身。交互卡片和页面使用 `useWidget()` 读取当前会话，不通过此方法更新节点树。

```ts
const { i18n, widgets } = api;
let locale = await i18n.getLocale();
const detach = i18n.onLocaleChanged((value) => {
  locale = value;
});
await widgets.refresh('stats');
// 页面卸载时调用 detach()
```

### Remote UI v1：页面与交互卡片

Vue 3.5 及以上使用 `@guyantools/plugin-sdk/vue`。下面展示 Remote UI 示例的两个加载器，省略页面初始化和命令注册。请在 `src/worker.ts` 中导入适配器，在 `activate` 内注册。

```ts
import { registerRemoteWidgets } from '@guyantools/plugin-sdk/vue';
import type { PooledPluginActivation } from '@guyantools/plugin-sdk';

export const activate: PooledPluginActivation = async (api, context, signal) => {
  if (signal.aborted) return;
  const unregister = registerRemoteWidgets(api, {
    player: () => import('../widgets/player'),
    'page:main': () => import('../widgets/main'),
  });
  signal.addEventListener('abort', unregister, { once: true });
  await api.lifecycle.ready();
};
```

- `registerRemoteWidgets(api, modules)` 在 `lifecycle.ready()` 前注册一次。卡片使用清单中的 `id`，页面使用 `page:<页面 ID>`，加载器返回 `{ default: Component, css?: string }`。同一注册表复用模块，每次挂载单独创建 Vue 应用。将实例状态放在 `setup()` 中；用 `onUnmounted` 清理手动订阅。返回的函数取消整组注册，不要在单张卡片卸载时调用。
- `useWidget()` 在组件 `setup()` 中返回只读响应式 `RemoteContext`。通过 `widget.width`、`widget.height` 读取内容区像素尺寸，通过 `colSpan`、`rowSpan` 读取网格尺寸。另有 `visible`、`interactive`、`theme`、`locale`、`pluginId`、`widgetId`、`instanceId` 和 `sessionId`。保存实例偏好用 `instanceId`，不要持久化临时会话 ID。
- 适配器通过 `api.remoteUI.onMessage(listener)` 接收挂载、尺寸、可见性、事件、确认、重同步与销毁消息，通过 `api.remoteUI.send(frame)` 发送快照、增量或错误。使用 Vue 时无需自行收发或调用 `widgets.refresh()`。宿主按会话验证节点和绑定；隐藏期间暂停发帧，恢复后同步最新状态。

测试时先创建 `const mock = createPluginMock({ pluginId, permissions: ['ui.contribute'] })`，用 `mock.api` 注册组件，调用 `mock.dispatchRemote(mountOrInput)` 模拟宿主消息，再用 `mock.remoteTree(sessionId)` 检查结果。参见[可执行测试](TOOLING.md)和[旧版任务面板的节点协议示例，非 pooled 入口](../../../examples/remote-dashboard/src/widgets/panel.js)。

模板支持 `v-if`、带 `key` 的 `v-for`、子组件、表单、`v-model` 和受限 SVG 路径。基础事件包括 `click`、`input`、`change`、`keydown`、`focus`、`blur` 和 `submit`。合成事件提供 `target.value`、`target.checked`、`target.valueAsNumber` 或按键 `key`。滑杆用 `input` 预览并用 `change` 提交。播放进度可用 `progressRate` 指定每秒增量。

#### GuYanTools 共享组件

页面和首页卡片均可使用 `ui-core` 的全部 60 个 `gt-*` 组件。[组件契约清单](../../../packages/plugin-sdk/src/generated/remote_components.ts)列出每个标签的属性、事件、插槽和可调用操作。在根节点设置 `data-ui-components="guyantools"` 可让原有兼容标签也使用库组件。已有 `gt-tag`、`gt-badge`、`gt-slider`、`gt-progress`、`gt-image` 和 `gt-icon` 仍可使用。

属性可接受经契约校验的数组和对象。动态更新时用新数组或对象替换数据。组件事件使用原来的 `gt-*` 名称，数据从 `event.detail` 读取。旧基础事件仍适用于原有表单和选择控件。`gt-select` 可传 `:options`，`gt-tabs` 可传 `:items`。两者都支持已有的 `<option>` 写法。浮层由宿主定位，组件和浮层内容继承 `--gt-*` 与 `--ui-*` 主题值。

当 `useWidget().supportsContextMenu` 为真时，普通 Remote UI 节点可绑定 `contextmenu`，从 `event.detail` 读取 `clientX` 和 `clientY`，并传给 `gt-menu` 的 `x`、`y`。菜单项沿用 `gt-menu-item` 和 `gt-click`。

`gt-tabs` 使用 `variant="scrollable"` 时，在宽度不足时提供左右滚动箭头，可用方向键切换并滚动到选中的标签。

Remote UI 首页卡片可以在内容根元素下放置一个无文字标签的 `gt-icon-button`，并设置 `data-widget-header-action="true"`。支持这一功能的宿主会把它放在卡片标题栏，紧邻打开按钮。为图标提供 `aria-label` 和 `title`，点击事件仍由卡片处理。旧宿主会在内容区域显示该按钮。

```vue
<template>
  <section data-ui-components="guyantools">
    <gt-tree
      :nodes="nodes"
      :selected-id="selected"
      @gt-select="selected = $event.detail.node.id"
    />
    <gt-dialog :open="dialogOpen" @gt-open-change="dialogOpen = $event.detail.open">
      <strong slot="header">编辑项目</strong>
      <gt-input :value="draft" @gt-input="draft = $event.detail.value" />
      <gt-button slot="footer" @click="dialogOpen = false">关闭</gt-button>
    </gt-dialog>
  </section>
</template>
```

使用 `useTemplateRef<RemoteComponentRef>()` 获取远程控件引用，并通过 `ref.value?.invoke(name, args?)` 提交该控件声明的操作。对应补丁提交后，宿主执行 `scrollToPosition`、`refresh`、`celebrate` 等操作。调用返回是否进入当前会话的发送队列。树事件提供节点标识、标签和交互字段，使用节点 ID 可以从插件状态查回业务数据。上下文菜单事件额外提供 `detail.event.clientX` 和 `detail.event.clientY`。

- `gt-tooltip.anchor` 接受同一会话的模板引用或远程节点 ID。浮层的挂载位置由宿主管理。弹层选择自定义目标以及通过任意页面选择器忽略菜单外部点击属于宿主 API。
- `gt-link` 通过 `navigation.open` 权限打开 HTTPS 链接。实际导航由宿主处理。
- `gt-file-input` 由插件的按钮触发 `invoke('open')`，需要 `system.dialog` 和 `files.read`。绑定 `@gt-change` 接收 `detail.files`，每项包含 `grantId`、`name` 与 `size`。使用 `api.files.read(grantId, name)` 读取用户选择的单个文件。授权可显式撤销，有效期最多 24 小时，桌面进程退出时清除。取消或调用 `invoke('clear')` 时列表为空，权限失败可读 `detail.error`。单次最多选择 16 个文件，每个文件最多 16 MiB。

**样式与资源**：模块导出 CSS 字符串，行内 `style` 可用字符串或对象。按卡片容器布局，优先用百分比、Flex、Grid 和 `@container`，不要把 `vw`、`vh` 当作卡片宽高。禁止 `url()`、`@import`、`:host`、`position: fixed` 等。图片用包内资源引用，如 `src="asset:dist/assets/cover.webp"`，不能传网络地址或数据 URL。具体标签、属性、图片格式和校验规则见[协议源码](../../../packages/plugin-sdk/src/remote_ui.ts)。

**每个会话的上限**：节点 1024 个，深度 32 层；快照 256 KiB，补丁 64 KiB，最多 2 批待确认，适配器每秒最多发送 30 批。重复属性写入会合并。不要在定时器里重建整棵树或轮询播放进度。

### 事件、设置和存储

`events.on(name, listener)` 返回取消函数，接收包含 `id`、`name`、`timestamp`、`data` 的事件，按权限和工作区过滤。`settings.get/list/set/reset` 读写本插件 Manifest 中的设置，`settings.onChanged` 通知变更的键和作用域。使用 `settings.self` 管理本插件的偏好。`storage.keys(prefix?)`、`storage.delete(key)` 和 `storage.batch(operations)` 需要 `storage.self`。批处理使用 `{type:'set',key,value}` 或 `{type:'delete',key}`，按插件串行提交。

```ts
const scope = { kind: 'workspace' } as const;
const name = await api.settings.get('greetingName', scope);
const off = api.events.on('workspace.changed', () => {
  void api.settings.list(scope).then(renderSettings);
});
// 不再接收事件时调用 off()
```

设置作用域默认为 `global`。`workspace` 先读当前工作区再回退到全局。`{kind:'widget', instanceId}` 先读实例再回退到工作区。用户可以在插件管理中重置覆盖值。使用 `workspace.read` 获得真实工作区信息。

## 命令与能力

命令 `visibility` 可取 public、internal、widget、context、background 或 automation。未声明时保留原有公开操作入口，自动化必须显式声明。`commands.register` 的第二个处理器参数提供 `isCancelled()`、`onCancel` 和 `reportProgress`。仅对已声明可取消的任务发起主动取消，幂等声明只用于自动重试。

`capabilities.discover(query)` 按依赖、版本和操作筛选可用的提供者。`capabilities.setDefaultProvider(id, pluginId?)` 选择或清除默认提供者。`capabilities.onAvailabilityChanged` 返回取消订阅函数。接收方在调用期间通过 `capabilities.readGrant(handle, offset, length)` 分段读取文件数据，调用结束后句柄失效。

`commands.register(id, handler)` 登记当前 runtime 的处理器；`commands.execute(id, payload)` 从页面调用已声明的命令。`capabilities.register(id, handler)` 登记 manifest 中声明的业务能力；`capabilities.list()`、`resolveByUrl(url)` 和 `invoke({ capabilityId, operation, payload })` 用于发现与调用。跨插件调用需要在消费方 manifest 中声明依赖。

```ts
const { result } = await api.commands.execute('guyantools.hello-plugin.greet', { count: 1 });
```

## 宿主原语

插件只能使用清单声明且用户已批准的能力。以下接口返回宿主分配的标识或句柄，后续调用应原样传回。

| 接口 | 用途 |
| --- | --- |
| `api.browser.requestShare`、`api.browser.onHandoff` | 请求分享或接收浏览器交接。通过 `contributes.browser` 声明触发器、命令及所需字段。 |
| `api.ssh.listProfiles`、`api.ssh.listSessions` | 读取 SSH 配置和会话。会话控制与输入输出单独授权。 |
| `api.ftp.listProfiles`、`api.ftp.listRemoteDirectory`、`api.ftp.transfer` | 列出配置、读取远程目录或创建传输。 |
| `api.knowledge.listLibraries`、`api.knowledge.readPage` | 读取知识库及页面。编辑器通过 `contributes.knowledgeEditors` 引用已声明的页面。 |
| `api.todo.listLists`、`api.todo.read` | 列出清单并读取任务。修改任务需要另行批准 `todo.write`。 |

| 范围     | 主要方法                                                       | 所需权限                           |
| -------- | -------------------------------------------------------------- | ---------------------------------- |
| 工作区   | `workspace.getCurrent()`                                       | `workspace.read`                   |
| 私有状态 | `storage.get/set()`                                            | `storage.self`                     |
| 命令     | `commands.execute/register()`                                  | `commands.execute`                 |
| 网络     | `network.fetch()`                                              | `network.fetch`                    |
| 文件授权 | `files.createDataGrant/pickDirectoryGrant/read/write/revoke()` | `files.read`、`files.write` 等     |
| 下载     | `downloads.direct()`                                           | `downloads.manage`                 |
| Job      | `jobs.create/list/get/update/cancel/retry/onEvent()`           | `jobs.manage`                      |
| 播放     | `media.createPlayer()`                                         | `media.playback`，另按音源检查授权 |
| 媒体     | `media.probe/transcode/preview/writeTags()`                    | 对应媒体权限                       |
| 密钥     | `secrets.get/set/delete()`                                     | `secrets.self`                     |
| 日志     | `logger.info/error()`；Rust 原生 SDK 使用 `app.logger().info/error()` | `observability.logs`               |

在主应用的「插件平台 → 插件运行日志」按插件、本地日期、级别和关键字查询。宿主把记录写入插件数据目录下的 `_runtime-logs`，并在进入下一周后，将上一周的 JSON Lines 日志按插件压缩为 `.jsonl.gz` 文件。应用关闭期间错过的归档会在下次启动时补做。日志页可以直接查询压缩后的日期，应用重启后仍可查看历史记录。

FileGrant 绑定插件、目录、访问模式和有效期。Job 并发、网络响应大小和日志速率均受宿主配额限制。

### 网络地址权限

`network.fetch` 默认访问公网 HTTP(S) 地址，并遵循主应用的插件网络白名单。需要从局域网、本机或使用代理合成 DNS 的地址下载资源时，可在清单中另行声明 `network.unrestricted`（允许所有网络连接）。它默认不勾选，由用户在安装或插件权限面板单独授权，仅对该插件生效。

授权后，`network.fetch()` 和 `downloads.direct()` 可访问任意 HTTP(S) 地址，包括重定向目标。各方法仍需各自的调用权限。宿主继续检查协议、URL 凭据、敏感请求头、凭据来源、固定 HTTPS 端点及配额。

使用 `native.execute` 的原生核心可通过 `runtime.host.network.is-unrestricted` 查询本插件授权。请求 payload 为 `null`，响应 payload 为布尔值。只有响应为 `true` 时，核心才应放开地址范围。网络权限修改后，宿主会重建正在运行的插件实例。

### 宿主音频播放

`media.playback` 需单独声明并由用户批准，安装界面默认不勾选。它不等于 `media.preview`、`media.transcode` 或设备音频权限。缺少授权时保留无声界面；不要用浏览器 `Audio`、直接网络请求或隐藏视图替代。

```ts
// 在已获授权的异步处理器中创建；由同一 Worker 的页面和卡片共享。
const player = await api.media.createPlayer({
  source: { kind: 'asset', id: 'asset:dist/assets/track.ogg' },
  volume: 0.5,
});
const off = player.onStateChanged((state) => updateProgress(state.position));
// 用户触发时调用 await player.play()；退出时停止订阅并释放句柄。
async function disposePlayer() {
  off();
  await player.dispose();
}
```

- `asset` 只接受合法包内音频；`file` 需要 `files.read` 和本插件有效的只读输入授权，传 `grantId` 与相对 `path`；`preview` 传预览 `grantId`，还需 `media.preview`、`network.fetch`，含凭据时另需 `secrets.self`。不能直接传任意文件路径或 URL。
- 句柄提供 `play`、`pause`、`stop`、`seek`、`setSource`、`setVolume`、`setMuted`、`getState`、`onStateChanged` 和 `dispose`。时间以秒为单位；不可定位时禁用拖动。服务音量范围为 0–1。按 `sourceRevision` 和 `sequence` 忽略旧事件，不持久化 `playerId`。
- 具体契约见 [media_playback.ts](../../../packages/plugin-sdk/src/media_playback.ts) 和[音源校验](../../../desktop/src/main/plugin-host/services/playback_source.ts)。真实播放、设备切换及撤权后的输出停止需在目标平台独立验证。

### 数据摘要

`data.getCapabilities()` 只返回当前运行时已获批、具有可调用接口的数据能力。`data.listUsers(offset, limit)` 需要 `data.user.read`，仅返回 ID 与名称。`data.listProjects(offset, limit)` 需要 `data.project.read`，返回 ID、名称与状态。两者从第 0 条开始，默认每次返回 20 条，每次最多 100 条。不会返回用户邮箱、头像路径或项目描述。

### 剪贴板与目录通知

申请 `system.clipboard` 后可调用 `system.requestClipboardText()` 或 `system.writeClipboardText(text)`。读取需要用户每次确认，拒绝返回 `null`，读写均限制为 65536 个 UTF-16 码元。`clipboard.sent` 只通知收件插件，不携带原始文本。网络连通性按 `network.changed` 通知已获得 `network.fetch` 权限的运行时。

`files.watch(grantId)` 只接受用户通过 `pickDirectoryGrant('read')` 授权的输入目录。调用 `events.on('files.changed', listener)` 接收变更提示，监听范围不递归，短时间内的多个修改会合并。用 `files.unwatch(grantId)` 停止，撤销授权、切换工作区、停用插件或关闭运行时也会清理。

## 文件授权

`FileGrant` 绑定调用插件和一个目录。`mode` 为 `'read'` 时需 `files.read`，`'write'` 时需 `files.write`，`'read-write'` 时两项都要。省略模式时根据已批准的读写权限决定，推荐显式传最小模式。每次调用仍要通过宿主权限检查。

| 方法                                            | 参数与结果                                               | 权限                                                    |
| ----------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------- |
| `files.createDataGrant(mode?)`                  | 返回插件私有数据目录授权，无弹窗，大小上限 512 MiB       | 按模式                                                  |
| `files.pickDirectoryGrant(mode?)`               | 用户选择目录，返回授权或取消时的 `null`，大小上限 2 GiB  | `system.dialog` 加对应模式权限                          |
| `files.read(grantId, targetPath)`               | 在可读授权内读取相对路径，返回 Base64 字符串             | `files.read`                                            |
| `files.write(grantId, targetPath, bytesBase64)` | 在可写授权内写入 Base64 表示的字节，返回 `Promise<void>` | `files.write`                                           |
| `files.revoke(grantId)`                         | 撤销本插件的授权，返回 `Promise<void>`                   | 只读授权需 `files.read`，写入或读写授权需 `files.write` |

授权有效期为 24 小时，以 `expiresAt` 为准。`maxBytes` 按原始字节计算，Base64 会增加内存占用。只传授权目录内的相对文件名，不拼接 `rootPath`。授权失效、访问模式不符、路径越界或超过大小限制时会得到 `FILE_NOT_GRANTED`。权限未获批准时会得到 `PERMISSION_DENIED`。

下面的例子读取所选目录中的已知文件 `clip.ogg`。页面除 `ui.contribute` 外只需申请 `system.dialog` 和 `files.read`。目录选择器不枚举文件，调用方需要知道相对文件名。请在用户点击后调用，并处理调用失败。

```ts
async function readClip(api: PluginRuntimeApi): Promise<ArrayBuffer | null> {
  const grant = await api.files.pickDirectoryGrant('read');
  if (!grant) return null;
  try {
    const encoded = await api.files.read(grant.id, 'clip.ogg');
    const binary = atob(encoded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return bytes.buffer;
  } finally {
    await api.files.revoke(grant.id);
  }
}
```

返回的是原始字节。若目标是播放，优先使用宿主授权音源，不要把 Base64 字符串当成音频字节，也不要把浏览器解码器移植进 Worker。

## 旧版页面与组件库（仅迁移对照）

以下两个小节保留旧 HTML 工程的组件和插槽参考。旧视图默认关闭，`createApp().mount()`、DOM 包装器和 `window.pluginAPI` **不能用于 pooled Worker**。新实现使用上面的 Remote UI 适配器或参考 [Hello 页面](../../../examples/hello-plugin/src/ui/App.vue)。

在仓库内的 Vue 项目中，先在根目录运行 `pnpm run build:ui-vue`，再进入插件目录运行 `pnpm add @guyantools/ui-vue@workspace:* @guyantools/ui-core@workspace:*`。旧版页面示例使用 `@guyantools/ui-vue` 组件包装和 `@guyantools/ui-core` 主题 token：

```ts
import { createApp } from 'vue';
import { ensureGuYanElements } from '@guyantools/ui-vue';
import '@guyantools/ui-core/tokens.css';
import App from './App.vue';

ensureGuYanElements();
createApp(App).mount('#app');
```

页面组件通过 `@guyantools/ui-vue` 导入 `UiCard`、`UiButton` 等包装组件。manifest 的 `ui.components` 字段声明插件采用的组件体系；示例保留平台约定的 `@guyantools/plugin-ui` 标识，实际 UI 入口使用同一套底层元素的 `ui-vue` 包。组件通过 `--gt-*` 主题变量适配应用浅色/深色主题。请使用组件公开的属性、事件与 slot；Shadow DOM 内部样式不要依赖宿主页面的私有 class。

### 旧版 Vue 卡片、滑杆与图标按钮

将下面的示例放入 `src/ui/App.vue`，配合上一节的注册代码使用。示例通过 `ui.getTheme()` 读取当前模式，订阅 `ui.onThemeChanged()` 并在卸载时取消订阅。

```vue
<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { UiCard, UiRange, UiIconButton } from '@guyantools/ui-vue';

const volume = ref(65);
const muted = ref(false);
const mode = ref<'light' | 'dark'>('light');
let unsubscribe: (() => void) | undefined;

onMounted(async () => {
  const ui = window.pluginAPI?.ui;
  if (!ui) return;
  let changed = false;
  unsubscribe = ui.onThemeChanged((theme) => {
    changed = true;
    mode.value = theme.mode;
  });
  const initial = await ui.getTheme();
  if (!changed) mode.value = initial.mode;
});
onUnmounted(() => unsubscribe?.());
</script>

<template>
  <UiCard class="volume" :data-theme="mode">
    <template #header>音量 {{ muted ? 0 : volume }}%</template>
    <UiRange
      v-model="volume"
      :min="0"
      :max="100"
      :step="1"
      aria-label="音量"
      @change="muted = false"
    />
    <UiIconButton
      :label="muted ? '恢复声音' : '静音'"
      :active="muted"
      shape="circle"
      @click="muted = !muted"
    >
      <span aria-hidden="true">{{ muted ? '🔇' : '🔊' }}</span>
    </UiIconButton>
  </UiCard>
</template>

<style scoped>
.volume {
  --gt-card-background: #fff;
  --gt-color-text: #172f30;
}
.volume[data-theme='dark'] {
  --gt-card-background: #1c2728;
  --gt-color-text: #f6f9f6;
}
.volume::part(body) {
  display: flex;
  align-items: center;
  gap: 12px;
}
.volume gt-range {
  flex: 1;
}
</style>
```

- `UiCard` 的正文用默认插槽，`#header` 和 `#footer` 可省略。没有提供的具名插槽不会生成占位元素。需要隐藏时省略整个插槽，避免传入空容器。可用的部件为 `base`、`header`、`body`、`footer`，可用变量包括 `--gt-card-background`、`--gt-card-border-color` 和 `--gt-card-shadow`。`padding="none"` 可取消默认内边距。
- `UiRange` 的 `v-model` 与 `@change` 传递数值，拖动过程中会持续更新。使用原生 `gt-range` 时读取 `gt-change` 的 `event.detail.value`。公开部件为 `base`、`track`、`fill`、`input` 和 `thumb`。
- `UiIconButton` 的默认插槽接受图标，`label` 给按钮提供可访问名称。`active` 表示选中状态，`disabled` 控制禁用，`@click` 处理点击。覆盖内部样式时使用公开部件 `::part(icon)`。

## 错误与限制

SDK 调用失败会携带稳定错误码，如 `PERMISSION_DENIED`、`QUOTA_EXCEEDED`、`INVALID_INPUT` 和 `TOOL_UNAVAILABLE`。给用户展示可理解的操作结果，日志中不要输出密钥或完整凭据。现有 Windows 示例验证不能外推到所有宿主和隔离等级；Flutter 插件执行、第三方 Node 原生模块和第三方 UtilityProcess 不属于当前支持范围。

## Windows 上的 AutoHotkey v2

完整运行的 pooled Worker 可以用 `api.autoHotkey` 启停包内脚本。用户需要单独勾选「运行 AutoHotkey v2 脚本」(`autohotkey.execute`)，默认关闭。解释器使用当前用户的系统权限，可读写文件、访问网络、控制键鼠和启动其他程序。请先检查脚本及插件来源。

将 UTF-8 编码的 `.ahk` 放在插件根目录的 `scripts/` 下。以下片段使用 `examples/autohotkey` 中的原始脚本，修改脚本或换行符后需要更新 SHA-256。

```json
{
  "permissions": ["ui.contribute", "autohotkey.execute", "system.dialog"],
  "autoHotkey": {
    "scripts": {
      "clock": {
        "path": "scripts/clock.ahk",
        "sha256": "dde89b5693276f0d76bb60195a114337101586ae1be7a501468627b47cb34e5e"
      }
    }
  }
}
```

```ts
// 从用户点击的启动按钮调用。
async function startClock() {
  let status = await api.autoHotkey.getStatus();
  if (!status.supported || status.running.includes('clock')) return;
  if (!status.available) status = await api.autoHotkey.pickInterpreter();
  if (status.available) await api.autoHotkey.start({ scriptId: 'clock', args: ['现在'] });
}

// 在停止按钮或页面卸载时调用。
const stopClock = () => api.autoHotkey.stop('clock');
```

- `getStatus()` 返回 Windows 支持情况 `supported`、是否找到解释器 `available`、是否采用手动配置 `configured`、文件名 `name?` 和当前 Worker 运行中的脚本 ID 列表 `running`。
- `pickInterpreter()` 需要额外的 `system.dialog` 权限，返回新的状态。选择可信的 `AutoHotkey64.exe` 或 `AutoHotkey32.exe`，取消时保留原配置。
- `start({ scriptId, args? })` 校验入口文件并启动脚本后返回。字符串参数可在脚本的 `A_Args` 中读取。脚本输出和语法错误可在插件日志查看。
- `stop(scriptId)` 只停止当前 Worker 启动的对应脚本。Worker 被回收、权限撤回、插件停用、工作区切换、正常退出都会触发清理。后台常驻仍需遵循已有的 `background.resident` 授权与激活策略。

详细限制与构建步骤见 [AutoHotkey 接入说明](AUTOHOTKEY.md)。

## 第三方包内 Windows 命令行工具

第三方 Windows 工具包另有一条**用户确认**路径：安装、更新和回退前由主进程核对 Worker、清单与包内 EXE 的摘要并弹出系统警告。拒绝则不启用该版本。确认只准许这份包的 Worker 在独立于 L1 共享组的执行域运行，不能自授 trusted 或替代普通 L2 审核。实际启动 EXE 还需在权限页手动勾选 `process.execute`（默认不选）。EXE **不在 JS 沙箱中**，拥有当前用户的文件和网络权限，请只安装你信任的来源。

仅支持 sandboxed pooled Worker。声明与权限必须同时出现。工具可以使用 bundled EXE，也可以声明 `external: true`，由插件页面调用 `pickExecutable` 让用户选择本机 EXE；外部模式不要求包内存在二进制。bundled 模式需要平台路径和 SHA-256，二者都可以配置固定开关白名单。例如：

```json
{
  "permissions": ["ui.contribute", "system.dialog", "files.read", "files.write", "process.execute"],
  "bundledProcesses": {
    "convert": {
      "external": true,
      "platforms": { "win32-x64": "bin/win32-x64/convert.exe" },
      "sha256": { "win32-x64": "替换成 64 位十六进制摘要" },
      "flags": ["-d", "-o", "-r"]
    }
  }
}
```

```ts
const input = await api.files.pickDirectoryGrant('read');
const output = await api.files.pickDirectoryGrant('write');
if (input && output) {
  const result = await api.process.run({
    executableId: 'convert',
    args: ['-d', { grantId: input.id, mode: 'read' }, '-o', { grantId: output.id, mode: 'write' }],
    timeoutMs: 900000,
  });
  // 同时检查 exitCode、stderr、stdout 和 truncated，不能只看退出码。
}
```

- 目录参数只支持经对话框选择的 read 或 write 根授权。不接收自由字符串、绝对路径、环境变量、工作目录或 shell。每个插件同时最多运行一个工具，最长 15 分钟，输出按流限长；返回 exitCode、signal、stdout、stderr、durationMs、truncated。字符串参数中的开关必须命中 manifest 的 flags 白名单。用 `api.process.stop()` 取消当前运行，页面卸载应释放目录授权。权限撤回、工作区切换、运行时销毁时宿主停止直接子进程。
- CLI 校验、打包和宿主安装都核对文件。启动前重新验证 EXE 字节，工作目录固定为插件包根目录，只允许加载包内随包提供的 DLL；不会加载插件目录之外的 DLL。摘要防替换，不保证程序无害。详见 [NCM 转换器](../../../examples/ncmdump-converter/README.md)。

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

获批 `ui.contribute` 的插件可以调用 `api.navigation.openPage(pageId, pageTarget?)`，在主窗口打开本插件支持主窗口模式的页面。可选的 `pageTarget` 最多 256 个字符，通过 Remote UI 的 `useWidget().pageTarget` 读取，例如用它选中卡片里点击的文章。
