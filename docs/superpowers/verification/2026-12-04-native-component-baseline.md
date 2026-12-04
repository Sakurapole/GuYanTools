# Native Component Baseline

Date: 2026-12-04
Scope: Windows-first Stage 1 kit implementation

## Current Evidence

- The shared Rust adapter contract reports events, focus, accessibility, final state and optional screenshot references.
- The shared runner mounts an adapter, applies fixture actions, collects semantic/accessibility results and validates only fields declared by the fixture.
- Slint has a composable P0 component set in `native_apps/crates/native-ui-kit-slint/ui/components.slint` and a Window preview entry.
- wgpu has P0 component kinds plus layout hit testing, focus traversal, keyboard activation and IME composition state.
- Slint and wgpu fixture-parity tests execute the checked-in P0 fixtures on Windows.
- A Windows PowerShell smoke run created the Slint KitPreview native window, observed a responsive process, captured the window, and observed clean process termination.
- GPUI currently reports `unavailable`: GPUI 0.2.2 is not cached and the configured Windows registry mirror failed TLS resolution.

## Explicit Limitations

- The current fixture adapters validate the shared semantic boundary; they do not yet capture per-component rendered screenshots.
- The current Slint preview uses generated components, but visual token fidelity, DPI baselines and native accessibility inspection remain open.
- The wgpu kit is an opaque component/layout validation path. The standard HWND transparent overlay failure remains a separate platform limitation.
- Stage 1 is not complete until visual fixtures, accessibility evidence and the GPUI pass-or-reject decision are recorded.

## Commands

```powershell
cargo.exe test --manifest-path native_apps/crates/native-ui-contract/Cargo.toml
cargo.exe test --manifest-path native_apps/crates/native-ui-kit-slint/Cargo.toml
cargo.exe test --manifest-path native_apps/crates/native-ui-kit-wgpu/Cargo.toml
cargo.exe test --manifest-path native_apps/crates/native-ui-kit-gpui/Cargo.toml
pnpm run native-components:test
pnpm run native-components:fixtures
```
