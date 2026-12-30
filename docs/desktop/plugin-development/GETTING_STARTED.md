# 插件开发入门

新建 Web 插件使用 **pooled Worker + Remote UI**。Worker 在没有页面 DOM 的环境中执行，宿主负责绘制页面和卡片。插件从 `activate(api, context, signal)` 接收 API，不使用 `window.pluginAPI`、Node、Electron 或宿主数据库。

先在本地构建并运行 Mock，再在桌面端安装。核对来源和版本，选择受限运行或接受风险并完整运行，然后批准需要的 API 权限并启用。详见[开发流程](DEVELOPMENT.md)。

## Rust 原生插件快速开始

开发 Rust 窗口时，请先在仓库根目录安装依赖，然后执行以下命令。

```powershell
pnpm run build:guyantools-plugin
pnpm run guyantools-plugin native create desk-counter --id example.desk-counter --backend slint --root ..
pnpm run guyantools-plugin native dev --root ../desk-counter
```

在“添加插件”中注册生成的目录，核实来源并批准“运行原生窗口”，启用后连接同一目录的开发会话。点击“打开应用”即可检查计数器。应用内选择“Rust 原生插件”查看完整流程，仓库文档见 [Rust 原生插件开发指南](RUST.md)。

## 开发前准备

在 GuYanTools 仓库根目录安装依赖，按顺序构建插件工具链：

```powershell
pnpm install
pnpm --dir packages/plugin-sdk run build
pnpm --dir packages/plugin-vite run build
pnpm --dir packages/plugin-cli run build
```

当前 `@guyantools/plugin-cli` 与组件库包是仓库内 workspace 包。仓库内示例使用 `workspace:*`，直接复制到独立仓库前需要先改为实际可获取的包版本或本地路径。

## 从示例开始

[Hello Plugin](../../../examples/hello-plugin/README.md) 演示同一个 Worker 如何服务一个页面和两张声明式卡片。前两条命令检查类型并在临时目录构建、测试，不覆盖示例的 `dist/`。后两条命令才生成和校验实际发行文件。

```powershell
pnpm --dir examples/hello-plugin exec vue-tsc --noEmit
pnpm --dir examples/hello-plugin run test
pnpm --dir examples/hello-plugin run build
pnpm --dir examples/hello-plugin run validate
```

打开 [src/worker.ts](../../../examples/hello-plugin/src/worker.ts) 对照注册顺序：先注册问候和统计命令，再注册 `page:main`，最后报告就绪。`greeting` 卡片调用命令，`stats` 卡片读取页面与首页的累计次数。测试模拟工作区和网络重试，不访问公网。

| 示例行为                       | 需用户批准的权限                  |
| ------------------------------ | --------------------------------- |
| 显示页面、卡片及刷新统计       | `ui.contribute`                   |
| 注册和执行命令                 | `commands.execute`                |
| 保存次数、读取卡片实例偏好     | `storage.self`、`settings.self`   |
| 查看工作区、按按钮请求公开数据 | `workspace.read`、`network.fetch` |

在符合平台准入策略的宿主上，选择包含清单和 `dist/` 的项目根目录，核对来源和权限后启用。打开 Hello Plugin 页面，或在首页添加「快捷问候」和「问候统计」。如果出现 `ISOLATION_UNAVAILABLE`，先检查[准入策略与摘要](DEVELOPMENT.md)，不要增加 API 权限或改用 HTML。

## 创建自己的插件

使用 Vue 计数器模板。当前 CLI 是仓库内包，请在仓库根目录执行下面的命令，把新项目放入 `examples/` workspace：

```powershell
Set-Location examples
node ../packages/plugin-cli/dist/index.js create my-plugin --framework vue --remote-widget
Set-Location my-plugin
pnpm install
pnpm run typecheck
pnpm run test
pnpm run build
pnpm run validate
pnpm run pack
```

在本仓库 `examples/` 下创建项目时，CLI 会把 CLI 和 SDK 依赖写为 `workspace:*`。在仓库外创建时保留版本号，请确认所用仓库能提供这些包。旧模板遇到 `ERR_PNPM_FETCH_404` 时，检查项目是否在本仓库的 `examples/` 下，并将这两项开发依赖改为 `workspace:*` 再安装。

`--remote-widget` 仅支持 Vue，生成按需加载的首页卡片，不自动创建页面。如需页面，按[迁移步骤](DEVELOPMENT.md)增加 `contributes.pages` 和 `page:main`。不带此参数的 Vue/React 模板仍面向旧 HTML 运行时，不能作为当前宿主的执行示例。

## 运行与调试

`pnpm run dev` 启动只监听 `127.0.0.1` 的本地开发会话，写入 `.guyantools/plugin.dev.json`。开发态桌面启动不会编译插件；先在插件目录运行该命令，再在桌面端注册/连接本地开发目录。源码保存后 CLI 会重新构建并重新连接活动 Worker，页面下次加载即可看到更新。开发会话只在未打包桌面端有效，不要把 URL 或会话令牌写进生产清单。详见[工具链与 Mock](TOOLING.md)。

## 下一步

阅读“开发流程”了解 manifest、权限、运行时与生命周期；阅读“API 参考”核对可用方法。示例项目的源文件在 `examples/hello-plugin`，可以直接对照页面和 Worker 的调用链。
