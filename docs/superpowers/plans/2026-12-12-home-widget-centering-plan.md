# 首页组件区域水平居中实施计划

> **For agentic workers:** 本计划已由用户授权在当前会话内执行。步骤按任务顺序完成。

**Goal:** 让固定首页网格在完整画布内居中，并让画布宽度独立于组件放置位置。

**Architecture:** 画布宽度由 viewport 和配置网格宽度决定。水平偏移只根据画布几何和固定列数计算，并继续同时用于组件、背景和拖动坐标。

**Tech Stack:** Vue 3、TypeScript、现有首页网格 composable。

---

### Task 1：固定网格居中且保持画布稳定

**Files:**
- Modify: desktop/src/windows/main/composables/useGridLayout.ts
- Modify: desktop/src/windows/main/components/CompArea/CompArea.vue
- Test: desktop/src/windows/main/composables/useGridLayout.test.ts

- [x] 增加纯几何测试，验证完整固定网格在画布内居中、超出画布时使用左 padding，以及偏移不依赖 widget 位置。
- [x] 按 viewport 和完整网格宽度的最大值确定 canvasWidth。
- [x] 移除依据可见组件首末列计算偏移和在组件布局变化时重算的路径。
- [x] 复用同一 horizontalOffset 绘制组件和背景，并换算拖动位置。
- [x] 运行目标测试、ESLint、Prettier 和 diff 检查；全量 typecheck 受已有 splash/preload 错误阻断。

### Task 2：复核本次修正

- [x] 确认窗口大小不变时，拖动组件不会改变 canvasWidth 或 horizontalOffset。
- [x] 确认工作区中其他未提交文件没有纳入本任务变更。
