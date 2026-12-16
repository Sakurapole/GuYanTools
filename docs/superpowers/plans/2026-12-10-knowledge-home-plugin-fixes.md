# GuYanTools multi-area fixes

> Implementation checklist; execute each area with a focused regression test and separate repository commit where applicable.

**Goal:** Add canvas text-size controls, center and standardize the home grid, remove standalone routes for built-in knowledge editors, default-select all sandbox-allowed declared plugin permissions, and repair Bilibili marketplace packaging.

**Architecture:** Preserve existing Tldraw shape documents by migrating legacy size styles to a new optional pixel-size property. Keep home widget sizing in the existing grid model and shared renderer shell. Filter only built-in knowledge-editor host pages from standalone navigation. Keep the permission matrix as the host authority and mirror defaults in the install dialog. Make the Bilibili plugin UI-only because its worker module is unused, then pin the new plugin commit in the marketplace catalog.

**Tech Stack:** Vue 3, TypeScript, React/Tldraw, Vitest, Electron plugin host, Node.js.

## Tasks

- [ ] Tldraw: shared px text-size property and right-panel editor for built-in and custom text shapes; migrate S/M/L/XL text sizes without changing stroke width.
- [ ] Home grid: center used widget bounds symmetrically, support 1–6 by 1–6 non-shortcut widgets, and add a shared widget content shell plus authoring constraints; shortcuts keep existing sizing controls.
- [ ] Knowledge editor routing: mark built-in knowledge editor host pages and remove only their standalone routes/cards; closing a knowledge tab must prevent selection watchers from reopening it and must unmount embedded views.
- [ ] Plugin permissions: preselect every manifest-declared permission permitted for sandboxed plugins in both install and re-approval dialogs; users retain per-permission control and explicit confirmation.
- [ ] Bilibili plugin and marketplace: v0.2.7 removes the unused worker entry/runtime, packaging tests verify UI-only entries, and marketplace catalog/mirror metadata pin the new plugin commit.
- [ ] Validate changed files, run focused tests/types/builds/catalog validation, and commit each changed repository separately without pushing.

## Preserved boundaries

- Third-party plugin workers remain sandboxed HTML documents; do not weaken host validation.
- Plugin site logic remains in the plugin repository; host permissions remain the only authority.
- Preserve all pre-existing dirty files in the GuYanTools checkout.
