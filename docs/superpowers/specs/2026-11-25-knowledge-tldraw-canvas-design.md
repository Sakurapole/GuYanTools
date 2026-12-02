# Knowledge tldraw Infinite Canvas Design

> Date: 2026-11-25
> Status: Confirmed
> Scope: Knowledge canvas replacement, React island, tldraw content shapes, alignment and snapping

## 1. Context and Goals

The current knowledge canvas is a repository-built Vue SVG/DOM editor. This change replaces its interaction layer with tldraw embedded in the existing Vue knowledge page. Vue and Pinia remain responsible for page lifecycle, dirty state, persistence, IPC, and assets. React owns only tldraw and its shape DOM; it cannot access Electron, preload, SQLite, or the main process.

The canvas must support pan, zoom, multi-select, marquee selection, move, resize, rotate, undo/redo, copy/paste, z-order, images, and common geometry. It must also support common flowchart symbols (start/end, process, decision, input/output, document, database, subprocess, connectors), rich text, Markdown, code, and knowledge page/Todo/file references.

## 2. Data Policy

### 2.1 No legacy canvas compatibility

Do not migrate V1/V2 canvas data. Remove legacy V1/V2 types, codecs, conversion helpers, old canvas components, and tests after the replacement is wired. A `pageType = canvas` page is read only as the new tldraw format. Invalid or absent content opens a new blank document; it is not described as migration or compatibility. Old canvas elements are not guaranteed to survive, and release notes must say so explicitly.

### 2.2 New document envelope

`contentJson` stores a knowledge-owned envelope rather than transient React state:

```ts
type KnowledgeTldrawDocument = {
  type: 'guyantools.knowledge-tldraw-page'
  version: 1
  document: TLStoreSnapshot
  updatedAt: string
}
```

Persist the tldraw `TLStoreSnapshot` document portion (pages, shapes, bindings, assets, and schema). Session state such as selection, current tool, and pointer state stays in the current window. Persist a controlled viewport only if needed; never persist selection or temporary interaction state as page content.

Derive `contentMarkdown` and `contentText` from knowledge shapes. Preserve Markdown source, emit fenced code for code shapes, and include only searchable labels from ordinary geometry.

Images and files continue through existing knowledge asset APIs. Shapes store stable `assetId` and display metadata. React shapes never read the local filesystem.

## 3. React Island and Save Flow

### 3.1 Vue wrapper

Add `KnowledgeTldrawCanvas.vue` with a stable host element. It receives page ID, initial envelope, readonly state, theme, and asset/page/Todo callbacks. On mount it calls React `createRoot(host)` and mounts `KnowledgeTldrawApp`. It synchronizes external document changes and readonly state without replacing a local unsaved edit. React callbacks (`documentChange`, `dirtyChange`, `requestAsset`, `openPage`, `openTodo`) become Vue emits. On unmount, clear listeners and debounce timers and call `root.unmount()`.

The island is not an iframe and creates no Electron window. It does not bypass knowledge persistence.

### 3.2 React entry

Add `KnowledgeTldrawApp.tsx` to create the tldraw store/editor, load the new document snapshot, register custom ShapeUtils/tools, and listen only to user document-scope changes. Emit throttled snapshots and release listeners, editor references, and pending tasks on unmount. Selection, cursor, and temporary session changes must not dirty the knowledge page.

```text
KnowledgePage.vue -> KnowledgeTldrawCanvas.vue -> React createRoot
 -> Tldraw / Editor / ShapeUtils -> document snapshot change
 -> Vue update:modelValue -> knowledge_store.updateCanvasDraft
 -> existing updatePage IPC
```

Continuous editing updates the renderer draft and is throttled before persistence. Explicit save flushes immediately. Page switch/close must flush or use the existing dirty confirmation.

## 4. Shape Model

### 4.1 Built-in shapes

Use tldraw text, geo, draw, line, highlight, image, frame, group, and arrow shapes. Rectangle, ellipse, triangle, diamond, and other common geometry use built-in geo types.

