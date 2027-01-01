# 插件开发工具与试验场

## Rust 工具链

从仓库根目录运行 `pnpm run build:guyantools-plugin` 和 `pnpm run guyantools-plugin native --help`。Rust 应用使用 Cargo 和原生窗口，在插件管理中注册、授权并连接开发会话。参见 [Rust 原生插件开发指南](RUST.md)。

## 从 Web 项目开始

新建共享运行时项目，用下节的 `--remote-widget`。无此选项的 Vue 和 React 模板仍生成 HTML 入口，只用于维护旧项目；旧清单通过校验不表示能在当前桌面端创建视图。

新模板的 `pnpm test` 运行 `tests/plugin.test.mjs`。测试使用当前 SDK 的 `createPluginMock`，请确认 SDK 包已导出该函数。`guyantools-plugin test` 先执行源码诊断，再用 Node 的 `--test` 运行 `tests/` 下直属的 `*.test.js`、`*.test.cjs` 和 `*.test.mjs`。这些文件以当前用户身份执行，只对可信项目运行。校验和打包不会执行这些测试。

本地测试、构建、打包均可能运行项目代码或构建脚本，只对可信源码执行。CLI 不会将新建项目加入平台的 `approved_workers.json`，也没有用开发令牌替代平台审核的通道。

## 创建 Remote UI v1 计数器

使用同一版的 `@guyantools/plugin-cli`、`@guyantools/plugin-vite` 和 `@guyantools/plugin-sdk`（当前仓库包版本均为 `1.0.0`）。确认 SDK 导出 `@guyantools/plugin-sdk/vue`，项目安装 Vue 3.5 或以上版本。`--remote-widget` 仅支持 Vue。

```powershell
guyantools-plugin create counter-demo --framework vue --remote-widget
cd counter-demo
pnpm install
pnpm run typecheck
pnpm exec guyantools-plugin doctor --source
pnpm run test
pnpm run build
pnpm run validate
pnpm exec guyantools-plugin doctor
```

先在本地做 Mock。安装时选择运行方式、批准权限并启用，再添加首页卡片。详见[开发流程](DEVELOPMENT.md)和[完整指南第 8.2 节](FULL_GUIDE.md)。

构建工具默认把 `dist/widgets/counter.js` 映射到项目内的 `widgets/counter.ts`，可在 `defineGuYanPluginConfig` 的 `widgetEntries` 中按卡片 ID 指定其他源文件。遇到 `PLUGIN_BUILD_ENTRY_MISSING` 时先检查路径；若提示 `missing lazy worker import`，检查 Worker 是否用字面量 `import("../widgets/counter")` 导入了这个模块。模块必须有默认导出。只把文件复制到 `dist` 不会建立加载关系。

## 单模块产物与摘要

`build` 以 ES 模块方式生成 `dist/worker.js`，将可静态解析的动态导入内联，不依赖其他运行时分块。`dist/widgets/counter.js` 是逻辑键，不是第二个文件。不要把 `index.html`、`worker.html` 或 widgets 加为 Rollup 多入口，不要依赖 Blob 的 `import.meta.url`。资源可以从 `public/assets/` 复制或在 Vite 中输出到 `assets/`，运行时用 `asset:dist/assets/<文件名>` 引用。

| 文件或字段 | 校验内容 |
| --- | --- |
| `dist/worker.js` | 导出 `activate`；不能保留外部模块、未解析动态导入或 HTML 引导脚本。 |
| `dist/worker.bundle.json` | `executionApiVersion: 1`、`workerSha256`、`widgets`（卡片 ID → 逻辑键）和 `assets`（包相对路径 → SHA-256）。 |
| `guyantools.plugin.json` | `entry.worker` 唯一，路径相对插件根目录。 |
| ZIP 与市场摘要 | 包摘要用于发行校验；平台执行准入另查最终 Worker 字节、来源和 ID。 |

在桌面端选择「插件 → 安装插件 → ZIP」，即可安装 `guyantools-plugin pack` 生成的压缩包。插件清单和入口应位于 ZIP 根目录，或同一个顶层文件夹内。安装完成后确认权限，再启用插件。宿主会把文件保存到自己的插件目录。如果打包时生成了 `signature.json`，请将它和对应的 ZIP 放在同一目录供签名校验。

