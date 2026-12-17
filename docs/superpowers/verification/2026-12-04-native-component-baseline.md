# Native Component Baseline

Date: 2026-12-04
Scope: Windows-first Stage 1 kit implementation

## Current Evidence

- The shared Rust adapter contract carries design samples only: component identity, theme, visual state and token refs. Framework behavior is tested locally by each kit and is not compared across kits.
- Slint is an independent crate with all P0 fixture components, generated token mapping, state/action handling and deterministic light/dark PPM output.
- wgpu is an independent crate with P0 widget state/action models, hit testing, focus traversal, IME selection/editing, structured accessibility snapshots and offscreen BMP rendering.
- GPUI 0.2.2 is an independent crate with a P0 gallery, fixture adapter, TestAppContext window bounds and button interaction tests.
- All three kit crates have their own lockfiles and were tested on Windows with isolated direct-registry Cargo home. The generated fixtures now contain light/dark samples for every declared visual state.

## Stage 1 Gate

Passed for the declared Windows-first kit scope. All three kits have real framework-backed implementations, consume the shared token vocabulary, and pass checked-in P0 design-sample tests. Cross-framework pixel, event, focus and accessibility-text equality is explicitly not part of this gate.

## Explicit Limitations

- Slint and wgpu screenshot evidence is deterministic software/offscreen output, not a transparent production overlay.
- GPUI preview creates a real Windows window, remained responsive, produced a desktop screenshot, and exited cleanly in the final smoke.
- Accessibility evidence consists of structured semantic snapshots. OS-native UIA/AccessKit tree inspection is not claimed.
- Wgpu text metrics use deterministic approximations rather than full font shaping.
- Native-window DPI 100/125/150 comparison and Linux desktop behavior remain deferred.

## Verification Commands

```powershell
$env:CARGO_HOME = Join-Path $env:TEMP 'guyantools-cargo-direct'
cargo.exe test --manifest-path native_apps/crates/native-ui-contract/Cargo.toml --locked
cargo.exe test --manifest-path native_apps/crates/native-ui-kit-slint/Cargo.toml --offline --locked
cargo.exe test --manifest-path native_apps/crates/native-ui-kit-wgpu/Cargo.toml --offline --locked
cargo.exe test --manifest-path native_apps/crates/native-ui-kit-gpui/Cargo.toml --offline --locked
pnpm run native-components:test
pnpm run native-components:fixtures
```
