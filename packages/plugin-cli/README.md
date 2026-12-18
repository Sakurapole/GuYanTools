# GuYanTools Plugin CLI

创建并发布 Vue/React 插件：

```powershell
guyantools-plugin create demo --framework vue
cd demo
pnpm install
pnpm run typecheck
pnpm run doctor --source
pnpm run test
pnpm run build
pnpm run validate
pnpm run doctor
pnpm run pack
pnpm run publish -- --dry-run
```

## Vue 首页卡片

运行 `guyantools-plugin create demo --framework vue --remote-widget` 生成一个 Remote UI v1 计数器。默认 Vue 和 React 模板均生成 Remote UI 页面（`page:main`）。Vue 使用 SDK 适配器，React 示例仅将静态 JSX 转换为 Remote UI 节点，不依赖 React DOM。

新模板使用平台 `>=1.2.0`、`schemaVersion: '1.1'`、`workerRuntime: 'pooled'` 和 `executionApiVersion: 1`。执行协议与卡片的 `remoteUiVersion: 1` 独立。只声明 `entry.worker: 'dist/worker.js'`，不提供 HTML 或 `entry.ui`。仅 `runtime: worker` 可通过 `contributes.pages` 声明 Remote UI 页面，页面和首页卡片需要 `ui.contribute`。省略 `activationEvents` 时只按命令、卡片可见、页面和事件激活。

旧 HTML、hybrid 和缺少执行协议的包会被拒绝。迁移时删除 HTML 构建输入、浏览器页面及自定义 HTML 卡片，改为在 `src/worker.ts` 导出引导函数；不要给 HTML 改扩展名。把 `window.pluginAPI` 改为注入的 `api`，移除 DOM 依赖。播放音乐需申请 `media.playback`，使用 `api.media.createPlayer` 代替 `new Audio()`。将音轨放在 `public/assets/`，并用 `asset:dist/assets/song.ogg` 引用，不依赖 Blob 的 `import.meta.url`。

```ts
import type { PluginRuntimeApi, PluginRuntimeContext } from '@guyantools/plugin-sdk';
import { registerRemoteWidgets } from '@guyantools/plugin-sdk/vue';

export async function activate(
  api: PluginRuntimeApi,
  context: PluginRuntimeContext,
  signal: AbortSignal
) {
  if (signal.aborted) return;
  const dispose = registerRemoteWidgets(api, { player: () => import('../widgets/player') });
  signal.addEventListener('abort', dispose, { once: true });
  await api.lifecycle.ready();
}
```

卡片 `player` 的逻辑键 `dist/widgets/player.js` 对应 `widgets/player.ts`，默认导出 Vue 组件，可命名导出 `css` 字符串。可通过 `widgetEntries` 指定其他源文件，同步修改 Worker 的字面量导入。Vite 将动态依赖内联到唯一的 `dist/worker.js`；`dist/worker.bundle.json` 记录卡片映射及 Worker、资源的 SHA-256，无需独立卡片文件。

`doctor --source` 检查清单和 Worker 源入口，`doctor --host-version 1.1.0 --source` 可核对旧平台拒绝新包。`dev` 对 pooled 插件预览带源码映射的构建结果；修改后重启预览。构建后运行 `validate` 或 `doctor` 复核入口和摘要，校验不会执行插件代码。

`dev` 只绑定 `127.0.0.1`，并写入 `.guyantools/plugin.dev.json`。生产包只包含 `dist/`、生产 manifest、README 和 LICENSE；manifest 不得包含 dev URL、session token、绝对路径或未声明权限。插件页面通过 `@guyantools/plugin-sdk` 使用宿主的 typed runtime API。

发布配置位于 `.guyantools/publish.json`。非 dry-run 发布会使用 `GH_TOKEN`，或当前已登录的 `gh` 会话；命令通过参数数组调用 `git` 和 `gh`，不经 shell 解析。默认 `catalogMode: "pull-request"` 会更新指定插件的 Marketplace 条目并创建 PR。使用 `catalogMode: "direct"` 时，必须同时设置 `allowDirectPublish: true`，CLI 还会用 `gh api` 验证对目录仓库的 push 权限。`--no-push` 只创建本地 tag 和包，不会创建 Release、提交 Marketplace 或发起 PR。
