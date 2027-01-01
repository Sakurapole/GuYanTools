# Rust 原生插件开发指南

用一个可点击的 Slint 计数器走完创建、本地安装、热更新、测试和发布流程。以下命令在 GuYanTools 仓库根目录的 PowerShell 中运行。示例插件工程放在仓库外的同级目录，方便独立管理版本。

## 1. 准备工具

准备仓库使用的 Node.js、pnpm、Git 和 Rust 工具链。Windows 示例使用 MSVC、C++ 构建工具和 Windows SDK。GPUI 需要 FXC，CLI 会依次检查 `GPUI_FXC_PATH`、PATH 和 Windows SDK 的 x64 编译器。发布到 GitHub 时还要准备 GitHub CLI 和目标仓库权限。

```powershell
node --version
pnpm --version
cargo --version
rustc --version
git --version
pnpm install
pnpm run build:guyantools-plugin
pnpm run guyantools-plugin native --help
```

构建命令按依赖顺序生成 plugin-sdk、plugin-vite 和 plugin-cli。`pnpm run guyantools-plugin` 调用仓库内的 `packages/plugin-cli/dist/index.js`。示例不依赖已发布的 npm 包。若从其他目录操作，可通过 `node <仓库绝对路径>/packages/plugin-cli/dist/index.js native ...` 调用，`--root` 相对于当前目录解析。

## 2. 创建第一个窗口

```powershell
pnpm run guyantools-plugin native create desk-counter --id example.desk-counter --backend slint --root ..
pnpm run guyantools-plugin native doctor --source --root ../desk-counter
pnpm run guyantools-plugin native preview --root ../desk-counter
```

预览窗口打开后点击“+ 1”确认计数增加，关闭窗口再继续。`preview` 传入 `--preview` 并使用 `GuyanApp::preview()`，适合离线检查界面。它不提供真实的文件、网络、存储或托盘服务。

- `create` 的 `--root` 指定新工程的父目录，`build-all` 的 `--root` 指定多个插件工程的父目录。单个插件命令的 `--root` 指定包含清单的插件目录，省略时使用当前目录。
- 工程名使用小写字母、数字和连字符，以字母开头。已有目录不会被覆盖。`--id` 建议使用自己的命名空间，省略时为 `guyantools.<工程名>`。
- `--backend` 可取 `slint`、`gpui` 或 `wgpu`，默认使用 Slint。三套模板都接入 Rust 应用 SDK、对应的 UI kit、主题和窗口事件。
- CLI 默认从当前仓库解析 Rust SDK。使用单独分发的 CLI 时，在创建阶段传入 `--sdk-root D:\code\GuYanTools\native_apps\crates`，也可设置 `GUYANTOOLS_NATIVE_SDK_ROOT`。Cargo 使用本地路径依赖，移动工程或在 CI 中构建时，请确保 `Cargo.toml` 指向同一版本的 SDK 和 UI kit。

```text
desk-counter/
  Cargo.toml                       Rust 依赖和构建目标
  Cargo.lock                       锁定依赖版本
  src/main.rs                      窗口、事件处理和宿主连接
  guyantools.plugin.json           安装清单
  guyantools.native.plugin.schema.json
  README.md
  .gitignore
  bin/desk-counter.exe             首次构建后生成的安装入口
  .guyantools/plugin.dev.json      开发时生成的会话文件
  .guyantools/native/              每次热更新的独立程序副本
```

## 3. 读懂清单和授权

以下为 Windows 计数器的最小示例。脚手架还会写入 `$schema`，编辑器可据此提示字段。用 `native schema --root ../desk-counter` 重新生成本地 schema。

```json
{
  "schemaVersion": "1.1",
  "id": "example.desk-counter",
  "name": "example.desk-counter",
  "version": "0.1.0",
  "displayName": "桌面计数器",
  "description": "打开一个原生计数器窗口",
  "pluginApiVersion": "1.0.0",
  "hostVersionRange": ">=1.1.0",
  "trustLevel": "trusted",
  "runtime": "native-ui",
  "entry": {},
  "permissions": ["ui.native-window", "commands.execute"],
  "capabilities": [],
  "contributes": {
    "commands": [{ "id": "example.desk-counter.open", "title": "打开计数器" }]
  },
  "nativeUi": {
    "backend": "slint",
    "protocolVersion": 1,
    "tokensVersion": "1.0.0",
    "entry": { "win32": "bin/desk-counter.exe" },
    "windows": [{ "id": "main", "role": "tool-window" }]
  }
}
```

