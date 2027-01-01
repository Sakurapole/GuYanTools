# Desktop Terminal Requirements

## Scope

- Local and SSH terminal sessions use the same renderer/session interaction model.
- Local and SSH configurations are independently editable terminal Profiles.
- Windows administrator Profiles are embedded in the current pane through an elevated PTY broker.
## Functional Requirements

### Shell Profiles

- Support platform-specific shell profiles.
- Windows profiles:
  - `pwsh.exe`
  - `powershell.exe`
  - `cmd.exe`
- Linux/macOS profiles:
  - `$SHELL` when available
  - fallback to `bash`, `zsh`, `sh`
- The app must expose detected profiles to the renderer and allow selecting the default profile.
- A Profile supports name, cwd, icon, font family/size/weight, background color/image; local Profiles additionally support admin mode.
- Background images are copied to application data and referenced through an app protocol URL.

### Terminal Rendering

- Renderer uses xterm.js.
- Support renderer mode selection:
  - `auto`
  - `standard`
  - `webgl`
- `webgl` failure must fall back to `standard` without breaking the session.

### PTY Behavior

- PTY backend is implemented in Rust with `portable-pty`.
- Support:
  - create session
  - list sessions
  - write input
  - resize terminal
  - kill session
  - attach session to target view
  - move detached session back to main view
- Session state is in-memory only.
- App restart does not restore sessions.

### Image / Sixel

- xterm image support is enabled through `@xterm/addon-image`.
- Sixel is controlled by a feature flag in app config.
- v1 target is "available and degradable", not perfect compatibility for every TUI/image workload.

### Clipboard / Context Menu

- Right click behavior is terminal-local:
  - if selection exists: copy selection to clipboard
  - otherwise: paste clipboard text into the PTY
- Renderer does not call Electron clipboard APIs directly.
- Clipboard access goes through preload and main-process IPC.

### Multi-Session / Windowing

- Main app provides a `/terminal` page.
- The view switch on `/terminal` selects Cards (卡片) or Classic (经典). New installations start with Cards. Upgrades keep the existing classic layout until the user switches.
- Launcher and session cards in both the main and detached workspaces use the terminal radius in 基础设置 → 常规 → 固定页面入口 → 终端. With 跟随全局 selected, they use 基础设置 → 常规 → 卡片圆角 or the material default when unset. Expanded sessions and Classic panes keep their full rectangular viewport.
- Classic retains the configuration sidebar, tabs, horizontal and vertical splits, master stack, dwindle, grid and saved connection layouts. The card view hides these layout controls.
- Each local profile and SSH profile has a launcher card. Click a launcher to create and locate a session card. The profile menu is available through the action button and right-click. The existing default to open local sessions in a separate window still applies.
- Click inside a local or SSH session card to type, select text or scroll terminal output directly. Click its title bar to expand it. 返回卡片 keeps input focused in the same session. Esc stays available to terminal applications. Direct requests from other pages open the requested terminal.
- Drag the title bar to move a session card, or drag the body of a launcher to move it. Drag any edge or corner to resize. Other cards move out of the way and automatic cards return to free slots when possible. Drag or scroll on empty space to pan, use 定位卡片 to find a card and 回到原点 to return to the starting position.
- With a title bar or launcher focused, Alt + arrow keys move the card and Alt + Shift + arrow keys resize it. Esc cancels an in-progress drag. 恢复默认卡片布局 clears custom card positions and sizes without changing classic splits.
- Profile card positions and sizes persist across restarts. Live card geometry belongs to the open sessions. Closing the last session leaves the launcher cards available.
- A session can be detached into a popup window.
- When a popup closes, its session reattaches to the main view.

## Non-Functional Requirements

- Prefer mature open-source implementations for non-core parts.
- Rust core owns terminal lifecycle and process control.
- Electron main process owns IPC routing, window management, and clipboard.
- Renderer owns xterm lifecycle and interaction behavior.

### SSH Profiles

- SSH Profile terminal metadata is stored with the saved connection.
- The configured cwd is applied after initial connect and after automatic reconnect.
## Validation Notes

- Rust PTY creation, NAPI export, and desktop renderer build are implemented.
- On Windows, headless smoke tests receive control sequences before a real emulator replies.
- The actual desktop path uses xterm.js, which provides the expected terminal-side responses during interactive use.
