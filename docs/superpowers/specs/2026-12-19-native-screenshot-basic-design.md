# Native Screenshot Basic Flow

Date: 2026-12-20

## Decision

The screenshot feature uses the existing Rust/Slint native UI runtime. The Electron/Vue
overlay is not used for the capture surface. A single hidden Slint window and its runtime
are kept resident after prewarm and reused for later sessions; the runtime is stopped only
when it becomes unresponsive or the application exits.

The capture path is owned by the screenshot plugin, not `multi_platform_core`. It does not
create a full-screen PNG or transfer a large image through the runtime control channel. The
plugin's Rust runtime captures one display directly into a session-owned named shared-memory
mapping in raw BGRA8 format. The same runtime opens that mapping on a worker, converts only
the data needed by the editor to RGBA, and renders selection previews locally.

## Windows distribution and startup

The screenshot utility and desktop widgets are built-in Windows features. Both
use the native runtime. Screenshot recording shares the same overlay and needs
no separate installation.

1. Prepare the screenshot program on development startup and before desktop
   builds, Forge packaging and electron-builder distribution. Track Rust, Slint,
   OCR inputs, notices, manifests and path dependencies for incremental startup.
2. Stage the Release executable reported by Cargo, the plugin manifest and
   third-party notices under `desktop/resources/screenshot-native`. The packaged
   copy lives under `process.resourcesPath/screenshot-native` outside the ASAR.
3. Register `guyantools.screenshot-native` as a built-in from that directory.
   Migrate the former workspace registration without resetting user settings.
   Preserve permission checks and hidden prewarm. Keep desktop-specific startup
   preferences and window commands confined to desktop widgets.
4. Verify a cold build, a cache hit, changes to recording and OCR inputs, missing
   outputs, packaged recovery and the screenshot-to-recording flow.

## Scope

Included:

- T0-T9 performance instrumentation for request, capture, runtime, overlay, selection,
  crop, editor and asset-ready stages.
- Native GDI capture into a raw BGRA8 shared frame; no full-screen PNG bridge.
- A resident hidden native window with explicit prepare, open and dismiss controls.
- Native crop geometry in physical pixels with mixed-DPI bounds validation.
- A bounded asset reference that points to a crop view; asset registration does not copy
  or encode pixels.
- Background conversion, crop and annotation preview on a native worker so pointer input
  does not wait for image upload.
- Local annotation rendering for the editor preview.
- Image encoding only for final output. Save supports PNG, JPEG, WebP, and BMP.
- Copy, save, pin, cancel, complete and state/result notifications.
- Region recording from the selection toolbar, described below.
- Automatic teardown of the native screenshot layer after cancel, complete, or any
  successful output. Opening “保存图像” hides the overlay; closing the save
  window ends the session instead of going back to the editor.

Excluded from this phase:

- OCR and PaddleOCR.
- UI-block recognition.
- AI-vision output.
- Electron/Vue overlay fallback.
- Window auto-detection as part of the default region flow.

## Flow

main renderer or global shortcut
  -> screenshot:start-capture (T0)
  -> PluginHost reuses or prepares the hidden native runtime
  -> host passes display metadata only; plugin GDI BitBlt writes its shared BGRA frame (T1-T3)
  -> runtime.screenshot.session.open sends only frame metadata
  -> Slint shows the resident overlay (T4-T6)
  -> the user drags a region; the native UI computes the physical crop (T7)
  -> runtime.screenshot.capture registers a bounded asset view, without copying pixels
  -> native worker crops the shared frame and renders the local editor preview (T8)
  -> runtime.screenshot.session.state reports the asset-ready boundary (T9)
  -> native annotation state remains local to the editor
  -> output reads the crop, renders annotations and encodes the chosen format once
  -> host broadcasts the result and dismisses the native layer

## Region recording

The **录屏** action uses the latest registered crop. The native runtime sends only
the session and asset IDs over `runtime.screenshot.record`. The host resolves the
display and physical pixel bounds from the same validated selection as the editor.
The editor stays visible until the sandboxed recorder has rendered its controls.
After the editor hides, the host shows a transparent, click-through outline at the
selection and raises the floating toolbar on the same monitor. Edges at the monitor
boundary move inside the display without changing the crop. The toolbar skips the
taskbar until it becomes a playback window. The frozen screenshot and its annotations
stay out of the video.

The controls show elapsed time, the frame rate and two independent audio checkboxes.
The initial rate is 30 FPS. The other options are 15, 24 and 60 FPS. Both audio
sources start unchecked. Only **开始录制** requests live media. Windows loopback
and microphone input can be mixed into one audio track. If a requested device is
unavailable, the user can change the settings and retry. Pausing freezes elapsed
time. Ending from either state releases the tracks and opens a playable WebM preview
in the same window. Saving requires the plugin's existing `files.write` and
`system.dialog` grants. The preview holds an object URL for a session-local Blob.
Closing it releases the unsaved recording. The application does not keep a recovery
copy or a directory of temporary videos.

Capture requests the monitor's native pixel dimensions and draws the selected
rectangle at its original resolution. Odd-sized crops use CPU canvas readback to
avoid rescaling during color conversion. WebM recording prefers VP9, falls back to
VP8, and uses Opus when audio is selected. The initial player fits the current
monitor's work area and shows one screen pixel per recorded pixel when space allows.
Use **原始大小** to inspect larger recordings at that scale, or **适应窗口** to
see the whole frame. Neither playback option changes the file.