`trusted` 是作者对运行模式的声明，不能证明发布者身份。原生程序以当前系统用户身份运行，可以直接使用该用户的系统资源。确认来源后，用户需要在权限对话框中手动勾选“运行原生窗口”。宿主逐项检查清单声明和用户授权。`capabilities` 描述插件提供的业务能力，不能授予宿主权限。

| 字段               | 使用方式                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------ |
| `runtime`          | 本 CLI 创建和打包纯 Rust `native-ui`。Web Worker 使用独立的 `sandboxed` 契约。                               |
| `nativeUi.entry`   | 当前系统使用 `win32`、`linux` 或 `darwin` 对应的相对路径。CLI 使用 `bin/` 下的程序，禁止路径逃逸和符号链接。 |
| `nativeUi.windows` | `tool-window` 表示普通工具，`desktop-widget` 表示桌面组件，`overlay` 由宿主的专用会话控制。                  |
| `permissions`      | `ui.native-window` 允许原生程序启动。`commands.execute` 用于命令。按需申请存储、网络和 `observability.logs` 等权限。                 |
| `activationEvents` | `["onStartup"]` 可提供独立的运行时启动选项，用户还需启用插件并打开该选项。                                   |

## 4. 接入宿主、命令和主题

入口在 `src/main.rs`。正常运行时通过 `GuyanApp::connect()?` 接受宿主启动参数并完成本地握手。连接失败应显示或记录错误。只有显式指定 `--preview` 时才进入离线模式。

以 Slint 为例，在模板的定时器中处理事件。清单使用完整命令 ID，SDK 收到去掉插件命名空间的 `open`。以下片段沿用模板的 `app`、`ui`、`focus` 和 `apply_theme`。

```rust
while let Some(event) = app.try_recv() {
    match event {
        AppEvent::Theme(mode) => {
            let theme = if mode == "dark" { ThemeMode::Dark } else { ThemeMode::Light };
            apply_theme(&ui, theme);
        }
        AppEvent::Command { id, .. } if id == "open" => focus(&ui),
        AppEvent::Window(WindowAction::Show | WindowAction::Focus) => focus(&ui),
        AppEvent::Window(WindowAction::Hide) => { let _ = ui.hide(); }
        AppEvent::Window(WindowAction::Close) | AppEvent::Disconnected => {
            let _ = slint::quit_event_loop();
            return;
        }
        _ => {}
    }
}
```

SDK 的宿主请求会等待响应。文件、网络和存储等耗时调用应放到后台线程，结果交回 UI 线程。开发时可对照 `native_apps/crates/app-sdk/src/services.rs`。

`GuyanApp::logger()` 提供 `info`、`info_with_meta`、`error` 和 `error_with_meta`，日志会进入插件平台统一运行日志页。申请 `observability.logs` 后使用。日志调用会等待宿主确认，因此从后台线程调用，或只在低频的生命周期节点写入。

运行日志适合记录业务状态变化和单次操作结果。例如，灵动词岛记录歌曲、艺人、歌词来源和匹配耗时，桌面组件记录整理预览及移动或撤销的处理数量和耗时。日志按本机日期保存，每个自然周结束后归档，用户可以在主应用按日期查看。

```rust
let logger = app.logger();
logger.info("原生插件已连接")?;
logger.error_with_meta(
    "读取媒体状态失败",
    serde_json::json!({ "operation": "media.get-state" }),
)?;
```

原生运行时的 `runtime.host.get-theme` 和 `theme.changed` 同时提供颜色模式 `mode`（`light` / `dark`）与材质 `surfaceMode`（`normal` / `acrylic` / `liquid-glass`）。旧宿主未提供材质时按 `normal` 处理。Rust SDK 分别投递 `AppEvent::Theme(mode)` 和 `AppEvent::SurfaceMode(material)`。也可在工作线程调用 `app.get_theme()` 取得当前材质。内置 Slint 窗口使用系统背景或已有合成层承载液态玻璃，在内容下方绘制定向高光。插件需要自行渲染所选材质，并为不支持系统模糊的窗口提供可读的底色。

