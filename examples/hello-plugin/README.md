# Hello Plugin 示例

本例展示一个完整的 `hybrid` 插件链路：Vue 页面调用沙箱 Worker 命令、使用插件私有存储、读取当前工作区摘要，并通过宿主 `network.fetch` 请求公开只读 JSON。

在仓库根目录运行：

```powershell
pnpm install
pnpm --dir packages/plugin-cli run build
pnpm run build:ui-vue
pnpm --dir examples/hello-plugin run build
pnpm --dir examples/hello-plugin run validate
```

在应用“插件平台”注册 `examples/hello-plugin` 目录，审阅并逐项批准 manifest 声明的权限，启用后打开 **Hello Plugin** 页面。生产入口由构建生成：`dist/index.html` 和 `dist/worker.html`。第三方 Worker 必须使用沙箱 HTML 入口，裸 JS 会被拒绝。

页面演示以下宿主 API：

- `commands.execute`：调用 Worker 中注册的问候命令。
- `storage.get/set`：持久化问候次数。
- `workspace.getCurrent`：读取当前工作区摘要。
- `network.fetch`：以 GET 请求 `https://jsonplaceholder.typicode.com/todos/1`，无需密钥且只读；失败时可以独立重试。

网络请求必须声明 `network.fetch`，并经宿主的公网地址、响应大小、超时和并发检查。插件不直接使用 `fetch`、Node、Electron、shell 或宿主数据库。
