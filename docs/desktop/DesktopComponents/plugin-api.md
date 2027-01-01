# Windows 桌面组件插件接口

GuYanTools 内置桌面整理、图标、收纳盒和通用绘制引擎。所有桌面组件插件独立分发。新安装的“扩展组件”列表为空。用户可在“插件 → 安装插件 → ZIP”选择单个插件包，或从本地目录注册含 `guyantools.plugin.json` 的工程。确认来源、授权并启用后，从插件详情的“管理组件”进入“桌面组件 → 扩展组件”。同一插件从原安装来源更新。

## 选择展示方式

| `render` | 适用场景 | 实际执行与渲染 | 例子 |
| --- | --- | --- | --- |
| `card` | 低负担的文本、数值、进度条、操作按钮 | pooled Worker 或 Rust 处理命令，内置 Slint 引擎绘制，不创建独立浏览器窗口 | [桌面时钟](../../../examples/desktop-clock/src/worker.ts) |
| `remote` | 需要自定义布局或交互 | 受限 pooled Worker 处理事件，宿主在独立窗口渲染 Remote UI v1 | [今日专注](../../../examples/desktop-focus/src/worker.ts) |
| `declarative` | 数值、进度、少量数据和单个动作 | 宿主渲染标题、说明和命令返回的数据 | [目标进度](../../../examples/desktop-focus/guyantools.plugin.json) |
| `native` | 需要低开销原生绘制、系统采样或已有 Rust 窗口 | 受信任的独立程序处理 Native Runtime v1 与窗口生命周期 | [桌面歌词](../../../native_apps/apps/desktop-lyrics/src/main.rs) |

首页 `contributes.widgets` 和 Windows 桌面 `contributes.desktopWidgets` 独立授权、挂载和释放。桌面整理、文件移动和 Explorer 接管都由内置引擎管理。第三方组件不获得桌面图标清单、内置布局、Shell 句柄、其他插件的存储或主应用设置管道。

## 共享原生卡片

已有可运行工程可直接参考[时钟](../../../examples/desktop-clock/README.md)、[便签](../../../examples/desktop-notes/README.md)、[系统资源监视](../../../examples/desktop-monitor/README.md)和 [Wallpaper Engine 控制器](../../../native_apps/apps/wallpaper-engine/README.md)。它们都单独打包。时钟、便签和资源监视由 pooled Worker 提供数据。壁纸控制器仅在用户按按钮时启动 Rust 程序，最后一个命令完成后空闲约 5 秒回收。

`card` 适合显示文本、数值、进度和少量按钮。桌面引擎复用已有 Slint 窗口、标题、配色、吸附、缩放、多屏适配与内容区穿透。每个实例都有独立名称、位置、外观和可选文本。静态视图不启动数据命令。省略 `dataCommandId` 时必须填写 `card.initial`。

在一个已有的受限 Worker 插件中合并以下清单片段。将 `org.example.counter` 替换为插件自身的 ID。清单按插件相对 ID 引用组件，命令使用完整 ID。

```json
{
  "permissions": ["ui.contribute", "commands.execute"],
  "activationEvents": ["onCommand:org.example.counter.read"],
  "contributes": {
    "desktopWidgets": [{
      "id": "progress",
      "title": "阅读进度",
      "render": "card",
      "size": { "colSpan": 4, "rowSpan": 2 },
      "minSize": { "colSpan": 3, "rowSpan": 2 },
      "card": {
        "initial": { "message": "等待读取" },
        "textLabel": "书名",
        "actions": [{ "id": "reload", "label": "重新读取" }]
      },
      "dataCommandId": "org.example.counter.read",
      "actionId": "org.example.counter.read"
    }],
    "commands": [{
      "id": "org.example.counter.read",
      "title": "读取进度",
      "visibility": "widget",
      "resultType": "object"
    }]
  }
}
```

```ts
import type { PluginDesktopCardContext, PluginRuntimeApi } from '@guyantools/plugin-sdk';

export async function activate(api: PluginRuntimeApi) {
  await api.commands.register('org.example.counter.read', async (input) => {
    const card = input as PluginDesktopCardContext;
    // 示例固定为 5 章中的第 3 章。实际进度可来自插件自己的数据。
    return { value: '3 / 5', message: card.text || '请在设置中填写书名', progress: 60 };
  });
  await api.lifecycle.ready();
}
```