| 功能                     | Rust 方法                    | 宿主权限                                               |
| ------------------------ | ---------------------------- | ------------------------------------------------------ |
| 本插件设置               | `storage_get`、`storage_set` | `storage.self`                                         |
| 读取或保存用户选择的文件 | `files_open`、`files_save`   | `system.dialog` 及相应的 `files.read` 或 `files.write` |
| 请求网络                 | `network_fetch`              | `network.fetch`，受宿主网络策略限制                    |
| 读取播放状态             | `media_get_state`            | `media.preview`                                        |
| 注册快捷键               | `shortcuts_register`         | `system.shortcuts`                                     |

## 5. 构建、本地安装和启动

### 一键编译全部 Rust 插件

在仓库根目录选择一种构建方式。下列命令会自动构建 CLI，再按目录名顺序逐个编译 `native_apps/apps/` 下同时包含 `Cargo.toml` 和 `guyantools.plugin.json` 的直接子目录。

```powershell
# Debug
pnpm run native-app:build-all

# Release
pnpm run native-app:build-all:release
```

仓库批量构建共用 `native_apps/target/` 缓存，优先采用已设置的 `CARGO_TARGET_DIR`。两个模式都会更新各个插件清单指定的 `bin/` 程序。编译不会自动安装插件，也不会把它们加入桌面应用安装包。

如果 CLI 已构建，可直接指定另一组工程的父目录。自定义目录默认在其下的 `target/` 缓存编译结果。

```powershell
pnpm run guyantools-plugin native build-all --root D:\code\native_apps\apps --release
```

执行时显示当前进度和工程名。全部成功后输出每个插件的 ID、Cargo 产物路径和安装入口。遇到错误时命令会标明失败的工程并停止，之前已成功构建的程序仍保留。Windows 下如果无法覆盖运行中的程序，请先在插件管理页关闭对应窗口再重试。

### 构建和安装单个插件

```powershell
pnpm run guyantools-plugin native build --root ../desk-counter
pnpm run guyantools-plugin native validate --root ../desk-counter
pnpm run guyantools-plugin native doctor --root ../desk-counter --host-version 1.2.0
```

1. 打开 GuYanTools 的“插件” → “添加插件” → “本地”。选择 `desk-counter` 工程根目录，点击“注册插件”。
2. 确认程序和权限来源，手动勾选“运行原生窗口”，保留需要的命令权限并确认。
3. 在已安装列表中启用插件，点击“打开应用”。检查计数器是否可操作，切换应用主题后检查配色。
4. 在任务管理器查看插件 PID 和资源占用。停用插件后应关闭进程，重新打开应用仍使用已登记的安装入口。

本地目录直接作为插件根目录，移动目录后需要重新注册。

Windows 版内置桌面整理与图标收纳引擎（`desktop-widgets`）和截图录屏（`screenshot-native`）。`pnpm run desktop:start` 会按需编译并准备这两个程序。`build:app`、Forge 打包和 Windows 安装包构建也会准备它们。开发环境使用 `desktop/resources/` 下的对应目录，安装后使用应用的 `resources/` 目录。无需选择本地目录、导入 ZIP 或手动启用。

所有桌面组件插件均由用户单独安装和启用。要复用 Slint 卡片，声明 `render: "card"` 和受信任的原生命令。宿主负责绘制、移动、多显示器布局和用户外观。通过 `GuyanApp::desktop()` 管理自有实例，通过 `AppEvent::DesktopChanged` 接收通知。只有管理实例的操作才需额外申请 `desktop.instances.manage`。参见[最小读取示例](../../../native_apps/crates/app-sdk/examples/desktop_card.rs)和[按需启动的壁纸插件](../../../native_apps/apps/wallpaper-engine/README.md)。

