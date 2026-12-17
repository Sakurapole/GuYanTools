# Hello Plugin 示例

本例展示一个按需激活的 pooled Worker 与 Remote UI 页面：Vue 页面调用沙箱 Worker 命令、使用插件私有存储、读取当前工作区摘要，并通过宿主 `network.fetch` 请求公开只读 JSON。

在仓库根目录运行：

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

在应用“插件平台”注册 `examples/hello-plugin` 目录，审阅并逐项批准 manifest 声明的权限，启用后打开 **Hello Plugin** 页面。本例要求宿主平台 `>=1.2.0`。唯一执行入口是 `dist/worker.js`，`dist/worker.bundle.json` 记录构建摘要。无需 HTML 入口或独立浏览器视图。

`src/worker.ts` 通过 `activate(api, context, signal)` 接收授权 API、注册原有两条命令，并用 `registerRemoteWidgets` 将 `page:main` 绑定到 Vue 页面。页面沿用 `/plugins/guyantools.hello-plugin/main`，首页两张卡片继续使用声明式命令。`pnpm run test` 在临时目录构建示例，使用离线 SDK Mock 验证页面与卡片，不发起公网请求。

页面演示以下宿主 API：

- `commands.execute`：调用 Worker 中注册的问候命令。
- `storage.get/set`：持久化问候次数。
- `workspace.getCurrent`：读取当前工作区摘要。
- `network.fetch`：以 GET 请求 `https://jsonplaceholder.typicode.com/todos/1`，无需密钥且只读；失败时可以独立重试。

网络请求必须声明 `network.fetch`，并经宿主的公网地址、响应大小、超时和并发检查。插件不直接使用 `fetch`、Node、Electron、shell 或宿主数据库。

## 试用首页卡片

启用 Hello Plugin 后，在首页空白处右键选择「新建组件」，类型选择「插件卡片」，在 Hello Plugin 下分别添加「快捷问候」和「问候统计」。点击「发送问候」后，刷新统计卡片即可看到首页和插件页面各自保存的问候次数。调整窗口宽度可比较固定 3 × 2 和响应式两种布局。