数据命令收到 `trigger: "load"`。按钮统一调用 `actionId`，收到 `trigger: "action"` 和已声明的 `action`。命令参数还包含当前实例的元数据。动作来自清单，返回视图不能增加命令、传路径或插入 HTML。按钮 ID 在卡片内唯一，最长 64 个字符，格式为 `^[a-z0-9][a-z0-9.-]*# Windows 桌面组件插件接口

GuYanTools 内置桌面整理、图标、收纳盒和通用绘制引擎。所有桌面组件插件独立分发。新安装的“扩展组件”列表为空。用户可在“插件 → 安装插件 → ZIP”选择单个插件包，或从本地目录注册含 `guyantools.plugin.json` 的工程。确认来源、授权并启用后，从插件详情的“管理组件”进入“桌面组件 → 扩展组件”。同一插件从原安装来源更新。

## 选择展示方式

| `render` | 适用场景 | 实际执行与渲染 | 例子 |
| --- | --- | --- | --- |
| `card` | 低负担的文本、数值、进度条、操作按钮 | pooled Worker 或 Rust 处理命令，内置 Slint 引擎绘制，不创建独立浏览器窗口 | [桌面时钟](../../../examples/desktop-clock/src/worker.ts) |
| `remote` | 需要自定义布局或交互 | 受限 pooled Worker 处理事件，宿主在独立窗口渲染 Remote UI v1 | [今日专注](../../../examples/desktop-focus/src/worker.ts) |
| `declarative` | 数值、进度、少量数据和单个动作 | 宿主渲染标题、说明和命令返回的数据 | [目标进度](../../../examples/desktop-focus/guyantools.plugin.json) |
| `native` | 需要低开销原生绘制、系统采样或已有 Rust 窗口 | 受信任的独立程序处理 Native Runtime v1 与窗口生命周期 | [桌面歌词](../../../native_apps/apps/desktop-lyrics/src/main.rs) |

首页 `contributes.widgets` 和 Windows 桌面 `contributes.desktopWidgets` 独立授权、挂载和释放。桌面整理、文件移动和 Explorer 接管都由内置引擎管理。第三方组件不获得桌面图标清单、内置布局、Shell 句柄、其他插件的存储或主应用设置管道。

。每张卡片最多 3 个按钮，标签最长 24 个字符。标题与可编辑字段的标签各限 32 个字符，编辑文本限 1500 个字符。

| `PluginDesktopCardView` 字段 | 内容和上限 |
| --- | --- |
| `value`、`message` | 主数值 64 字，说明 256 字 |
| `body` | 最多 3000 字的可滚动纯文本。非空时显示正文，取代数值、说明和指标行 |
| `progress` | 0 至 100 的整数 |
| `rows` | 至多 6 行。每行必需 `label` 和 `value`，分别为 64 和 128 字以内的字符串，可带 `progress` |
| `refreshAfterMs` | 有数据命令的卡片可在返回值中请求 1000 至 86400000 毫秒后的下一次加载。省略即停止自动刷新 |

隐藏、折叠、停用、撤权和切换工作区都会停止相应定时任务并丢弃过期回复。恢复显示时重新取数。插件只负责生成一帧数据，无需为了共享卡片自行维持定时器。拖动期间不逐帧发送位置给插件。

## 桌面实例 API

安装身份、当前工作区、插件 ID 和组件 ID 由宿主校验。实例 ID 是不透明标识。接口需要桌面引擎运行。共享卡片可添加多张，同一工作区的每个 Web 贡献只能固定一次。单独管理窗口的 `native` 贡献使用 Native Runtime 的窗口接口。

| 调用 | 授权和行为 |
| --- | --- |
| `api.desktop.list()`、`get(instanceId)` | `ui.contribute`。只返回当前安装的自有实例。字段包括 `widgetId`、`instanceId`、`render`、`title`、`bounds`、`active`、`visible`、`locked`、`folded`、`clickThrough`。仅共享卡片有外观，声明了 `textLabel` 才能读取文本 |
| `api.desktop.onChanged(listener)` | `ui.contribute`。返回取消订阅函数。`desktop.instance` 事件只包含 `widgetId`、`instanceId` 和 `kind`，变化类型为 `created`、`updated` 或 `removed`。停止时释放监听 |
| `api.desktop.publish(instanceId, view)` | `ui.contribute`。只更新活跃共享卡片，每实例两次推送至少间隔 100 毫秒。命令执行中直接返回命令结果 |
| `api.desktop.refresh(instanceId)` | `ui.contribute`。活跃的共享卡片和声明式 Web 组件重取数据命令，Remote UI 组件请求重同步。静态卡片可使用 `publish` |
| `api.desktop.pin(widgetId)`、`unpin(instanceId)` | 另需用户勾选 `desktop.instances.manage`。固定返回实例，移除后原实例 ID 失效 |
| `api.desktop.update(instanceId, patch)` | 另需 `desktop.instances.manage`。Web 和共享卡片可修改 `bounds`、`visible`、`clickThrough`。共享卡片还可修改 `title`、`folded`、`locked`、`appearance` 和已声明的 `text` |
| `setBounds`、`setAppearance`、`setVisible` | `api.desktop` 下的快捷方法，授权同 `update`。第一个参数为实例 ID，第二个为局部尺寸位置、外观或布尔值。返回宿主实际应用的实例 |

`visible` 表示单卡开关，`active` 表示当前可以接收数据。坐标使用相对所在屏幕工作区左上角的逻辑像素。宿主按屏幕和声明的尺寸范围限制 `x`、`y`、`width`、`height`。共享卡片默认 336 × 194，最小 264 × 164，最大 1600 × 1200。锁定时不允许修改位置或尺寸。外观支持 `customColor`（`#RRGGBB` 或 `null` 还原）、`opacity`（30 至 100）、`radius`（0 至 30）和 `border`。

