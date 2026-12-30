# Remote UI 组件库全量对齐实施计划

[需求规格](../specs/2026-12-23-remote-ui-component-parity.md)

## 实施

- [x] T1 从 Stencil 源码提取公开标签、属性、事件、实例操作和插槽。建立 Remote UI 使用的组件清单并检查清单漂移。为树递归、DOM 引用和资源访问显式声明远程契约。
- [x] T2 扩展 SDK 的快照、补丁、组件事件校验和 Vue 适配器。为结构化数据、组件事件和瞬时操作提供原子校验。保留已有消息、原生回退、`v-model` 和会话配额。
- [x] T3 让宿主通过同一清单渲染真实 Stencil 控件，支持组件属性、具名插槽和事件。实现隔离范围内的浮层内容同步、落点和回收。
- [x] T4 增加组件允许的本地操作。接入既有系统权限和文件授权服务，处理链接、文件选择与跨会话失效。
- [x] T5 更新插件开发 API 参考，记录组件、受控属性和等价接口，补齐覆盖、交互和边界测试。

## 验证

- [x] V1 源码、远程清单和实际组件注册对照，验证全部标签。
- [x] V2 SDK 与 Vue 编译/运行测试，验证快照、补丁、事件投影、旧代码兼容及失败场景。
- [x] V3 宿主渲染、会话和授权测试，验证实际交互、隔离和释放。
- [x] V4 真实 Electron 冒烟，覆盖复杂控件、浮层、焦点与组件加载。
- [x] V5 相关构建、类型检查和差异检查。

## 执行记录

| 范围 | 命令和结果 |
| --- | --- |
| 组件契约 | `pnpm --dir packages/ui-core remote-ui:check` 通过，清单与 Stencil 源组件一致，共 60 项。 |
| SDK 与插件构建 | `plugin-sdk build/test` 与 `plugin-vite build/test` 通过，分别通过 261 项与 8 项测试。 |
| 组件库 | `pnpm --dir packages/ui-core run test:unit` 通过 150 项测试，同时通过生产构建。`ui-vue build` 通过。 |
| 桌面 Remote UI | Vitest 渲染器通过 44 项，主进程会话、IPC、权限和文件授权通过 57 项。文件选择测试使用对话框替身，读取与撤销测试使用实际临时文件。 |
| 真实 Electron | `pnpm --dir desktop exec electron test/ui-components/remote-ui-main.cjs` 实际挂载全部 60 个 Stencil 控件，通过树选择、穿梭框、下拉自定义选项更新、弹窗内容与焦点归还、隔离以及受控文件事件验证。 |
| 桌面构建 | `build:main`、`build:preload`、`build:renderer` 和 `typecheck` 均通过。`git diff --check` 通过。 |
