# Storybook UI Library Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 GuYanTools 中接入独立的 Storybook 工作台，用于展示和交互验证 `@guyantools/ui-core` 的 40 个 `gt-*` Custom Elements，同时保留 Stencil、Vue/React 输出、Electron/CDP 和插件框架作为真实构建与集成验证边界。

**Architecture:** 新增 `packages/ui-storybook` workspace 包，使用 `@storybook/web-components-vite`。Storybook 直接消费 `@guyantools/ui-core` 的构建产物、loader、tokens 和 overlay CSS；故事通过 JavaScript properties 传递数组/对象属性，避免复杂 Custom Element props 被误当成字符串 attributes。Storybook 只负责隔离演示、controls、主题和文档；`ui-core` 的 Stencil build 仍是组件构建源，`ui-vue`/`plugin-ui` 仍负责适配器和插件发布，Electron 验证仍负责 preload/IPC/portal/真实页面。

**Tech Stack:** Storybook 10.6.7、`@storybook/web-components-vite`、Vite 7、Stencil 4、TypeScript、pnpm workspace、`@storybook/addon-a11y`、`@storybook/addon-docs`。Controls/Actions 已由 Storybook 10 core 提供；`addon-interactions` npm 发布线仍为 Storybook 8，不安装不兼容的 addon。

**Spec:** `docs/desktop/UI_COMPONENT_LIBRARY.md`、`docs/desktop/UI_COMPONENT_API.md`、`docs/superpowers/plans/2026-11-13-web-components-completion.md`。

## Global Constraints

- Storybook stories 必须面向 `gt-*` Custom Elements；不把 Electron 页面或 Pinia/preload/数据库依赖引入 storybook bundle。
- Stencil `packages/ui-core` 仍拥有组件结构、行为、Shadow DOM、portal 和发布 loader；Storybook 不生成第二套元素注册逻辑。
- Storybook preview 必须导入 `tokens.css` 和 `overlay.css`，并通过 toolbar 切换 `.light`/`.dark`。
- Stencil 4.26+ 的 `extras.enableImportInjection` 必须开启，保证 `defineCustomElements()` 的 lazy custom-element imports 能进入静态 Storybook build。
- 公开 `part`/`--gt-*` variables 必须在 stories 或 docs 中体现；禁止使用 Shadow DOM 私有 class。
- 复杂属性使用 property assignment；故事中的事件、portal、键盘和 teardown 必须有可重复验证。
- 不修改用户已有无关改动，不提交构建产物、`storybook-static`、`node_modules` 或 native binaries。

## Tasks

### Task 1: Add workspace and Storybook runtime

**Files:**
- Create: `packages/ui-storybook/package.json`
- Create: `packages/ui-storybook/.storybook/main.ts`
- Create: `packages/ui-storybook/.storybook/preview.ts`
- Create: `packages/ui-storybook/src/stories/helpers.ts`
- Create: `packages/ui-storybook/public/favicon.svg`
- Modify: `packages/ui-core/stencil.config.ts`
- Modify: `pnpm-lock.yaml`

- [x] Enable `extras.enableImportInjection` in the Stencil config.
- [x] Add the Storybook workspace package and pin compatible Storybook 10 packages to `10.6.7`.
- [x] Configure `@storybook/web-components-vite`, docs/a11y addons, CSF story discovery, and a dedicated `storybook-static` output under the package.
- [x] Register the generated ui-core loader once in preview; import tokens and overlay CSS.
- [x] Add light/dark toolbar decorator and a typed `renderElement` helper that assigns component args through DOM properties and uses attributes for ARIA/data/slot only.

### Task 2: Add stories for the complete core catalog

**Files:**
- Create: `packages/ui-storybook/src/stories/Actions.stories.ts`
- Create: `packages/ui-storybook/src/stories/Forms.stories.ts`
- Create: `packages/ui-storybook/src/stories/Overlays.stories.ts`
- Create: `packages/ui-storybook/src/stories/Layout.stories.ts`
- Create: `packages/ui-storybook/src/stories/Structured.stories.ts`
- Create: `packages/ui-storybook/src/stories/catalog.test.ts`

- [x] Cover all 40 elements listed by `component-reference.mjs`, with default and meaningful state stories.
- [x] Cover arrays/objects for Select, DateTimePicker, Tree, TreeNodeItem, TransferBox, FontPicker and ColorPicker through properties.
- [x] Cover disabled/loading/error/empty/selected states, keyboard-relevant labels, portal overlays and compact/narrow container behavior.
- [x] Add a static catalog test that compares story tag coverage with `packages/ui-core/src/components` and fails on missing/duplicate tags.
- [x] Keep stories deterministic and free of network, file chooser, Electron, native font enumeration or media persistence dependencies.

### Task 3: Add documentation and project commands

**Files:**
- Modify: `package.json`
- Modify: `docs/desktop/UI_COMPONENT_LIBRARY.md`
- Create: `packages/ui-storybook/README.md`

- [x] Add root and package commands for Storybook dev/build and a contract/catalog check.
- [x] Document the build order: ui-core build -> Storybook build; explain Storybook vs Stencil vs Electron/CDP responsibilities.
- [x] Document how to add a story, how to use public parts/variables, how to change theme, and how to handle complex property args.

### Task 4: Verify and review

- [x] Run `pnpm install --lockfile-only` after package changes.
- [x] Run the catalog test and Storybook build; inspect generated static output for all stories and no unresolved custom-element imports.
- [x] Run existing ui-core/ui-vue/plugin-ui tests and `pnpm --dir desktop run typecheck` to ensure the integration did not disturb existing contracts.
- [x] Run `git diff --check`, `component-reference.mjs --check`, `assert-style-contract.mjs`, and the migration inventory gate.
- [x] Inspect the Storybook page with a real browser/CDP screenshot, checking light/dark, portal positioning, complex property stories and narrow layout.

## Verification Matrix

| Requirement | Evidence |
| --- | --- |
| Storybook can build the component library showcase | `pnpm --dir packages/ui-storybook run build-storybook` exits 0 and produces configured output |
| All core components are represented | `catalog.test.ts` compares 40 tags to story metadata |
| Static Stencil imports work | `extras.enableImportInjection` plus Storybook build output contains resolved custom-element chunks |
| Theme and overlay behavior are visible | preview decorator, light/dark screenshots, dialog/select/tooltip stories |
| Existing contracts remain intact | ui-core/ui-vue/plugin-ui tests, desktop typecheck, migration/style gates |