`api.widgets.refresh(widgetId, instanceId?)` 仍支持首页。与首页组件同名且省略实例 ID 时优先刷新首页。需要指定桌面实例时推荐使用 `api.desktop.refresh`。卸载后重装同一 ID 的插件，用户须在原卡片确认重新连接，插件才能取得新实例。旧内置布局迁移为待连接的卡片，只有匹配的插件已安装、启用且有权限时才显示。导出的布局含组件文本，不含任何插件程序。

### Rust 接入共享卡片

受信任的 `native-ui` 插件也可以提供 `card`。清单另需 `ui.native-window` 并用 `windowId` 绑定角色为 `desktop-widget` 的窗口声明。绘制由内置引擎完成，插件处理 `GuyanApp::try_recv_request()` 收到的命令并用 `request.respond` 返回视图。Rust 端命令 ID 已去掉插件前缀。纯卡片提供方无需构造自己的窗口。

`GuyanApp::desktop()` 提供 `list`、`get`、`pin`、`unpin`、`update`、`set_bounds`、`set_appearance`、`set_visible`、`publish`、`refresh`。同步方法需要在 UI 线程之外调用。通过 `AppEvent::DesktopChanged` 接收变化。参见[可运行的 Rust 读取示例](../../../native_apps/crates/app-sdk/examples/desktop_card.rs)和[完整的壁纸插件清单](../../../native_apps/apps/wallpaper-engine/guyantools.plugin.json)。原生程序拥有当前用户的系统权限，安装前请核对来源。

## 系统资源监视示例

打开「桌面组件 → 扩展组件 → 开发桌面组件」可在应用内搜索这份文档。需要 CPU 和内存占用趋势时，可直接使用 [desktop-resources](../../../examples/desktop-resources/README.md) 的受限 Worker。完整工程位于 `examples/desktop-resources`，包含清单、视图、采样循环和离线测试。

在插件清单中声明以下字段，并让用户在安装时勾选「读取系统资源用量」。该权限默认关闭，界面权限本身不允许读取采样值。

```json
{
  "permissions": ["ui.contribute", "system.metrics.read"],
  "activationEvents": ["onWidgetVisible:usage"],
  "entry": { "worker": "dist/worker.js" },
  "contributes": {
    "desktopWidgets": [{
      "id": "usage",
      "title": "系统用量",
      "render": "remote",
      "entry": "dist/worker.js",
      "size": { "colSpan": 4, "rowSpan": 2 }
    }]
  }
}
```