需要独立窗口时，可在 `contributes.desktopWidgets` 声明 `render: "native"`，关联 `desktop-widget` 窗口，并申请 `ui.contribute` 与 `ui.native-window`。获批后从“桌面组件 → 扩展组件”打开，在原生进程中处理显示、隐藏、关闭和断连。协议 v1 共用进程入口，一个插件的多项原生贡献共用窗口控制。参见[桌面歌词清单](../../../native_apps/apps/desktop-lyrics/guyantools.plugin.json)与[桌面组件接入](../DesktopComponents/plugin-api.md)。开发灵动词岛时可执行以下命令，安装目录选择 `native_apps/apps/lyric-island`。

```powershell
pnpm run native-app:build lyric-island
pnpm run native-app:dev lyric-island
```

## 6. 自动重编译与热更新

保持 GuYanTools 打开，另开一个终端，在仓库根目录启动监听。

```powershell
pnpm run guyantools-plugin native dev --root ../desk-counter
```

1. 看到“Rust 开发会话已就绪”后，在“添加插件” → “本地开发会话”选择同一目录，点击“连接开发会话”。已注册的本地插件也可以从详情页重连。源码开发版宿主启动时会尝试连接已有的有效本地会话。
2. 打开计数器，修改 `src/main.rs` 中的 `preferred-width: 420px` 并保存。CLI 监听 `src/`、`ui/`、`assets/`、`resources/`、`build.rs`、Cargo 配置与清单。
3. 编译成功后 CLI 写入独立的程序副本，再原子替换 `.guyantools/plugin.dev.json`。宿主校验插件 ID、目录、授权和清单后重启正在运行的进程。观察窗口宽度和 PID 变化。未运行的插件会在下一次打开时使用新入口。
4. 编译失败时修复错误并保存即可重试。热更新会重启进程，计数等内存状态会重置。需要保留的数据可通过 `storage.self` 持久化。
5. 在 CLI 按 Ctrl+C 或在宿主点击“断开开发会话”。宿主停止开发进程。需要保留最新修改时再运行一次 `native build`，随后手动打开插件。

开发会话只作用于同一目录的本地安装，不会覆盖 Git 或市场安装记录。原生会话只需相对 `nativeEntry`，无需启动 Vite 或填写端口。不要提交会话文件、令牌和开发副本。变更 ID、权限、命令或窗口等清单内容后，请停用插件、重新构建和注册、重新确认权限，再连接开发会话。

## 7. 主窗口 DOM 入口

插件可以把按钮或受限的交互 DOM 注册到主窗口。宿主在当前主渲染器中创建 DOM 和 ShadowRoot，不为每个插件额外创建覆盖窗口。

清单需要声明 `ui.main-window`、`ui.contribute`、`commands.execute`，并在 `contributes.extensions` 中使用 `location: "main.floating"`。

```json
{
  "permissions": ["ui.main-window", "ui.contribute", "commands.execute"],
  "contributes": {
    "commands": [
      {
        "id": "example.desk-counter.open",
        "title": "打开计数器",
        "visibility": "main-window"
      }
    ],
    "extensions": [
      {
        "id": "open",
        "location": "main.floating",
        "title": "打开计数器",
        "icon": "clock",
        "commandId": "example.desk-counter.open",
        "position": {
          "mode": "anchor",
          "anchor": "top-left",
          "offset": { "x": 16, "y": 20 }
        }
      }
    ]
  }
}
```

`ui.main-window` 是 elevated 权限，默认不批准。插件管理页会同时提供每个入口的显示开关。隐藏入口不会停用插件，也不会撤销权限。

`position` 支持九宫格锚点和绝对坐标。锚点入口可以用 `offset` 微调，`offset.x` 为正数时向右移动，`offset.y` 为正数时向下移动。右侧或底部锚点要向窗口内留出距离时使用负偏移。绝对坐标示例为 `{ "mode": "absolute", "x": 420, "y": 96 }`，坐标原点是主窗口左上角。省略 `position` 时使用默认右下角位置。

入口也可以声明 `content.root`，宿主会把受限 Remote UI 树渲染到主窗口。支持受控节点、属性和 `click`、`input`、`change` 事件，禁止脚本、任意 HTML、密码输入、外部图片和固定定位样式。

Windows 内置截图也使用这套入口机制。应用启动时会预热隐藏的截图窗口。用户隐藏入口或撤销 `ui.main-window` 权限后，主界面不再显示截图按钮。点击入口或使用截图快捷键可以框选区域，随后可在工具栏选择录屏。