The selected FPS is a target. During recording the toolbar samples the rate of
frames drawn to the crop canvas. The recording keeps its initial frame rate and
source choices through pause and resume. Windows capture exclusion starts when
the user requests capture, before the host grants the screen. It covers both the
toolbar and border through pause and resume. The initial controls, error messages
after a failed start and the player remain visible in desktop previews.
A display removal or a change in display geometry
ends capture to prevent the selection from drifting to different content.

Verify with a moving target on a scaled secondary display, including an edge or
full-display selection. Check that the toolbar remains reachable, the desktop
receives input, the crop stays aligned, and paused motion is absent on replay.
Exercise silent, system-only, microphone-only and mixed recordings, an unavailable
microphone, and closing the toolbar before starting. Reopen the screenshot overlay
after each path.

## T0-T9 instrumentation

| Stage | Meaning |
| --- | --- |
| T0 | Main-process capture request received. |
| T1 | Host session allocated and begins capture/runtime work. |
| T2 | Shared BGRA frame is available. |
| T3 | Shared-frame metadata is assembled and ready to send. |
| T4 | Runtime/window is ready for the session. |
| T5 | Native overlay has been shown. |
| T6 | Selection input is enabled. |
| T7 | Selection released and native crop bounds are validated. |
| T8 | Local crop/editor image is ready. |
| T9 | Host asset reference is accepted by the native runtime. |

Host logs include traceId, sessionId and elapsed time. Native state events include
native elapsed time and stage details so capture, runtime, rendering and asset delays can
be separated in one trace.

## Save window and appearance

- “固定位置” keeps “桌面” and named location tags in one row. When tags
  overflow, only the tags scroll; the desktop shortcut and add button remain
  accessible. “添加路径标签” edits a draft; a folder picker fills the draft,
  not the current save directory. Only a successful Save adds and selects a tag.
- Tags use the screenshot plugin's existing private storage key
  `screenshot.fixed-directories`. Legacy path arrays are read and upgraded to
  `{ path, label }` entries on the next successful write.
- Slint uses Web motion timings for hover/selection (180 ms), icon press (90 ms)
  and dialog motion (220 ms). The native theme interpolates the UI palette for
  500 ms instead of copying Web's circular reveal. Reduced motion bypasses these
  transitions. The crop, preview pixels and exported image are not animated or tinted.
- In acrylic mode the save window uses the Windows backdrop when available or
  the existing small blurred frame otherwise. The in-window path tag dialog
  reuses the blurred image behind its tint so the controls and image edges below
  the dialog don't show through sharply. It uses an opaque surface in normal mode.

## Color picker before selection

While the overlay is waiting for a selection, mouse movement updates a local
pixel loupe from the frozen raw BGRA frame. The loupe shows a 15 by 9 nearest
pixel grid, the physical screen coordinate, a color swatch and the current value.
Shift toggles between lowercase hexadecimal and rgb(r, g, b); C sends the
displayed value through the plugin's existing system.clipboard capability.
The loupe is draw-only and disappears as soon as a selection drag starts, so it
does not take pointer input away from region selection. A click that does not
reach the minimum selection size returns to color picking.

## Pin image window

- Pinning ends the overlay and opens a native window. At 100% each source pixel
  maps to one physical screen pixel, even under Windows display scaling. The
  shadow lives outside the image; it doesn't expand or tint the captured area.
- Wheel up/down enlarges/reduces the full image by 10 percentage points per
  notch. The corner badge reports the current percentage. Ctrl+wheel adjusts
  image opacity instead. Display scaling does not change copy or save output.
- The independent native context menu is not clipped by the pinned image. It
  keeps rows and submenus inside the work area, groups commands like the main
  app's menu, and follows its light/dark, normal/acrylic and motion settings.
  On Windows the software-rendered acrylic menu blurs a small local backdrop
  sampled when the menu opens; it doesn't continuously recapture the desktop.

## Communication

The main renderer and native runtime communicate through the existing PluginHost runtime
boundary. The renderer receives screenshot:capture-state and screenshot:capture-result.
The renderer can invoke screenshot:cancel-capture.

The screenshot runtime accepts only these session controls:

- runtime.screenshot.window.prepare
- runtime.screenshot.session.open
- runtime.screenshot.session.dismiss
- runtime.screenshot.capture
- runtime.screenshot.record
- runtime.screenshot.output
- runtime.screenshot.session.complete
- runtime.screenshot.session.cancel
- runtime.screenshot.session.state

The recorder has its own sandboxed preload and non-persistent session.
`screen-recording:setup` returns the crop and display dimensions, theme and save
availability. `screen-recording:toolbar-ready` signals that the controls have
rendered on initial setup or on returning to idle after a failure.
`screen-recording:preview` switches the toolbar to the player.
`screen-recording:display-changed` invalidates capture geometry. Video and audio
stay local to that renderer. No recording data is sent through the plugin channel.

Host-initiated dismiss waits for a native acknowledgement before a new session can start.
Late frame, output and state events are rejected by session identity. Duplicate hotkeys
coalesce while the current session is still active rather than creating another overlay.

## Asset and lifecycle ownership

The host owns the shared-frame handle for the current session. The mapping name, physical
size, stride, display id and logical bounds are passed as metadata; no file path or PNG
payload is sent to the native runtime. The native worker opens the mapping, creates the
RGBA editor buffers and releases them when the session ends.

The AssetRef is a bounded pixel view (displayId, logical region, width and height).
capture records that view only. readRegion and PNG encoding happen at output time, and
annotation pixels are applied immediately before final PNG generation.

Cancel, complete and successful output all hide the native layer, clear the session and
close the shared mapping. A failed hide stops only the unhealthy runtime generation. The
resident window remains available for the next capture after a normal close.
