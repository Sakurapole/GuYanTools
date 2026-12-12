# Plugin Host Overlay View Implementation Plan

> **For agentic workers:** Execute this plan task by task. Steps use checkbox syntax for tracking.

**Goal:** Render task switcher and task manager above plugin `WebContentsView` without hiding the plugin page or changing popup visuals.

**Architecture:** Add a transparent first-party overlay renderer hosted in a sibling `WebContentsView` above plugin content. Reuse current popup components; keep route/tab state authoritative in the primary renderer and synchronize a typed snapshot plus allowlisted actions.

**Tech Stack:** Electron `WebContentsView`, Vue 3, Pinia, TypeScript, existing preload IPC and UI component library.

**Spec:** `docs/superpowers/specs/2026-12-13-plugin-host-overlay-view.md`

## Global Constraints

- Reuse existing `TaskSwitcher.vue`, `TaskManagerPanel.vue`, and `PluginAppMenu.vue`, and `gt-*` components without visual redesign.
- Keep route and tab state authoritative in the main renderer.
- Keep plugin `WebContentsView` mounted, visible, and at its existing bounds while a host panel is open.
- Use only typed preload contracts and host-owned IPC for overlay communication.

---

### Task 1: Define overlay state and renderer API

**Files:** `desktop/src/contracts/plugin_host.ts`, `desktop/src/preload.ts`, `desktop/src/core/@types/index.d.ts`, focused contract tests if already present.

- [x] Define serializable overlay snapshot, overlay kind, and allowlisted action types.
- [x] Expose host-only `present`, `publish`, `ready`, `finish`, `dispatch`, `onState`, and `onAction` methods through preload.
- [x] Keep plugin runtime APIs separate from the host overlay API.
- [x] Validate the contract through the existing desktop TypeScript build.

### Task 2: Manage the native overlay view

**Files:** `desktop/src/main/plugin-host/runtime_router.ts`, `desktop/src/main/plugin-host/index.ts`, `desktop/src/main/plugin-host/ipc.ts`.

- [x] Create a trusted host `WebContentsView` lazily with transparent background and the host preload.
- [x] Load the overlay renderer entry, set full content bounds, and place it above the plugin view.
- [x] Reorder it above plugin/editor views whenever those views are mounted or activated.
- [x] Hide it only after renderer close acknowledgement; preserve the plugin view visibility and bounds.
- [x] Dispose it with the main window and reject IPC from unrelated webContents.

### Task 3: Add the shared-component overlay renderer

**Files:** `desktop/host_overlay.html`, `desktop/src/windows/main/overlay.ts`, `desktop/src/windows/main/OverlayApp.vue`, renderer build configuration, `TaskSwitcher.vue`.

- [x] Bootstrap the overlay in a dedicated renderer entry with existing fonts, theme styles, Pinia, and shared UI registrations.
- [x] Mount the existing task switcher, task-manager, and plugin app-menu components; add only control props/events needed to trigger and close them programmatically.
- [x] Seed the overlay mirror from the main renderer snapshot before first paint.
- [ ] Keep transparent pixels click-through where supported by the view surface; route overlay dismissal through its own backdrop.

### Task 4: Synchronize state and actions

**Files:** `desktop/src/windows/main/components/topbar/topbar.vue`, `desktop/src/windows/main/stores/bar_store.ts`, `desktop/src/windows/main/composables/useTabSnapshot.ts`, `desktop/src/windows/main/main.ts`, preload contracts.

- [x] Publish tab, activation, route, theme, and preview state on open and subsequent store changes.
- [x] Handle activate-tab and close-tab actions in the primary renderer, update the router/store, then publish the new snapshot.
- [ ] Send topbar panel bounds/open state to the overlay while preserving current anchor calculations and component styles.
- [ ] Remove the temporary plugin-view visibility toggles and their timer logic.

### Task 5: Build and inspect the result

**Files:** all files above.

- [ ] Run `pnpm --dir desktop run build:app`.
- [ ] Launch the desktop app and verify task switcher and task manager over a plugin page, task selection/closure, backdrop dismissal, transition completion, and plugin interaction after close.
- [ ] Confirm the plugin view remains visible and mounted throughout both overlays.
- [ ] Report any platform-specific transparency or input limitations precisely.
