# Desktop Tab Switcher Design

## Status

Approved direction for implementation after user confirmation on 2026-11-29.

## Goal

Replace the visible bottom navigation bar with a top-bar task switcher that presents all open tabs and supports three switcher layouts:

1. A Windows-like blurred grid with wrapping rows and vertical scrolling.
2. A Windows-like blurred single-row strip with horizontal scrolling.
3. A macOS Stage Manager-like right-side rail without a blurred backdrop.

The switcher must preserve existing tab lifecycle and route synchronization behavior.

## Scope

### In scope

- Remove the bottom bar from the main window composition.
- Add a task-switcher button to the right side of the top bar.
- Render previews for all open tabs using the existing Electron capture snapshot cache.
- Render all configured entry pages in a horizontally scrollable entry strip at the bottom of the first two modes.
- Render open tabs in the right-side rail for the third mode.
- Add a mode button at the upper-left of the switcher that cycles through the three modes.
- Persist the selected mode in `localStorage`.
- Support selecting a tab, selecting an entry page, closing closable tabs, `Escape`, and outside-click dismissal.
- Open and close with a coordinated 220ms transition; route activation after selecting a page completes when the switcher exit finishes.
- Keep `barStore` as the source of tab state and preserve its existing public tab lifecycle methods.

### Out of scope

- Capturing or mounting multiple live page instances at once.
- Taking over the operating system's native `Alt+Tab` shortcut.
- Removing bottom-bar configuration, sync collections, or existing route-tab synchronization contracts.
- Reworking plugin lifecycle, WebView lifecycle, or page keep-alive behavior.

## Existing Contracts To Preserve

- `useBarStore()` remains the source of `tabPages`, configured entry pages, and tab actions.
- `activateTabByUrl(url)` remains the navigation operation for selecting a tab.
- `openTab`, `closeTab`, and runtime-tab collection behavior remain unchanged.
- `useTabSnapshot` remains the snapshot cache and capture scheduler.
- Existing popup and detached-window modes continue to hide the main navigation chrome.

## Component Design

### `TaskSwitcher.vue`

Create a focused component under `desktop/src/windows/main/components/taskswitcher/`.

Responsibilities:

- Own open/closed state and selected switcher mode.
- Read tab and entry-page data from `barStore`.
- Read cached images with `getSnapshot(tab.url)`.
- Render the mode-specific layout and shared tab preview item.
- Handle outside click and keyboard dismissal.
- Expose a small trigger interface to the top bar through a named button slot or an emitted toggle event.

The component must not own routing rules or duplicate tab activation logic. It calls `barStore.activateTabByUrl()` and closes itself after a successful selection.

### Top bar integration

The top bar adds a task-switcher trigger near its existing right-side actions. The trigger uses the project's existing icon-button component and has a tooltip/title and accessible label. The overlay itself is teleported to `body` so its fixed positioning is independent of page scroll containers.

### App integration

`App.vue` removes the `<bottombar>` render branch from the main shell. The bottom-bar component file remains in place for the first migration so existing imports, tests, and configuration can be removed separately after the new switcher is verified.

## Data Flow

1. `App.vue` and route synchronization continue to update `barStore` and snapshot scheduling.
2. The top bar opens `TaskSwitcher`.
3. `TaskSwitcher` derives open tabs and entry pages from `barStore`.
4. Each preview displays a cached snapshot from the current theme and surface mode or an icon placeholder. Acrylic captures are composited over the active theme's window background before JPEG encoding. A theme or surface change clears the previews, and pages get fresh thumbnails as they are visited.
5. Selecting a preview invokes `activateTabByUrl()` and closes the switcher.
6. Selecting an entry page invokes the same activation path.
7. Closing a closable tab invokes `closeTab()` and keeps the overlay open unless the selected tab was removed and the store chooses a fallback.

## Layout Rules

### Grid mode

- Full-window fixed overlay with a translucent blurred backdrop.
- Header controls are pinned to the top of the overlay.
- Main preview region is a grid with stable preview dimensions.
- Grid uses wrapping rows and vertical scrolling when content exceeds available height.
- Entry strip is pinned to the bottom and scrolls horizontally.

### Horizontal mode

- Same full-window blurred overlay and entry strip as grid mode.
- Main preview region is a single non-wrapping row.
- Main region scrolls horizontally; cards do not shrink below the stable preview width.
- Cards are vertically centered in the scroll region.

### Stage-manager mode

- Main page remains visible.
- The entire mode background and rail container remain transparent; only the individual tab cards, mode control, and custom scrollbar remain visible.
- Rail is fixed to the right edge, has a bounded width, and scrolls vertically.
- The rail header has a mode switch and a toggle between fixed entries and open windows.
- The rail uses the shared `UiScrollbar`/`gt-scrollbar` component with a thin thumb that remains hidden until scrolling.
- The toolbar and list each project their direct children with a 900 px perspective and a −24° Y tilt. The list's vanishing point stays 110 px below the first item’s original top edge as the list scrolls. Keep the stacking contexts flat so the receding side of each item accepts hover and clicks.
- A hovered item turns to 0° in its original layout box. Entering from either side or interrupting a previous turn must give the same final position. Neighbouring items leave space for the straight edges, including at the bottom of the list. When the pointer leaves, the keyboard-focused item faces forward.
- Keep the original pointer position clickable during the turn, including when the pointer enters over the window close button. Verify both edges and the center of fixed entries and window cards, the last visible row after scrolling, rapid re-entry and reduced motion. Compare the projected corners and the gaps above and below each item.
- Clicking outside the rail closes the switcher.

## Interaction and Accessibility

- `Escape` closes the switcher.
- Clicking outside the switcher surface closes full-window modes; clicking the page outside the rail closes stage-manager mode.
- Selecting a tab activates it and closes the switcher.
- Closable tabs expose a close button with an accessible label and stop propagation so closing does not activate the card.
- Mode button cycles in the order grid -> horizontal -> stage-manager -> grid.
- The mode button label describes the next mode and the current mode is exposed to assistive technology.
- Reduced-motion users receive instant state changes.

## Persistence

Store the selected mode under a new namespaced key such as `guyantools.task-switcher.mode`. Invalid or unavailable stored values fall back to grid mode.

## Error and Empty States

- If a snapshot is unavailable, render the tab icon and name in a stable placeholder surface.
- If no runtime tabs are open beyond fixed entry pages, the entry strip remains usable and the preview region does not collapse.
- Snapshot failures remain non-blocking and continue to be logged by the existing snapshot composable.

## Verification Criteria

- The bottom bar is not rendered in the normal main window.
- The top-bar trigger opens and closes the switcher.
- All three modes render and can be cycled without route changes.
- Grid mode wraps and vertically scrolls.
- Horizontal mode stays on one row and horizontally scrolls.
- Stage-manager mode is right-aligned, not blurred, and vertically scrollable.
- Entry pages are visible and horizontally scrollable in the full-window modes.
- Selecting an existing tab activates its route and closes the switcher.
- Closing a closable tab updates the list without breaking the active route.
- `Escape` and outside click close the switcher.
- TypeScript checks and the desktop build pass for the changed surface.
