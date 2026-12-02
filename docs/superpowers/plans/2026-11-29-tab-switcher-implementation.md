# Desktop Tab Switcher Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the visible bottom bar with a top-bar task switcher supporting grid, horizontal, and right-rail modes while preserving existing tab state and routing.

**Architecture:** Keep `barStore` and the existing snapshot cache as the source of truth. Add a focused `TaskSwitcher.vue` overlay with stable preview cards and mode-specific layouts, then wire it into `topbar.vue` and remove only the bottom-bar render from `App.vue`.

**Tech Stack:** Vue 3 script setup, TypeScript, Pinia, scoped SCSS, Vitest, Electron capture snapshots.

**Spec:** `docs/superpowers/specs/2026-11-29-tab-switcher-design.md`

## Global Constraints

- Preserve `barStore` tab lifecycle and route synchronization APIs.
- Do not take over native operating-system `Alt+Tab`.
- Do not mount multiple live page instances; use cached snapshots.
- Preserve popup/detached-window navigation chrome behavior.
- Keep bottom-bar configuration and sync data intact during this migration.

### Task 1: Add testable switcher mode state

**Files:**
- Create: `desktop/src/windows/main/components/taskswitcher/task_switcher_mode.ts`
- Test: `desktop/src/windows/main/components/taskswitcher/task_switcher_mode.test.ts`

- [ ] Write tests for mode order, invalid persisted values, and localStorage read/write behavior.
- [ ] Run the focused Vitest file and confirm it fails before implementation.
- [ ] Implement typed mode constants and pure persistence helpers.
- [ ] Run the focused Vitest file and confirm it passes.

### Task 2: Build the TaskSwitcher component

**Files:**
- Create: `desktop/src/windows/main/components/taskswitcher/TaskSwitcher.vue`
- Create: `desktop/src/windows/main/components/taskswitcher/task_switcher.scss`

- [ ] Implement shared tab preview rendering from `barStore.tabPages` and `getSnapshot`.
- [ ] Implement full-window grid and horizontal modes with the bottom entry strip.
- [ ] Implement the right-side stage-manager rail.
- [ ] Add mode cycling, activation, close buttons, keyboard dismissal, outside-click dismissal, and reduced-motion transitions.
- [ ] Keep card dimensions stable and make each required scroll region independently scrollable.

### Task 3: Integrate the top bar and remove visible bottom navigation

**Files:**
- Modify: `desktop/src/windows/main/components/topbar/topbar.vue`
- Modify: `desktop/src/windows/main/components/topbar/topbar.scss`
- Modify: `desktop/src/windows/main/App.vue`

- [ ] Add a top-bar task-switcher button using the existing icon-button component.
- [ ] Render `TaskSwitcher` from the top bar and preserve existing task-manager behavior.
- [ ] Remove the `bottombar` render/import from `App.vue` without deleting the legacy component/configuration.
- [ ] Update or extend focused layout tests for the new trigger and absent bottom-bar render.

### Task 4: Verify the changed surface

- [ ] Run focused mode-state tests and topbar tests.
- [ ] Run `pnpm --dir desktop run typecheck`.
- [ ] Run `pnpm --dir desktop run lint` for the changed files or the full desktop lint if practical.
- [ ] Run `pnpm --dir desktop run build:app`.
- [ ] Inspect the final diff and `git diff --check`; report any visual verification that could not be run.