`api.system.getResourceUsage()` 无参数，返回 `Promise<PluginSystemResourceUsage>`。下面的函数演示一次读取，挂载、更新和退出请参阅 `examples/desktop-resources/src/worker.ts`。

```ts
import type { PluginRuntimeApi } from '@guyantools/plugin-sdk';

async function readLabels(api: PluginRuntimeApi) {
  const { sampledAt, cpuPercent, memoryPercent } = await api.system.getResourceUsage();
  const label = (value: number | null) => value === null ? '—' : value + '%';
  return { sampledAt, cpu: label(cpuPercent), memory: label(memoryPercent) };
}
```

| 字段 | 含义 |
| --- | --- |
| `sampledAt` | 采样时的 Unix 毫秒时间戳。整机一秒内的调用共用一次采样。遇到相同时间戳可跳过重复绘制。 |
| `cpuPercent` | 整机 CPU 忙碌时间占比，整数 0 到 100。尚无两次有效读数、计数器回退、核心数变化或采样间隔超过五秒时返回 `null`。 |
| `memoryPercent` | 物理内存已用比例，整数 0 到 100。无法获得有效容量时返回 `null`。 |

宿主逐次检查清单、运行时和用户当前授权，检查通过后才读取缓存。没有授权或运行时失效时停止请求。不要把 `null` 当成 0。接口不提供进程列表、路径、设备信息或分核明细。调用本身不会启动后台采样服务。

示例每 1.2 秒读取一次。所有会话不可见时取消定时器并丢弃迟到的结果。恢复时重新采样。挂载和重同步发送完整快照，其他更新用 `setText` 和 `setProperty` 提交差量。未确认帧存在时只保留最新数据。

## 专注计数与声明式进度示例

下方是[桌面专注示例](../../../examples/desktop-focus/README.md)的完整清单。两个贡献共用一个 Worker。可只保留其中一种，删除未使用的命令与权限。只渲染 Remote UI 时无需命令权限。示例选择受限运行，使用自身存储保存当日计数。

```json
{
  "schemaVersion": "1.1",
  "id": "org.example.desktop-focus",
  "name": "desktop-focus",
  "displayName": "桌面专注",
  "version": "0.1.0",
  "description": "无需网络的专注计数与目标进度。",
  "pluginApiVersion": "1.0.0",
  "uiApiVersion": "1.0.0",
  "hostVersionRange": ">=1.2.0",
  "trustLevel": "sandboxed",
  "runtime": "worker",
  "workerRuntime": "pooled",
  "executionApiVersion": 1,
  "activationEvents": [
    "onWidgetVisible:focus",
    "onCommand:org.example.desktop-focus.summary",
    "onCommand:org.example.desktop-focus.finish"
  ],
  "entry": {
    "worker": "dist/worker.js"
  },
  "permissions": [
    "ui.contribute",
    "commands.execute",
    "storage.self"
  ],
  "capabilities": [],
  "contributes": {
    "desktopWidgets": [
      {
        "id": "focus",
        "title": "今日专注",
        "description": "每完成一次专注就点一下，按本地日期记录。",
        "render": "remote",
        "entry": "dist/worker.js",
        "size": {
          "colSpan": 4,
          "rowSpan": 2
        },
        "minSize": {
          "colSpan": 3,
          "rowSpan": 2
        }
      },
      {
        "id": "summary",
        "title": "目标进度",
        "description": "以 8 次专注为每日目标。",
        "render": "declarative",
        "dataCommandId": "org.example.desktop-focus.summary",
        "actionId": "org.example.desktop-focus.finish",
        "actionLabel": "完成一次",
        "size": {
          "colSpan": 4,
          "rowSpan": 2
        }
      }
    ],
    "commands": [
      {
        "id": "org.example.desktop-focus.summary",
        "title": "读取专注进度",
        "visibility": "widget"
      },
      {
        "id": "org.example.desktop-focus.finish",
        "title": "记录一次专注",
        "visibility": "widget"
      }
    ]
  }
}
```

### Worker、视图与命令

