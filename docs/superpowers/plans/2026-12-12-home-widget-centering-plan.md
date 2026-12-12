# 首页组件区域水平居中实施计划

> **For agentic workers:** 本计划已由用户授权在当前会话内执行。步骤按任务顺序完成。

**Goal:** 让首页可见组件组在组件区域中水平居中，并保留现有固定格子和动态列数。

**Architecture:** 在网格布局几何层根据可见组件占据的首末列计算居中偏移。继续使用已有 `horizontalOffset` 同步组件、网格背景和拖动坐标，避免另造坐标体系。

**Tech Stack:** Vue 3、TypeScript、现有首页网格 composable。

---

### Task 1：计算实际组件范围的居中偏移

**Files:**
- Modify: `desktop/src/windows/main/composables/useGridLayout.ts`
- Modify: `desktop/src/windows/main/components/CompArea/CompArea.vue`（仅当现有监听未覆盖可见范围变化时）

- [ ] 根据可见组件的 `col`、`colSpan` 计算实际首末列与总宽度。
- [ ] 令首个可见组件左边界为 `max(GRID_PADDING, (viewportWidth - occupiedWidth) / 2)`，并扣除首列前的逻辑网格宽度得到 `horizontalOffset`。
- [ ] 空组件组和超宽组件组回退到原有左 padding。
- [ ] 确认所有基准组件、拖动组件和网格背景继续使用同一偏移；确认窗口 resize 和项目布局变化后会更新。

### Task 2：检查交付差异

**Files:**
- Review: 上述实现文件

- [ ] 检查改动只覆盖水平居中所需逻辑。
- [ ] 遵守本任务环境要求，不新增或运行测试。
