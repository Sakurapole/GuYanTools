# GuYanTools Android UHID Service

This directory builds a temporary Android ARM64 executable. The
desktop app pushes the executable to `/data/local/tmp`, grants execute
permission, and runs it through `adb shell` for the lifetime of one input
sharing session.

The service consumes newline-delimited JSON from stdin and creates virtual
keyboard/mouse devices through `/dev/uhid`. The protocol parser is kept
host-testable so malformed reports can be rejected without an Android device.

Build requirements:

- Android NDK with CMake toolchain
- CMake 3.22+
- Ninja
- `arm64-v8a` target support

The service emits `READY` after both virtual devices start. Keyboard reports
contain a modifier mask and up to six USB HID usages, including mute and volume
keys. The desktop router converts Windows virtual-key codes before sending them.
The screen mirroring and audio workflows use scrcpy independently.

Run the host protocol tests with CTest in a Debug build. Use the repository's
`android:uhid:build` script for the ARM64 desktop resource. The input smoke test
requires a device compatible with the executable's ABI.