在插件目录核对正式构建结果，以下命令只读文件，不更新审批：

```powershell
(Get-FileHash -Algorithm SHA256 ./dist/worker.js).Hash.ToLowerInvariant()
(Get-Content -Raw ./dist/worker.bundle.json | ConvertFrom-Json).workerSha256
```

两行应一致。SDK、依赖、源码映射和构建选项都可能改变摘要。安装本地新产物时重新确认运行方式即可。

`pnpm run dev` 启动本地预览并生成带源码映射的模块。`.guyantools/plugin.dev.json` 中的 `workerUrl` 指向 `/worker.js`；兼容字段 `uiUrl` 指向清单，不是页面地址。CLI 监听源码变化，重新构建后通过 DevChannel 重新连接活动 Worker；桌面端开发模式会从开发会话读取 Worker，而不是重新编译所有插件。正式交付要重新 `build`、`validate`、`pack`，不要直接使用预览文件。

## 编辑器补全与版本诊断

新项目自动生成 `guyantools.plugin.schema.json`。已有项目在插件目录运行 `guyantools-plugin schema`，再在 `guyantools.plugin.json` 的顶层增加 `"$schema": "./guyantools.plugin.schema.json"`。支持 JSON Schema 的编辑器可提示沙箱权限、贡献类型、事件、命令参数、卡片入口和 1–12 格尺寸。升级工具后重新生成。命令覆盖同名生成文件。用 `guyantools-plugin schema --stdout` 只输出 JSON。

`doctor --source` 在构建前检查清单及 pooled 的 `src/worker.ts`，提示缺少 `activate`、直接访问 DOM 或使用 `api.media.createPlayer` 却缺少权限等问题。它不运行插件，也不能证明整个依赖图安全。`build` 还会检查模块图。`doctor` 和 `validate` 检查实际产物；如有索引，还会核对映射和摘要。`remoteWidgets` 列出 ID、入口和节点协议版本。只有旧包才按文件查找独立卡片入口。

诊断基准为宿主平台 `1.2.0`、Plugin API `1.0.0` 和 UI API `1.0.0`。pooled 要求清单 `1.1`、执行协议 `1`，推荐 `hostVersionRange: ">=1.2.0"`。用 `pnpm exec guyantools-plugin doctor --host-version 1.1.0 --source` 做反例，应报告版本不兼容并返回非零状态。Schema 辅助编辑，不是宿主准入检查。

## 用 Mock 验证交互

```js
import { createPluginMock } from '@guyantools/plugin-sdk'
const mock = createPluginMock({
  pluginId: 'example.demo', permissions: ['ui.contribute', 'storage.self'],
  widget: { widgetId: 'tasks', instanceId: 'a', colSpan: 4, rowSpan: 2 }
})
const off = mock.api.events.on('widget.resized', event => console.log(event.data.colSpan))
try {
  mock.resize(6, 4)
  mock.setTheme('dark')
  await mock.api.storage.set('count', 1)
  mock.setPermission('storage.self', false)
  await mock.api.storage.get('count').catch(() => console.log(mock.calls.at(-1)))
} finally {
  off()
  mock.dispose()
}
```

每个实例拥有独立的内存、授权和订阅。`getContext()` 返回当前授权。`ui.getTheme`、`ui.onThemeChanged`、`workspace.getCurrent`、`commands.register`、`commands.execute`、`storage.batch`、`settings.get` 和 `settings.set` 可在本地模拟。`mock.emit(name, data)` 向当前实例的订阅者投递测试数据，缺少授权时返回 false。`mock.calls` 最多保留 100 项，包含操作、结果和耗时。`mock.clearCalls()` 清空记录。`onCall` 可接收独立的诊断快照。记录中不保存实参、结果内容或异常文本。

`lifecycle.ready` 和 `logger.info` 等调用在本地结束。诊断时需要区分权限拒绝和未实现的宿主操作。`knowledgeEditor.getDocumentContext`、`models.listPython`、`data.getCapabilities`、`navigation.openRoute`、`android.devices`、`network.fetch`、`files.read`、`downloads.direct`、`media.preview`、`system.showNotification`、`jobs.list`、`secrets.get` 和 `capabilities.invoke` 等实际宿主行为需另做沙箱集成测试。Mock 不会访问真实设备、文件、网络、密钥或原生服务。

### 用 Mock 测试 Remote UI

