# Knowledge Canvas Dock And Snap Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 完善知识画布的节点缩放、贴边可折叠 Dock、拖拽创建、tldraw 原生样式面板嵌入和 Figma 风格吸附参考线。

**Architecture:** 保持 React tldraw island 作为交互边界。ShapeUtil 提供统一 resize 回调；左侧工具使用 tldraw 的 toolbar drag helper 创建 shape；右侧通过 tldraw `StylePanel` component override 将原生样式能力纳入 Dock；画布吸附由独立几何计算模块和拖动状态层负责。

**Tech Stack:** React 19, TypeScript, tldraw 5.6, Vue scoped SCSS, Vitest.

**Spec:** 用户确认的知识画布 Dock、拖拽创建、原生样式面板嵌入和吸附方案。

## Global Constraints

- 保留现有 shape 数据结构和 Markdown/代码块交互。
- 不引入新的 UI 框架或依赖。
- 自定义节点尺寸持久化到现有 `w/h` props。
- 只读画布不显示编辑 Dock，也不允许拖拽创建和吸附写入。
- 保留 tldraw 原生 StylePanel，不复制其颜色/填充/线型逻辑。

---

### Task 1: Resize and snap contracts

**Files:**
- Modify: `desktop/src/windows/main/pages/Knowledge/tldraw/knowledge_content_shapes.tsx`
- Modify: `desktop/src/windows/main/pages/Knowledge/tldraw/knowledge_canvas_geometry.ts`
- Create: `desktop/src/windows/main/pages/Knowledge/tldraw/knowledge_canvas_snap.ts`
- Test: corresponding `*.test.ts`

- [ ] Implement shared `canResize` and `onResize` for custom box shapes.
- [ ] Add snap result/state helpers that convert page-space guides to renderable guides.
- [ ] Add tests for resize props and edge/center snapping.

### Task 2: Dock layout and tldraw native style panel

**Files:**
- Modify: `desktop/src/windows/main/pages/Knowledge/tldraw/KnowledgeTldrawApp.tsx`
- Modify: `desktop/src/windows/main/pages/Knowledge/components/KnowledgeTldrawCanvas.vue`

- [ ] Replace floating side cards with edge-attached collapsible left/right docks.
- [ ] Keep the left tool groups and right layout actions in the docks.
- [ ] Override tldraw `StylePanel` so its native controls occupy the right dock area without overlap.
- [ ] Add dock collapse/expand controls and responsive narrow-canvas behavior.

### Task 3: Drag-to-create tools

**Files:**
- Modify: `desktop/src/windows/main/pages/Knowledge/tldraw/KnowledgeTldrawApp.tsx`
- Modify: `desktop/src/windows/main/pages/Knowledge/tldraw/knowledge_canvas_tools.ts`

- [ ] Add drag start handlers to tool buttons using tldraw's drag-create helper.
- [ ] Preserve click-to-create as a quick-add fallback.
- [ ] Verify generated shapes use the existing tool definitions and props.

### Task 4: Figma-style snap interaction

**Files:**
- Modify: `desktop/src/windows/main/pages/Knowledge/tldraw/KnowledgeTldrawApp.tsx`
- Modify: `desktop/src/windows/main/pages/Knowledge/components/KnowledgeTldrawCanvas.vue`
- Modify: snap tests

- [ ] Connect drag/translate updates to snap calculations.
- [ ] Render horizontal and vertical guide overlays during movement.
- [ ] Apply final snapped position while preserving normal tldraw selection and undo behavior.

### Task 5: Verification

- [ ] Run Knowledge tests and snap/resize tests.
- [ ] Run typecheck, targeted ESLint, Prettier, and `git diff --check`.
- [ ] Run renderer build.
- [ ] Perform a manual Electron smoke check for resize, Dock collapse, drag-create, StylePanel, and snapping.

