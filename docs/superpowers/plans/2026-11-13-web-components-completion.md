# Web Components Migration Completion

**Goal:** 修复组件包构建与失效回归检查，完成剩余通用控件的 Stencil 迁移及桌面样式接入。

**Architecture:** 沿用现有 ui-core Shadow DOM / ui-vue 兼容包装 / plugin-ui Vue、React 生成入口。保留 Ui* 路径、v-model、slots、事件及 exposed methods，不新增依赖，不修改 IPC 或 Rust。业务组合保留宿主 store、preload 和媒体编排，视觉通用部分使用共享元素。当前工作区用户改动必须保留；不提交、不覆盖 Home/Settings 已有修改。

## Tasks

- [x] 修复 Input/Textarea 原生属性类型导致的 React 声明构建失败；使测试断言不依赖 CSS/模板排版；修复现有 lint errors。
- [x] 迁移 PanelHeader、Toolbar、SettingRow、TagChip、Link、FileIcon、FileInput、ColorPicker、SuggestInput、FontPicker，保留现有公开 API 与键盘/取消/卸载行为。
- [x] 迁移 Tree、TreeNodeItem、TransferBox，保留节点元数据、事件 payload、展开/选择/拖放、locked/disabled/顺序语义。
- [x] 审查 PersonalizationConfig、IconPicker、媒体裁剪等宿主业务组合，提取可共享视觉部分并记录有代码依据的保留边界。
- [x] 将已迁移组件调用方的旧 .ui-* 内部选择器替换为 host / parts / variables，检查浮层、滚动和图标布局。
- [x] 为所有 core 元素补齐并校验 parts/variables 契约；新增可重复桌面适配/旧选择器 inventory 与阻断门禁。
- [x] 同步组件目录、对比页、公开 Vue/React 示例及旧计划状态。
- [x] 顺序重建生成代码；运行 Core/Vue/Plugin UI tests + build、desktop tests/lint/typecheck/build、插件框架 fixture 验证和 git diff --check。
- [x] 使用本地 CDP/终端验证实际控件与浮层行为；不使用 Computer Use。未验证项必须保留为未完成。

## Verification

先对行为变更新增失败测试，再实现；排版敏感的旧断言改为解析或规范化后的等价检查，不降低行为约束。所有 build 修改共享生成文件，禁止多个构建并发。每批完成检查 git diff，避免构建产物或用户无关文件被纳入改动。最终结论必须分别列出代码迁移、测试和运行时验证证据。

## Verified results, 2026-11-13

| Check | Result |
| --- | --- |
| Core test/build, generated Vue/React outputs | 17 files, 116 tests passed; build passed |
| Vue adapter tests/build | 10 files, 27 tests passed; build passed |
| Plugin UI tests/build | 4 files, 8 tests passed; build passed |
| Renderer window tests | 22 files, 59 tests passed |
| Plugin framework gate | CLI 20 tests + host/dev session 184 tests; Vue/React fixture builds passed |
| All-component style contracts | 40 components passed |
| Desktop migration gate | 40 Stencil adapters + one documented host composition; zero legacy UI selectors |
| Desktop typecheck/lint/build | Passed; lint retains 23 existing warnings, zero errors; build has chunk-size/use-client warnings |
| Native Electron element check | 40 registrations/hydrations and 103 runtime assertions; light/dark screenshots; no console errors |
| Production Electron application smoke | 9 visible pages, no unhydrated hosts or viewport overflow; 6 pages per light/dark theme captured via Settings theme selection; no Vue/runtime errors |

最后一次 Electron 原始 JSON 与截图输出：组件 `C:/Users/laityh/AppData/Local/Temp/guyantools-ui-runtime-OmFsWh`；生产页面 `C:/Users/laityh/AppData/Local/Temp/guyantools-ui-runtime-3wkx5H`。这些是本机临时验证工件，不提交到仓库；可用文档命令重新生成。主应用验证隔离 appData/profile，仅将窗口表现切为 offscreen，仍使用真实 main/preload/renderer、SQLite 和现有服务。

修复过程中发现并覆盖：原生 autocorrect/spellcheck 类型与属性值转换、嵌套 SliderField 重复事件、重新挂载监听、DateTime 外部受控值更新、Tabs 键盘焦点、数组原地变更、Tooltip 指令重复实现、focused-input 下滚动条 500ms 隐藏、Transfer 在 238px 容器下布局。Android renderer 测试按现有功能集合/侧栏入口操作，保留原诊断/禁用/API 断言，不修改 Android 业务。

独立审查确认并修复了数组响应性与页面 smoke 可假通过的问题。运行时检查仅证明所列状态和交互；不宣称设备连接、媒体裁剪、模型推理或所有业务数据场景端到端已验证。无新增依赖，无提交；用户原有未提交修改保留。
