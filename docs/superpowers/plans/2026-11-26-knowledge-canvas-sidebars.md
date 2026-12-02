# Knowledge Canvas Sidebars Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将知识画布的创建工具和布局操作拆分到 Drawio 风格的左右侧栏，并按图形集合组织流程图预定义节点。

**Architecture:** 在 React tldraw island 内增加纯数据化的工具集合定义。左侧栏消费创建定义并调用现有 `addShape`，右侧栏消费选择状态并调用现有 `align`/`distribute`；Vue 宿主只负责提供侧栏布局样式和主题 token。

**Tech Stack:** React 19, TypeScript, tldraw 5.6, Vue scoped SCSS, Vitest.

**Spec:** 用户已确认的“左侧新建分类栏 + 右侧布局栏”方案。

## Global Constraints

- 保留现有 tldraw shape 类型、创建参数和对齐几何算法。
- 不引入新的 UI 框架或依赖。
- 左侧工具点击创建，暂不实现拖拽创建。
- 只在非只读画布显示编辑工具；只读画布隐藏两侧编辑栏。
- 布局操作在未选择足够元素时禁用。

---

### Task 1: 工具集合定义

**Files:**
- Create: `desktop/src/windows/main/pages/Knowledge/tldraw/knowledge_canvas_tools.ts`
- Test: `desktop/src/windows/main/pages/Knowledge/tldraw/knowledge_canvas_tools.test.ts`

- [ ] 定义内容块、流程图、基础图形三个集合及稳定的创建参数。
- [ ] 覆盖流程图集合包含开始/结束、处理、判断、输入/输出、文档、数据库、子流程。
- [ ] 测试集合标签、流程图数量和创建参数。

### Task 2: React 画布侧栏

**Files:**
- Modify: `desktop/src/windows/main/pages/Knowledge/tldraw/KnowledgeTldrawApp.tsx`

- [ ] 移除顶部平铺 toolbar。
- [ ] 增加左侧折叠集合栏，点击工具调用现有 `addShape`。
- [ ] 增加右侧布局栏，复用现有 `align`/`distribute`，根据选择数量禁用按钮。
- [ ] 为侧栏交互阻止 tldraw 画布事件冒泡。

### Task 3: 侧栏视觉与回归验证

**Files:**
- Modify: `desktop/src/windows/main/pages/Knowledge/components/KnowledgeTldrawCanvas.vue`

- [ ] 将旧顶部 toolbar 样式改为左右固定侧栏、分组标题、折叠按钮和禁用状态。
- [ ] 确保窄画布下侧栏可滚动且不遮挡核心编辑区域。
- [ ] 运行 Knowledge 测试、类型检查、ESLint、Prettier 和 renderer 构建。

