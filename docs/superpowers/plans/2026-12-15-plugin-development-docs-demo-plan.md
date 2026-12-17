# 插件开发文档与 Demo 预览实施计划

> 对应设计：`docs/superpowers/specs/2026-12-15-plugin-development-docs-demo-design.md`
> 日期：2026-12-15
> 状态：实现完成；测试与构建未运行

## 实施任务

### A. 示例插件扩展

- [x] 扩展 `examples/hello-plugin` manifest，申请 `workspace.read` 和 `network.fetch`。
- [x] 更新 Vue UI，展示 command、storage、workspace、network 的真实结果、加载态和错误态。
- [x] 网络使用 JSONPlaceholder 公开只读 GET；失败可独立重试，其他能力保持可用。
- [x] 更新 README，使本地构建、权限和 API 流程与行为一致。

### B. 示例运行资源

- [x] 新增根级构建脚本：构建 Hello 插件并将 Manifest + dist 输出到 `desktop/resources/plugin-development-demo`。
- [x] 将生成目录加入 `.gitignore`。
- [x] 在桌面 start、package、make、增量启动和直接 build app 的依赖链中生成该资源。
- [x] 把资源目录加入 Electron Forge 与 electron-builder 的 extra resources。
- [x] 不提交任何插件 dist、zip 或 node_modules。

### C. 固定 Demo Host API

- [x] 在 plugin host contract 增加不接受任意路径的 `prepareDevelopmentDemo` typed API。
- [x] 在 main PluginHost 定位开发/打包资源，校验固定 ID 和 sandboxed Manifest 后注册 local Demo。
- [x] 检查相同插件 ID 的既有来源；只复用正确 Demo 来源，冲突时显式失败且不覆盖。
- [x] 在 preload、IPC 同步公开 API，保持 renderer 不接触 Node/path/process。
- [x] 注册时不自动批准权限；权限仍由用户交互批准。

### D. 文档 IA 和入口

- [x] 在插件平台工具区加入进入 `/plugins/docs` 的按钮。
- [x] 更新现有文档中心导航，补齐创建、Manifest、API、权限、安全、贡献、调试、打包发布和排障章节。
- [x] 内容复用并汇总当前有效文档，标记 builtin-only 能力和当前不支持边界。
- [x] 文档示例入口导航至独立 `/plugins/docs/demo` 页面。

### E. 项目浏览与真实预览页

- [x] 新增 `/plugins/docs/demo` route。
- [x] 为 `examples/hello-plugin` 作者维护文件建立源码清单，排除 dist/node_modules；实现文件树和只读代码区。
- [x] 实现源码复制反馈。
- [x] 实现三栏布局与窄窗口堆叠布局。
- [x] 准备 Demo、逐项请求/审批权限、启用并挂载真实插件页面。
- [x] 用 `ResizeObserver` 更新宿主视图 bounds，离开页面时 unmount 并清理监听。
- [x] 错误态可读，审批取消、插件冲突、启动失败和网络离线分别处理。

## 允许改动范围

- `docs/superpowers/specs/2026-12-15-plugin-development-docs-demo-design.md`
- `docs/superpowers/plans/2026-12-15-plugin-development-docs-demo-plan.md`
- `desktop/src/windows/main/pages/Plugins/**`
- `desktop/src/windows/main/routes/router.ts`
- `desktop/src/contracts/plugin_host.ts`
- `desktop/src/preload.ts`
- `desktop/src/main/plugin-host/**`（只为固定 Demo host API 增补）
- `examples/hello-plugin/**`（源码/README/package 配置；不跟踪 dist）
- `desktop/package.json`
- `desktop/forge.config.ts`
- `desktop/electron-builder.config.cjs`
- 根级 `package.json`、`.gitignore` 和新增的专用构建脚本

## 收尾条件

- [x] 审阅 diff，保留已有未提交改动；未加入插件 dist、zip 或 node_modules。
- [ ] 按仓库现有要求完成最小范围验证，并在计划中如实记录执行项和未执行项。验证未运行：本轮未运行测试或构建。
- [x] 更新本计划任务状态。
