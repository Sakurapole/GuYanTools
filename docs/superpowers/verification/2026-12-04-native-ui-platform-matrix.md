# Native UI Platform Matrix

Status: Windows-first feasibility validation in progress. This file records test evidence, not support promises.

## Scope Decision

- Windows is the initial validation target.
- WSL is not used to validate GUI behavior.
- Linux is deferred and remains unsupported/unverified until a named native desktop environment is selected and tested outside WSL.
- Slint is a prototype candidate only. Its licensing model requires a separate distribution decision before production adoption.

## Environment

| Item | Value | Evidence status |
|---|---|---|
| OS version | Windows 11 Pro, version 10.0.26300, build 26300, 64-bit | Observed |
| Rust toolchain | `rustc 1.100.0`, `cargo 1.100.0` | Observed |
| Rust target | `x86_64-pc-windows-msvc` installed | Observed |
| Display scale / monitor layout | Primary display and scale must be recorded before product benchmark; prototype window bounds were observed | Partial |
| GPU / driver | NVIDIA GeForce RTX 5070 driver 32.0.16.2101; AMD Radeon(TM) Graphics driver 32.0.11024.2 | Observed |
| Package format | Existing Windows packaging, native artifact staging not yet designed | Unverified |

## Prototype Matrix

| Backend | Build | Launch | Transparent | Frameless | Always on top | DPI / monitor | Clean exit |
|---|---|---|---|---|---|---|---|
| Slint | Pass | Pass | Pass by pixel inspection | Pass after `no-frame: true` | Pass | Not benchmarked | Pass, exit code 0 |
| winit + wgpu | Pass | Pass | Fail on standard HWND surface: opaque white surface | Pass | Pass | Not benchmarked | Pass, exit code 0 |

## Window Behavior Notes

Record each behavior as observed, unavailable, or not tested. A successful compile is not runtime evidence. Click-through and all-workspaces behavior are not required for this first feasibility gate; they remain later product acceptance items.

Observed prototype details:

- Slint created a visible window titled `GuYanTools Slint Prototype`, returned a real Win32 window handle, rendered its panel, and showed the desktop through the transparent outer area after `no-frame: true`.
- winit/wgpu created a visible window titled `GuYanTools wgpu Overlay Prototype`, initialized a GPU surface, and reported `[Opaque, PreMultiplied]` alpha modes. The standard HWND surface still rendered an opaque white rectangle in the desktop capture.
- Both prototypes supported always-on-top and clean smoke exit with exit code `0`.
- The wgpu transparent path is not accepted for the product overlay. A later prototype must use a Windows composition/DirectComposition surface or another verified alpha-capable presentation path before Stage 4 can claim transparent overlay support.

## Dependency and License Notes

- Slint prototype version is pinned in its Cargo manifest. Prototype compilation does not approve Slint for product distribution.
- winit and wgpu are separately licensed dependencies; inspect the resolved dependency/license report before product packaging.
- Record `cargo tree` and binary size after both prototypes build.

## Decision

Windows prototype gate: Slint is viable for the next architecture stages. winit/wgpu is viable for GPU initialization and window/input prototyping, but its standard HWND transparent surface is not yet viable for the product screenshot overlay. Stage 1 and Stage 2 may proceed because they are platform/protocol/token work; Stage 4 remains blocked on a verified wgpu composition path.