### 4.2 Knowledge shapes

Each custom type has a dedicated ShapeUtil with typed/validated props, defaults, geometry, rendering, resize behavior, and edit state:

- `knowledge-rich-text`: title, paragraphs, emphasis, links, and lists stored as structured JSON.
- `knowledge-markdown`: source editor and preview through the existing sanitizer/marked pipeline.
- `knowledge-code`: language and code text using the existing code editor capabilities. Run only JavaScript in the existing same-origin module Worker, with a 3-second timeout and a 20,000-character output cap. The Worker blocks network, external script loading, and cross-context messaging. Execution output is transient and never saved as page content.
- `knowledge-flowchart`: `nodeKind`, label, description, style, common flowchart geometry, and arrow bindings.
- `knowledge-page-card`, `knowledge-todo-card`, `knowledge-asset-card`: stable IDs and Vue callbacks.

Never serialize Vue stores, Electron objects, or functions into tldraw records. Flowchart arrows use tldraw bindings, follow node movement/resizing, and are removed with deleted nodes.

## 5. Alignment, Distribution, and Snapping

Calculate page bounds for the active selection. Provide left edge, horizontal center, right edge, top edge, vertical center, and bottom edge alignment. Provide horizontal and vertical equal distribution, preserving first/last items and evenly positioning intermediate items. Each alignment command is one tldraw transaction and one undo unit.

During drag, compare active selection edges/center lines to other visible shapes. Within a fixed page-space threshold, snap to the nearest candidate and display guides. The threshold must not vary with zoom. Toolbar alignment and drag snapping share a pure geometry module. Tests cover negative coordinates, rotated bounds, multi-selection, overlaps, distribution, and zoom.

## 6. UI and Interaction

- Keep the knowledge page header/save state; replace the old toolbar with tldraw controls and knowledge-specific tools.
- Group tools into selection/hand, text, basic shapes, flowchart, rich text, Markdown, code, references, and media.
- Expose color, border, typography, size, lock, z-order, and content properties for the selection.
- Use familiar icon controls with tooltips and visible keyboard focus.
- Use existing `--ui-*` tokens and the restrained desktop product language; no decorative gradients, hero layout, or private radius/shadow system.
- Define clear pointer and keyboard boundaries between content editing and canvas shortcuts.

## 7. Dependencies, Safety, and Errors

Add compatible pinned React, React DOM, type, tldraw, and Vite React-plugin dependencies. Keep Vue SFC support and keep React/tldraw in renderer bundles only. Confirm tldraw production licensing before release and record the check; do not bypass license enforcement. Do not add tldraw sync; retain the current local SQLite/IPC path.

On parse failure, show a recoverable error and explicit clear/new-canvas action; do not silently overwrite an unsaved local draft. Invalid custom props normalize to defaults. Asset failures preserve IDs and offer retry/removal. React mount failures preserve original `contentJson` and block overwrite saves. Save failures retain dirty state and existing error notifications.

## 8. Acceptance Criteria

1. Create text, rich text, Markdown, code, common geometry, flowchart nodes/arrows, images, and knowledge reference cards.
2. Pan, zoom, marquee/multi-select, move, resize, rotate, copy/paste, undo/redo, and z-order work.
3. Six alignment commands and both equal-distribution commands work and each is one undo step.
4. Drag guides and snapping work for edges and center lines and are stable across zoom.
5. Markdown uses the sanitizer; code editing/language selection/restricted execution work and output is not persisted.
6. Flowchart bindings follow node changes and are cleaned on deletion.
7. Save/reopen preserves document records, content, shape types, geometry, bindings, z-order, and controlled viewport.
8. Legacy V1/V2 converters and old self-built canvas entry points are absent from active source; no migration claim is made.
9. React island unmount leaves no listener/timer/root; tab switching does not affect other pages.
10. Focused tests, typecheck, renderer build, lint, and manual smoke checks have explicit results.
