# Native Screenshot Basic Flow

Date: 2026-12-19

## Decision

The screenshot feature uses the existing Rust/Slint native UI runtime. The Electron/Vue
overlay is removed instead of being kept as a fallback UI. GPUI is not introduced in
this phase because the required surface is a transparent always-on-top image overlay
with pointer geometry and a small toolbar; Slint already provides the window, image,
pointer and property-binding primitives used by the built-in native plugins.

## Scope

Included:

- Capture one full-display PNG before the native overlay is shown.
- Display that PNG as the stable background of the native overlay.
- Create a region selection by dragging.
- Move the selection and resize it from its edges/corners before confirmation.
- Crop the selected region into a host-owned temporary asset.
- Edit the crop with the existing basic annotation tools.
- Copy, save, pin, cancel and complete.
- Send session state and the final screenshot result to the main renderer.
- Allow the main renderer to start and cancel the native screenshot session.

Excluded from this phase:

- OCR and PaddleOCR.
- UI-block recognition.
- AI-vision output.
- Electron/Vue overlay fallback.
- Window auto-detection as part of the default region flow.

## Flow

```text
main renderer or global shortcut
  -> screenshot:start-capture
  -> PluginHost.startNativeScreenshot
  -> NativeScreenshotHost captures and persists background.png
  -> Slint runtime starts and receives the bootstrap
  -> region selection over the full-screen background
  -> confirm
  -> host crops a temporary asset
  -> Slint annotation/editor state
  -> output or complete
  -> host broadcasts session state and ScreenshotRecognitionResult
```

## Communication

The main renderer and native runtime communicate through the existing PluginHost
runtime boundary. The renderer receives `screenshot:capture-state` and
`screenshot:capture-result`. The renderer can invoke `screenshot:cancel-capture`.
The native runtime reports `selecting`, `editing`, `outputting`, `completed`,
`cancelled` and `failed` states.

## Asset ownership

The host owns the temporary session directory. The full-display background and the
selected crop are files under that directory. The native process receives file paths,
not large image payloads over the runtime control channel. The host removes the
session directory and clears the native frame cache when the session ends.
