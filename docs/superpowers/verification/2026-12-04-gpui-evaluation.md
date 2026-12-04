# GPUI Evaluation

Date: 2026-12-04
Status: blocked before framework implementation
Platform: Windows 11 Pro build 26300

## Evidence

- Cargo search reports GPUI 0.2.2 on crates.io.
- The repository replaces crates.io with the configured `aliyun` registry source.
- `cargo info gpui --registry crates-io` failed because the registry mirror could not complete a TLS handshake.
- No GPUI crate source or crate archive is present in the local Cargo cache.
- The workspace therefore contains a candidate adapter that reports `unavailable`; it does not claim GPUI component or window support.

## Decision

Do not add a fake GPUI implementation or silently treat the unavailable adapter as a passing backend. Retry the real GPUI kit only after the Windows registry source is reachable or GPUI 0.2.2 and its dependency closure are supplied through an approved local/vendor mechanism.

## Not Tested

- GPUI P0 component rendering
- GPUI keyboard/IME/accessibility behavior
- GPUI Windows window startup, transparency, DPI or packaging
- GPUI startup, idle memory/CPU and binary size
