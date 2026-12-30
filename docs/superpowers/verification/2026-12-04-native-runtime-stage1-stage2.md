# Native Runtime Stage 1 and Stage 2 Verification

Date: 2026-12-04
Scope: Windows-first Stage 1 and Stage 2 implementation

## Implemented

- Versioned TypeScript and Rust protocol envelopes with request/response/event/ping/pong/cancel types.
- 1 MiB control-message limit, structural validation, protocol-version rejection, required request/response fields, and structured errors.
- Windows Named Pipe transport and non-Windows Unix socket transport with a per-start token, plugin ID, generation, and protocol-version handshake.
- Length-prefixed frames, one active client per runtime, idempotent endpoint close, stale/invalid handshake rejection, and bounded frame size.
- `NativeRuntimeManager` state transitions, generation-safe cleanup, startup timeout, process-exit cleanup, and broadcast of theme events.
- Historical native runtime manifest fields for `native-ui`/`native-hybrid`, platform-relative binary entries, window policy declarations, and `ui.native-window` permission. The current contract retains `native-ui` and removes `native-hybrid`.
- Native runtime resolution rejects path traversal, symlink escape, non-regular files, unsupported platform entries, and unapproved trusted-native declarations.
- A standalone Rust `runtime-sdk` and fake native runtime read a one-time bootstrap from stdin and complete the same handshake. They are independent Cargo workspaces because resolving them in the Slint root workspace hit a yanked transitive crate in the configured mirror; both build/test offline from cached dependencies.
- Host lifecycle hooks start native runtime processes for records explicitly authorized by the host and stop them during disable, uninstall, startup failure, and application quit cleanup.
- Typed renderer APIs expose only native runtime summaries and stop control; endpoint addresses, tokens, child processes, and arbitrary channel invocation are not exposed.
- JSON UI token source with deterministic CSS and Rust generation, version checking, and preserved `ui-core` package output paths.
- P0 component matrix and 15 generated fixtures derived from the Web Component contract surface. Rust fixture decoding and cross-package contract validation are in place.

## Explicit Limitations

- No Slint, GPUI, or wgpu product component kit has been implemented in Stage 2. The P0 contract and fixture layer is the input for those later backend stages.
- The completed commit is a foundation only: runtime protocol/lifecycle, token generation and JSON component contracts are implemented, but the actual Rust UI kits are not.
- The completed commit does not migrate the screenshot workflow. Native capture exists independently, while selection, annotation, OCR, clipboard, save, pin, knowledge and AI flows remain in the Electron path.
- No Linux support is claimed. WSL was not used for window validation.
- Standard winit/wgpu HWND presentation did not pass transparent overlay pixel validation on Windows; Stage 4 still needs a verified DirectComposition/composition-surface path.
- Native runtime process startup expects the trusted binary to read its one-time bootstrap JSON from stdin and connect back to the supplied endpoint. No third-party native plugin distribution is enabled.
- Slint license/distribution approval remains a Stage 0/6 product decision.

## Verification Commands

```powershell
pnpm --dir desktop exec vitest run --config vite.main.config.ts src/main/native-runtime
pnpm --dir desktop run test:plugin-platform
pnpm --dir desktop run typecheck
pnpm --dir packages/ui-core run test
pnpm --dir packages/ui-core run build
pnpm run tokens:check
pnpm run native-components:test
cargo test --manifest-path native_apps/Cargo.toml --workspace
```

Results on 2026-12-04:

- Native runtime focused tests: 5 files, 18 tests passed, including bidirectional request routing and the Rust fake runtime supervisor handshake.
- Plugin platform tests: 40 files, 195 tests passed.
- Desktop TypeScript typecheck: passed.
- UI Core tests: 18 files, 128 tests passed.
- UI Core build: passed.
- Token check: passed.
- Native component contract check: 15 P0 components passed.
- Rust workspace tests: passed for the verified workspace members (`runtime-protocol`, `native-ui-contract`, `ui-tokens`, and the two Windows prototypes).
- Standalone Rust runtime SDK check/test: passed offline with cached Tokio 1.48.0.
- Standalone Rust fake native runtime check: passed offline.

## Next Execution Order

The existing commit provides the runtime foundation, JSON token generation, component contracts and fixtures. It does not provide a Rust UI kit or a native screenshot product.

The next implementation stage is therefore the actual P0 component kits:

1. `native-ui-kit-slint`;
2. `native-ui-kit-wgpu`;
3. `native-ui-kit-gpui` as a real candidate;
4. Web/Slint/wgpu/GPUI semantic and visual fixture comparison.

Only after those kits pass their Stage 1 gate should the complete screenshot workflow be moved into `guyantools.screenshot-native`, the host-owned highest-trust built-in plugin. That migration includes selection, capture, all annotation tools, OCR, clipboard, file save, pin, knowledge, AI, cancellation, retry and Electron fallback. Highest trust remains host-mediated typed capability access; it does not grant unrestricted Electron or filesystem access.