- 在 `src/worker.ts` 导出具名 `activate(api, context, signal)`。先注册 `api.remoteUI.onMessage` 和命令处理器，再调用 `api.lifecycle.ready()`。构建产物为单一、自包含的 `dist/worker.js`，不允许浏览器 HTML、Node、远程脚本或独立网页入口。
- `remote.entry` 是 `dist/` 下的相对 `.js` 模块键。示例直接指向 `dist/worker.js`。其他模块的实现应从 Worker 内导入并打包，宿主不会把键当作页面地址。生成的 `dist/worker.bundle.json` 分开记录 `widgets` 和 `desktopWidgets` 的模块映射，并验证 Worker 和资源摘要。旧索引未记录桌面映射时，只兼容直接使用 Worker 入口的桌面声明。
- `onWidgetVisible:<id>` 触发 Remote UI 组件激活。用 `widgetId` 选择界面，以 `sessionId` 隔离本次挂载的状态。收到 `mount` 后通过 `api.remoteUI.send` 提交快照，再按修订号发送补丁或快照。处理 `ack`、`resync`、`resize`、`visibility`、`event`、`dispose`。检查输入序号，隐藏时停掉不必要的采样，退出时释放定时器和订阅。可复用[Remote UI 开发说明](../plugin-development/API_REFERENCE.md)中的 Vue 适配器。
- 声明式组件省略 `entry` 和 `windowId`。`dataCommandId` 在加载时执行，只有数据命令时显示“刷新”。`actionId` 指定按钮命令，`actionLabel` 仅在有动作时有效。每个命令均需在本插件的 `contributes.commands` 中声明，允许 `widget` 来源，并有对应的 `onCommand:<完整命令 ID>` 或通用命令激活事件。
- 宿主向命令传递 `{ widgetId, instanceId, trigger, colSpan, rowSpan }`，其中 `trigger` 为 `load` 或 `action`。命令返回 `PluginWidgetView`。桌面端读取 `value`、`message`、0 到 100 的 `progress`、最多 16 条 `rows`，每个文本字段上限 512 个 UTF-16 代码单元。点击动作后使用该命令的返回值更新视图。同一插件的数据变化时可调用 `api.widgets.refresh`，由宿主通知匹配的桌面实例。
- 展示窗口不激活键盘焦点，适合鼠标按钮与只读内容。窗口受 `contextIsolation` 和沙箱保护，不加载主应用 preload，不提供 Node、任意页面跳转或 `webview`。每个已显示的 Web 组件有独立窗口，Worker 可以共享。优先使用事件驱动数据，减少隐藏页面和定时器的开销。

## Rust 原生示例

下面的[桌面歌词清单](../../../native_apps/apps/desktop-lyrics/guyantools.plugin.json)对应可运行的原生插件。处理本地歌词的文件和媒体权限属于示例自身的业务需求。开发系统资源监视器时可删去不需要的授权，按可见状态调节本机采样频率。

```json
{
  "schemaVersion": "1.1",
  "id": "guyantools.desktop-lyrics",
  "name": "guyantools.desktop-lyrics",
  "version": "0.1.0",
  "displayName": "桌面歌词",
  "description": "在置顶窗口中载入 LRC 歌词，跟随系统媒体播放进度逐行显示。",
  "pluginApiVersion": "1.0.0",
  "hostVersionRange": ">=1.1.0",
  "trustLevel": "trusted",
  "runtime": "native-ui",
  "entry": {},
  "permissions": [
    "ui.native-window",
    "ui.contribute",
    "commands.execute",
    "media.preview",
    "system.dialog",
    "files.read"
  ],
  "capabilities": [],
  "contributes": {
    "desktopWidgets": [
      {
        "id": "lyrics",
        "title": "桌面歌词",
        "description": "显示本地 LRC 歌词并跟随系统媒体进度。",
        "render": "native",
        "windowId": "lyrics",
        "alwaysOnTop": true
      }
    ],
    "commands": [
      {
        "id": "guyantools.desktop-lyrics.open",
        "title": "打开桌面歌词"
      }
    ]
  },
  "nativeUi": {
    "backend": "slint",
    "protocolVersion": 1,
    "tokensVersion": "1.0.0",
    "entry": {
      "win32": "bin/desktop-lyrics.exe"
    },
    "windows": [
      {
        "id": "lyrics",
        "role": "desktop-widget",
        "alwaysOnTop": true,
        "frameless": true,
        "transparent": true
      }
    ]
  }
}
```