录屏复用截图插件的 Rust 进程。主进程根据当前截图会话和选区 ID 授予一次录制，等原生工具栏就绪后结束截图会话。点「开始」才采集实时画面。默认录制框选区域，30 FPS，系统声音和麦克风默认关闭。在「设置」中可改选窗口、编码器、画质、鼠标显示、音频设备、码率与音量。

区域模式优先使用 DXGI 和 D3D11 裁剪，兼容模式通过 GDI 读取矩形。窗口模式只捕获明确选中的窗口。Media Foundation 优先尝试硬件 H.264，自动模式可回退到软件编码。成品为 MP4，选中声音时包含一条 AAC 音轨。录制阶段不启动额外的 Web 窗口。回放阶段只传递受限的媒体地址，另存为时重新校验 `files.write` 与 `system.dialog`。

未保存的视频位于用户数据目录下的 `screen-recordings/<录制 ID>/clip.mp4`。正常关闭回放会丢弃临时文件。若录制被异常终止，下次从「录屏 → 设置 → 恢复上次录屏」打开最近的可用片段并另存为。录屏通道仅供内置截图插件使用。详见[原生录屏设计](../../superpowers/specs/2026-12-31-native-screen-recording-design.md)和[验证记录](../../superpowers/verification/2026-12-31-native-screen-recording.md)。

## 8. 随应用启动和托盘菜单

需要常驻的歌词岛或桌面组件时，在清单顶层增加 `"activationEvents": ["onStartup"]`。插件启用后，在插件设置打开“随应用启动运行插件”。下次启动时宿主只拉起进程，让插件自行恢复桌面界面。将设置窗口放在 `open`、`Show` 或 `Focus` 事件中显示。计数器模板默认直接显示主窗口，多窗口插件需要调整这段逻辑。

要从托盘打开计数器，给 `permissions` 增加 `ui.tray`，保留 `commands.execute` 和原来的 `contributes.commands`，在 `contributes` 中加入以下 `tray` 字段。

```json
{
  "tray": {
    "items": [
      {
        "kind": "submenu",
        "id": "counter-tools",
        "label": "计数器",
        "items": [
          {
            "kind": "item",
            "id": "open-counter",
            "label": "打开计数器",
            "commandId": "example.desk-counter.open"
          }
        ]
      }
    ]
  }
}
```

可折叠设置卡片可参考 `native_apps/apps/lyric-island/guyantools.plugin.json` 的 `contributes.tray`。声明 `resultType: "object"` 的命令通过 `app.try_recv_request()` 读取，处理后调用 `request.respond(state)` 返回最新状态。完整的读写处理见 `native_apps/apps/lyric-island/src/controller.rs`。托盘由宿主按清单控件和样式令牌绘制。

## 8. 测试、打包和解压验收

```powershell
pnpm run guyantools-plugin native test --root ../desk-counter
pnpm run guyantools-plugin native build --release --root ../desk-counter
pnpm run guyantools-plugin native package --root ../desk-counter
tar -tf ../desk-counter/desk-counter.zip
Expand-Archive -LiteralPath ../desk-counter/desk-counter.zip -DestinationPath ../desk-counter-check
pnpm run guyantools-plugin native validate --root ../desk-counter-check
```

`native test` 运行 `cargo test --locked`，需要自行编写业务测试。修改依赖后先用 Cargo 更新并审查 `Cargo.lock`。`native package`（别名 `native pack`）会自动执行 Release 构建，可省略单独的 `build --release`。如果窗口占用 `bin/` 下的 EXE，先关闭窗口再打包。

- ZIP 根目录包含清单、清单声明的各平台程序，以及可选的 README、LICENSE 和 THIRD_PARTY_NOTICES.md。源码、`target/`、调试副本、旧程序和会话令牌不会随包分发。模板依赖的资源应编入程序。
- `catalog-entry.json` 汇总包信息和 ZIP 的 SHA-256。设置 `GUYANTOOLS_PLUGIN_SIGNING_KEY` 时另生成 ZIP 的分离签名 `signature.json`。请使用安全的密钥存储，禁止将私钥写入源码或清单。
- 在「插件 → 安装插件 → ZIP」选择压缩包进行本地安装测试，核实权限后再启用。同一插件 ID 共用一条安装记录，测试时可使用独立的宿主数据目录。