`createPluginMock({ pluginId, permissions: ['ui.contribute'] })` 返回模拟宿主。用同一个实例的 `mock.dispatchRemote(mountOrInput)` 发挂载或输入消息，`mock.remoteTree(sessionId)` 读取已提交树的副本。Mock 会校验帧并自动确认，不需要手动发送 `ack`。首帧前或销毁后读取结果为 `undefined`。

将下面的测试放在 `tests/remote.test.mjs`，用 `pnpm test` 运行。这里用 Vue 的 `h` 代替 `.vue` 导入，以便 Node 直接执行。

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate, setTimeout } from 'node:timers/promises';
import { h, ref } from 'vue';
import { createPluginMock } from '@guyantools/plugin-sdk';
import { registerRemoteWidgets } from '@guyantools/plugin-sdk/vue';

test('点击计数器', async t => {
  const pluginId = 'demo.counter', sessionId = 'card-1';
  const mock = createPluginMock({ pluginId, permissions: ['ui.contribute'] });
  const stop = registerRemoteWidgets(mock.api, {
    counter: async () => ({ default: { setup() {
      const n = ref(0);
      return () => h('button', { onClick: () => n.value++ }, String(n.value));
    } } }),
  });
  t.after(() => { stop(); mock.dispose(); });
  mock.dispatchRemote({ type: 'mount', version: 1, pluginId, sessionId,
    widgetId: 'counter', instanceId: 'first', width: 320, height: 160,
    colSpan: 4, rowSpan: 2, visible: true, interactive: true, theme: 'light', locale: 'zh-CN' });
  await setImmediate(); // 等待异步加载器发出首帧
  const button = mock.remoteTree(sessionId).root.children[0];
  mock.dispatchRemote({ type: 'event', sessionId, name: 'click', sequence: 1,
    nodeId: button.id, bindingId: button.events.click });
  await setTimeout(60); // 等待下一批补丁
  assert.equal(mock.remoteTree(sessionId).root.children[0].children[0].text, '1');
  mock.dispatchRemote({ type: 'dispose', sessionId });
  assert.equal(mock.remoteTree(sessionId), undefined);
});
```

[Hello 测试](../../../examples/hello-plugin/tests/hello.test.mjs)在临时目录构建并加载单文件模块，挂载 `page:main`，检查命令、卡片设置、工作区、网络重试和取消清理。网络响应由测试提供；Mock 不绘制 DOM，也不验证真实隔离、授权或音频。请在真实首页检查容器布局、图片、键盘与滑杆，并用两个实例验证状态隔离。

## 插件平台的试验场

打开「插件平台 → 试验场」，修改 `PluginWidgetView` 的 JSON。`value` 可为数字或文本，`message` 是文本，`progress` 取 0–100，`rows` 最多 12 行。试验场只渲染声明式数据，不执行插件 HTML。切换主题或行列数，检查短内容、长标题和窄卡片的显示。选中事件后切换对应授权并发送事件。公共事件无需授权。可用 `plugin.stateChanged` 验证存储允许和拒绝两条路径。记录区域展示最近 50 次模拟调用和平均耗时。真实 CPU 和内存请在插件调试面板的运行时资源区观察。

## 仓库一致性检查

Web 插件的原生核心通过 api.nativeCore.invoke() 和 api.nativeCore.onEvent() 调用。它需要独立的 native.execute 权限，业务插件自行声明方法和原生制品。

[蓝牙音频接收器](../../../examples/bluetooth-audio-receiver/README.md) 演示了如何在 Vue 页面中控制 Windows 长连接、订阅设备状态并释放资源。它在打包时生成清单，使用较短的程序路径并保留完整的 SHA-256 校验。验证这类插件时应从 ZIP 安装后再测试系统 API，因为实际安装路径包含插件 ID 和版本目录。

在仓库根目录运行 `guyantools-plugin check-api`，或将仓库路径作为第一个参数。它检查 SDK 导出、运行时请求通道、IPC 权限、权限矩阵、事件和扩展点补全、API 版本、示例清单以及文档中的 SDK 命名空间和命令。它读取源码中的静态声明，动态生成的通道和实际处理行为仍需集成测试。更新公共契约时同步检查 `packages/plugin-cli/src/catalog.ts`、Schema、模板、示例和 API 文档。
