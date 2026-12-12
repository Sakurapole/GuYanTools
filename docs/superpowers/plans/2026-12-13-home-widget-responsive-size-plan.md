# 首页卡片响应式尺寸实施计划

> **For agentic workers:** 本计划已获用户确认并在当前会话内执行。

**Goal:** 为每张首页卡片保存窄窗、标准窗、宽窗三套尺寸，并随主窗口宽度自动切换。

**Architecture:** 新增通用响应尺寸类型与断点解析函数；在 home_widgets 数据中保存三档 JSON，并贯穿 Rust service、N-API、preload IPC、renderer DTO、导入导出。编辑器编辑指定档位；CompArea 监听当前档位切换并更新运行时格数、重排。

**Tech Stack:** Vue 3、TypeScript、Pinia、Electron IPC、Rust/N-API、SQLite、Vitest。

---

### Task 1：响应尺寸类型与纯逻辑测试

**Files:**
- Create: desktop/src/windows/main/widgets/home/responsive_widget_size.ts
- Test: desktop/src/windows/main/widgets/home/responsive_widget_size.test.ts
- Modify: desktop/src/contracts/home_widget.ts

- [x] 测试 1024/1025/1599/1600 px 档位边界和旧尺寸三档回退。
- [x] 实现 breakpoint resolve 与三档 normalize/resolve helper。

### Task 2：持久化与布局数据链路

**Files:**
- Create: multi_platform_core/migrations/036_add_home_widget_responsive_sizes.sql
- Modify: multi_platform_core/src/db/migration.rs
- Modify: multi_platform_core/src/models/home_layout.rs
- Modify: multi_platform_core/src/services/home_layout_service.rs
- Modify: multi_platform_core/native/index.d.ts
- Modify: multi_platform_core/src/frb_generated.rs
- Modify: mobile/lib/bridge/models/home_layout.dart
- Modify: mobile/lib/bridge/frb_generated.dart
- Modify: desktop/src/contracts/home_layout.ts
- Modify: desktop/src/main/home-layout/ipc.ts
- Modify: desktop/src/windows/main/types/grid.d.ts

- [x] 为 home_widgets 增加 nullable JSON 字段并注册迁移。
- [x] Rust HomeWidget、创建/更新/导入模型以及读写查询映射该字段。
- [x] IPC 将 JSON 字符串反序列化给 renderer，创建/更新/导入时序列化。
- [x] 旧数据及旧导入 payload 缺少该字段时保留兼容。

### Task 3：编辑器与创建初值

**Files:**
- Modify: desktop/src/windows/main/components/CompArea/WidgetEditor.vue
- Modify: desktop/src/windows/main/components/CompArea/WidgetSizePicker.vue
- Modify: desktop/src/windows/main/components/CompArea/CompArea.vue
- Modify: desktop/src/windows/main/composables/useGridPersistence.ts
- Modify: desktop/src/windows/main/pages/Home/Home.vue

- [x] 编辑器提供三个档位切换；每档输入使用既有 1–12 格限制和尺寸预览。
- [x] 输入只改当前档位；保存提交完整 responsiveSizes，并将当前档尺寸写入 colSpan/rowSpan。
- [x] 新卡片创建时用创建尺寸初始化三档。

### Task 4：窗口运行时应用尺寸

**Files:**
- Modify: desktop/src/windows/main/components/CompArea/CompArea.vue
- Test: desktop/src/windows/main/widgets/home/responsive_widget_size.test.ts

- [x] 在初始布局和 window resize 时解析档位。
- [x] 档位改变后应用对应 colSpan/rowSpan 并强制 scheduleReflow；不改写 responsiveSizes。
- [x] 各档位已有位置快照时恢复后仍强制检查新尺寸碰撞；否则正常重排。

### Task 5：验证、文档与提交

**Files:**
- Modify: docs/desktop/HomeWidgets/requirements.md
- Create: docs/superpowers/specs/2026-12-13-home-widget-responsive-size-design.md
- Create: docs/superpowers/plans/2026-12-13-home-widget-responsive-size-plan.md

- [x] 目标 Vitest、Rust home-layout 测试、Flutter bridge check、Flutter analyze、ESLint、Prettier 和 diff check 已执行。
- [x] desktop typecheck 已执行；仅报已有 plugin-host `WebContents.setBackgroundColor` 类型错误。
- [x] 确认只提交本功能文件，保留现有其他 worktree 改动。
