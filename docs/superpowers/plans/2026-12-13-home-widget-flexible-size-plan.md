# 首页卡片自由尺寸与响应式布局实施计划

> **For agentic workers:** 本计划已由用户确认并授权执行，按任务顺序完成。

**Goal:** 让所有首页卡片支持 1–12 格自定义宽高，并共享统一响应式尺寸档位。

**Architecture:** 新增通用尺寸工具负责 clamp 和档位判定；创建器、编辑器使用同一尺寸范围；内置渲染器从 helper 读取档位。持久化仍使用现有 `colSpan` 与 `rowSpan` 字段，插件未来可复用工具。

**Tech Stack:** Vue 3、TypeScript、Vitest。

---

### Task 1：尺寸规则与测试

**Files:**
- Create: `desktop/src/windows/main/widgets/home/widget_size.ts`
- Test: `desktop/src/windows/main/widgets/home/widget_size.test.ts`

- [x] 先添加失败测试：紧凑边界 2×2、标准中间尺寸、扩展边界 4×3、12 格上限和异常值归一化。
- [x] 运行目标 Vitest，确认测试因 helper 尚未实现而失败。
- [x] 实现 `normalizeWidgetSpan`（限制整数 1–12）与 `resolveWidgetSizeTier`。
- [x] 重跑目标测试，确认通过。

### Task 2：创建和编辑任意尺寸

**Files:**
- Modify: `desktop/src/windows/main/components/CompArea/WidgetSizePicker.vue`
- Modify: `desktop/src/windows/main/components/CompArea/WidgetEditor.vue`

- [x] 创建器对内置、快捷、插件类型统一显示宽高输入，min=1、max=12；内置预设保留为快捷选择。
- [x] 编辑器对所有类型显示相同输入范围，保留预览并将预览网格扩为 12×12。
- [x] 保存尺寸均经过同一个 span 归一化工具，非预设尺寸使用 `custom`。

### Task 3：统一内置卡片响应档位

**Files:**
- Modify: `desktop/src/windows/main/widgets/home/renderers/*.vue`
- Test: Task 1 helper test

- [x] 番茄钟、日期、天气、待办、FTP/终端单卡、FTP/终端分组、连接布局和保活网页改用通用档位 helper。
- [x] 紧凑档按 helper 条件判定；标准档为常用内容；扩展档展示更多条目或摘要。
- [x] 保留快捷卡片自身的 1×1 图标布局和宽卡片排版。

### Task 4：验证与提交

- [x] 跑尺寸工具测试、受影响 Vue 文件 ESLint、Prettier 和 diff 检查。
- [x] 跑 desktop typecheck，记录与本改动相关的结果。
- [x] 只暂存本功能文件并按仓库提交规范提交。