- `native` 只用于 `trusted`、`native-ui`，每项 `windowId` 必须引用同名 `nativeUi.windows[].role = "desktop-widget"` 窗口。由宿主校验受管入口，原生插件自行创建窗口、设置置顶或穿透属性、保存几何位置。
- Native Runtime v1 的 `runtime.window.action` 向插件进程发送 `show`、`focus`、`hide`、`close`。同一插件多个窗口共享入口。收到关闭或连接中断应释放采样、播放事件和窗口资源。基础设置也保留原生窗口控制。详见[Rust 原生插件开发指南](../plugin-development/RUST.md)。
- 本机程序以当前用户权限运行。宿主权限只约束宿主提供的服务，安装前须核对可执行文件来源。Web 和原生贡献各自使用匹配的运行时。

## 主题和窗口材质

桌面组件无需添加新权限即可跟随主应用外观。设置页的“主题模式”和“表面模式”可以独立改变。组件应保留当前实例、输入状态和计时进度。

宿主发送的 `surfaceMode` 可为 `normal`、`acrylic` 或 `liquid-glass`。收纳盒与共享卡片的 `material` 还支持 `followApp`。选择「跟随主应用」时应用当前材质，指定单项材质后，切换主应用外观仍保留该选择。原生组件的液态玻璃沿用系统合成与定向高光，Web 容器通过主题变量提供相应的底色、边缘和阴影。

| 展示方式 | 由谁处理外观 |
| --- | --- |
| 共享原生卡片 | 引擎绘制按钮、进度、文字和背景。默认跟随主应用，用户可指定单个组件的配色及材质。插件继续提供数据和动作。 |
| 声明式 Web | 宿主绘制窗口、操作按钮和进度条，切换主题时无需刷新数据。 |
| Remote UI | 桌面窗口根节点提供主应用的 CSS 变量，组件通过继承获取。插件自定义样式可使用下表的变量。 |
| 独立原生窗口 | 在已有事件循环处理 Rust SDK 的 `AppEvent::Theme` 和 `AppEvent::SurfaceMode`。独立保存当前模式和材质，在窗口创建、重新显示和变化时更新。 |

| 用途 | CSS 变量 |
| --- | --- |
| 主按钮背景、悬停、文字 | `--ui-button-primary-bg`、`--ui-button-primary-hover-bg`、`--ui-button-primary-text` |
| 通用 UI 主题的后备颜色 | `--gt-color-primary-action`、`--gt-color-primary-action-hover`、`--gt-color-primary-action-text` |
| 文字和边框 | `--ui-text-primary`、`--ui-text-secondary`、`--ui-border-subtle` |
| 内容面板 | `--ui-surface-panel`、`--ui-surface-panel-muted` |

可参照[今日专注](../../../examples/desktop-focus/src/worker.ts)的按钮和[系统资源监视](../../../examples/desktop-resources/src/view.ts)的图表。宿主不会替换第三方插件自行绘制的固定颜色。Web 宿主在上下文和现有 `desktop:theme` 消息中同步 `theme` 与 `surfaceMode`，该通道仅用于受管窗口。插件无需访问 Electron 或读取整个应用配置。

仓库内的 Rust/Slint 应用可以选择 `guyantools-native-ui-kit-slint` 的 `desktop-appearance` 功能。该功能在构建时读取仓库内的主应用主题表。独立分发的二进制运行时不依赖样式源文件。参考[桌面歌词](../../../native_apps/apps/desktop-lyrics/src/main.rs)，获得有效窗口句柄后再应用系统材质。桌面分层卡片由原生引擎实时合成，保留圆角、图标和鼠标穿透区域。

## 约束与生命周期