## 9. Git 和插件市场发布

远程安装读取 Git 指定版本的文件。请将工程放入独立插件 Git 仓库，把 `origin` 指向插件仓库，并确认源码已正常推送到默认分支。配置 Git 身份和 GitHub CLI 凭据，在插件目录下创建 `.guyantools/publish.json`，根据实际仓库和市场标识替换示例值。

```json
{
  "repository": "https://github.com/example/desk-counter",
  "marketplace": "example-market",
  "catalogRepository": "example/plugin-marketplace",
  "catalogBranch": "main",
  "catalogMode": "pull-request",
  "releaseAsset": true
}
```

先预演，检查将要使用的标签、发布地址和市场分支。

```powershell
pnpm run guyantools-plugin native publish --dry-run --root ../desk-counter
```

| 命令参数    | 效果                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------ |
| `--dry-run` | 构建 ZIP 并打印计划，不创建 Git 标签，不推送。                                                         |
| `--no-push` | 在插件仓库本地创建仅包含发行文件的提交和标签，不推送。建议在临时副本试用，已有同名标签会阻止重复发布。 |
| 无以上参数  | 创建并推送版本标签，按配置创建 GitHub Release，并向市场仓库提交变更。                                  |

确认要公开发布后再运行下列命令。

```powershell
pnpm run guyantools-plugin native publish --root ../desk-counter
```

CLI 使用临时 Git 索引把 ZIP 内的文件写入独立发行提交，版本 `0.1.0` 对应标签 `v0.1.0`。源码分支和工作区暂存内容保持不变。市场目录使用实际发行提交的 `resolvedCommit`、运行类型、原生入口和权限摘要。不要把 ZIP 的 SHA-256 填成 Git 目录摘要。

- **Git 安装**　在“添加插件”中选择 Git，填写插件 HTTPS 仓库地址，选择 tag 并输入 `v0.1.0`。安装后确认权限、启用并打开。
- **市场安装**　维护者签署目录后，在 GuYanTools 中刷新市场，核对版本、系统架构和权限再安装。GitHub Release 的 ZIP 通过包摘要和清单摘要校验。原生窗口默认不授权，确认发布者可信后再勾选。详见[插件市场发布与安装](./MARKETPLACE.md)。
- **更新与回退**　发布新版本时同步更新清单与 Cargo 版本，更新锁文件并重新测试。使用新标签或市场版本安装，确认新增权限。回退依赖宿主已保留的上一个安装版本。

## 10. 排查问题

| 现象或错误                         | 处理方式                                                                                    |
| ---------------------------------- | ------------------------------------------------------------------------------------------- |
| `PLUGIN_NATIVE_SDK_MISSING`        | 检查 `--sdk-root` 是否指向包含 `app-sdk` 和对应 UI kit 的 `native_apps/crates`。            |
| `PLUGIN_NATIVE_ENTRY_MISSING`      | 先执行 `native build`，检查平台键与 `bin/` 中的文件。只有源码时可先使用 `doctor --source`。 |
| `NATIVE_RUNTIME_PERMISSION_DENIED` | 核对 `trusted`、`ui.native-window` 声明和用户批准记录。                                     |
| `NATIVE_DEV_SOURCE_MISMATCH`       | 选择已注册的本地工程根目录。远程安装不可直接附加本地 EXE。                                  |
| `NATIVE_DEV_MANIFEST_CHANGED`      | 确认清单变化后重新注册，再次审批并连接。                                                    |
| `NATIVE_RUNTIME_ENTRY_UNAVAILABLE` | 当前系统缺少对应程序。CLI 在当前平台构建，跨平台发布需分别准备并验证各自的程序。            |
| 应用没有随启动显示窗口             | 检查插件启用状态、启动开关和安全模式。多窗口插件自行决定启动时显示哪个窗口。                |
| ZIP 能安装，Git 不能安装           | 检查选择的是包含 `bin/` 的发行标签，市场固定的提交必须与该标签匹配。                        |
