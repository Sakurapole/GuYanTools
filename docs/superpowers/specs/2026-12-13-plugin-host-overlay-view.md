# Plugin Host Overlay View Design

## Goal

Keep plugin `WebContentsView` mounted and visible while host task-switcher, task-manager, and plugin app-menu panels render above it, with unchanged Vue component markup, styles, and shared `gt-*` component library.

## Current behavior

Plugin UI is a child `WebContentsView` of the main window. Its native view layer is above the main renderer DOM, so the main renderer can receive topbar clicks but its teleported popup DOM is painted beneath plugin content. The current workaround toggles the plugin view visibility.

## Design

Add a host-owned transparent `WebContentsView` above the mounted plugin view. It loads a first-party overlay renderer entry using the regular host preload and only displays the existing `TaskSwitcher` and `TaskManagerPanel` components. The overlay page imports the same component files and UI primitives; it does not fork templates or styles.

The main renderer remains the source of truth for application navigation and task tabs. When an overlay opens, it sends a versioned serializable snapshot containing task tabs, opened IDs, route, theme/config needed by the panels, and available tab preview images. The overlay emits user actions to the main renderer; the main renderer applies tab activation/closure and navigation, then publishes a fresh snapshot. Overlay visibility and stacking are owned by the main process.

The overlay page has a transparent document background and a full-window hit-test surface only while an overlay is open. Panel visuals remain the existing Vue component output. Closing is acknowledged after the existing transition so the overlay view is hidden only after the component animation completes. Plugin content is never hidden or resized.

## State and lifecycle rules

- Main renderer owns route, tab definitions, opened-tab set, tab activation history, and current theme/config.
- Main process owns overlay view creation, ordering, bounds, and visibility.
- Overlay renderer owns only transient animation/interaction state and a mirror of the latest main snapshot.
- Overlay actions are typed, allowlisted commands; no plugin renderer can invoke them.
- On plugin mount, resize, view reorder, unmount, window close, or overlay renderer failure, overlay ordering and visibility are reconciled.
- On overlay close, active panel state is cleared and focus returns to the main window without reloading the plugin page.

## Acceptance criteria

1. Task switcher, task manager, and the plugin app menu appear above a visible plugin page.
2. Their markup, component styles, theme tokens, and `gt-*` controls come from the existing components.
3. Tab list, active tab, previews, and theme match the main renderer at open time and update after overlay actions.
4. Selecting or closing a task runs through the main renderer router/store and leaves both renderers consistent.
5. Closing either overlay leaves the plugin view visible and interactive, with no reload or remount.
6. Overlay view is removed or hidden on plugin unmount and main-window teardown.

## Non-goals

- Rewriting plugin UI as an iframe.
- Redesigning popup appearance or replacing the shared component library.
- Moving unrelated dialogs or menus unless they are currently rendered over plugin content and share this topbar flow.