| 项目 | 约定 |
| --- | --- |
| 身份 | 每个插件最多 32 项。相对 ID 在插件内唯一，符合 `^[a-z0-9][a-z0-9.-]*$`，不带插件 ID 前缀。ID 和普通标题最长各 128 个 UTF-16 代码单元，共享卡片标题最长 32 字，说明最长 1024 个。 |
| 权限 | 所有组件需声明并获批 `ui.contribute`。原生窗口还需 `ui.native-window`，声明式命令还需 `commands.execute`。只声明 UI 无需额外业务 `capabilities`。 |
| 尺寸 | `size`、`minSize`、`maxSize` 包含整数 `colSpan` 和 `rowSpan`，各取 1 到 12 且上下界有效。Web 默认 4 × 2，即 336 × 194 DIP。初始宽度取 200 与列数 × 84 中较大值，高度取 118 与行数 × 78 + 38 中较大值，按屏幕工作区限制。 |
| 穿透与层级 | Web 组件使用 `clickThrough: true` 时整个窗口忽略鼠标，移除需从管理页操作。Web 窗口始终挂在桌面，`alwaysOnTop` 不会使它覆盖普通应用。内置文件盒的内容区穿透单独配置，保留标题、菜单和合并标签。 |
| 固定 | 同一工作区每个 Web 贡献固定一次，最多同时显示 12 个。宿主保存安装身份、工作区、实例、位置和尺寸。首次摆放时尽量避开现有卡片，手动位置变化合并 350 ms 后保存。 |
| 分辨率变化 | 宿主按屏幕 ID 和原工作区投影 Web 窗口。显示器、缩放或可用区域变化时合并 100 ms 内的通知。原屏幕暂时不可用时回到主屏，恢复后按原位置和尺寸重算。临时缩小不会覆盖已保存的偏好。旧记录在下次手动摆放时补充屏幕信息。Remote UI 通过既有 `resize` 获取实际可用尺寸。 |
| 隐藏与恢复 | 隐藏桌面组件会关闭 Web 窗口并释放会话，重新显示时按记录重新挂载。切换工作区时只读取目标工作区记录。禁用或撤权会回收窗口，重新启用且仍有权限时可恢复。用户移除固定或卸载并清除数据后移除相应记录。 |
| 双击桌面空白处 | 启用后，双击会同时隐藏组件与桌面图标。独立原生组件使用已有的 `AppEvent::Window(WindowAction::Hide)` 和 `WindowAction::Show`。收到 Hide 时隐藏窗口并暂停绘制，保留会话以便恢复。宿主只恢复本次隐藏且仍获授权的同一进程。Native Runtime v1 按进程控制显隐，仅当所有窗口均为已注册的 `native` 桌面组件时联动，避免误隐藏普通工具窗口。 |
| 访问范围 | 主窗口使用 `listContributions().desktopWidgets` 读取已批准的 `pluginId`、`pluginName` 和 `contribution`。窗口请求还需核验 WebContents、工作区、安装身份和组件 ID。第三方不接收其他插件的实例位置或文件拖放。 |

## 构建与验证

从仓库根目录执行。安装时选择含清单的插件根目录，保留其下的 `dist` 或 `bin`。插件目录移动后需重新注册。

```powershell
pnpm run build:guyantools-plugin
pnpm --dir examples/desktop-clock run pack
pnpm --dir examples/desktop-notes run pack
pnpm --dir examples/desktop-monitor run pack
pnpm --dir examples/desktop-focus run pack
pnpm run guyantools-plugin native pack --root native_apps/apps/wallpaper-engine
pnpm run guyantools-plugin native pack --root native_apps/apps/desktop-lyrics
pnpm --dir examples/desktop-resources run build
pnpm --dir examples/desktop-resources run validate
pnpm --dir examples/desktop-resources run test
pnpm --dir examples/desktop-resources run pack
pnpm --dir examples/desktop-focus run build
pnpm --dir examples/desktop-focus run validate
pnpm --dir examples/desktop-focus run test
pnpm run guyantools-plugin native doctor --source --root native_apps/apps/desktop-lyrics
pnpm run native-app:build desktop-lyrics
```

[SDK 类型和校验器](../../../packages/plugin-sdk/src/desktop_widgets.ts)与[主应用窗口管理](../../../desktop/src/main/plugin-host/desktop_windows.ts)给出完整字段和运行范围。共享实例的完整类型见 [TypeScript SDK](../../../packages/plugin-sdk/src/desktop_instances.ts) 和 [Rust SDK](../../../native_apps/crates/app-sdk/src/desktop.rs)。
