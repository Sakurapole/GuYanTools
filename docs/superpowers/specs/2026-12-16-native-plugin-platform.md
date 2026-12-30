# Rust 原生插件平台与应用开发规范

2026-12-16 · [实施计划](../plans/2026-12-16-native-plugin-platform.md) · [前序设计](2026-12-04-rust-native-ui-runtime-design.md)

2026-12-22 决策说明。本文保留当时的 native-hybrid 历史描述。当前契约已删除该运行时，Web 页面与原生核心采用独立的 worker + nativeCore 方案，独立原生窗口继续使用 native-ui。

## 目标和边界

在 Windows 桌面端，用户可以从插件管理页启停 Slint、GPUI、wgpu 应用并重新打开已关闭的工具。开发者用统一模板开发独立窗口，业务留在插件内。新增受信任应用只需提交应用、manifest 与宿主批准的清单记录。平台统一管理进程、主题、命令、授权与资源释放。保留截图专有会话、Electron 降级和 Web 插件路径。

当前注册函数和白名单都写死了截图身份。native-hybrid 在 worker 入口提前返回。普通命令找不到 Rust 进程，SDK 在等待响应时跳过事件。三套 kit 有设计样本，需要可供产品调用的 API。这些差距决定下列四阶段及验收顺序。版本 1 不承担原生 HWND 嵌入 Web 标签页、任意外部可执行文件安装、非 Windows 产品验证或商品化许可批准。进程拥有当前用户权限，宿主授权限制的是平台服务。

## 一、运行时和信任链

- 宿主维护 desktop/resources/native-plugins/catalog.json，格式为 { "version": 1, "plugins": [{ "id": "guyantools.text-editor", "app": "text-editor", "backend": "gpui", "runtime": "native-ui" }] }。每条记录绑定 id、app（Rust 目录名）、backend、runtime。编译进宿主的清单是身份依据。外部导入和市场不能自授 trusted。只注册固定资源根目录中匹配清单的应用，启动时再次校验来源、路径、平台、声明、权限和打包摘要。开发期缺少二进制跳过对应项，打包缺失或不匹配时报错，不能回退使用旧注册表的路径。
- manifest 沿用 schemaVersion 1.1、protocolVersion 1、tokensVersion 1.0.0、ui.native-window。窗口角色为 desktop-widget、tool-window 或 overlay。截图使用专用会话，其余工具启用后按需启动。重复打开聚焦同一进程，隐藏可恢复，正常关闭后可重开。禁用、卸载、启动失败和退出清理命令、Worker、订阅、未决请求和进程。过期 generation 不能影响新实例。
- 通过插件管理页操作和已声明命令进入。native-hybrid 还启动受限 HTML Worker，显式注册的 Worker 命令可达。渲染层只能传插件 ID 及枚举动作。禁止透出端点、启动参数、原始 IPC 和可执行路径。

## 二、SDK 和平台服务

runtime-sdk 兼容截图的 connect_from_stdin、request、emit。单读循环按 ID 分发双向请求、响应和事件，处理超时、断线、取消和背压。保留 1 MiB 控制帧限制。app-sdk 提供框架无关的原生应用接口，可脱离宿主显式 --preview。UI 线程轮询已解码事件，后台线程与宿主通信。

### 固定集成接口

- crate 名 guyantools-app-sdk。GuyanApp::connect() -> Result<Self, ...> 同步建立后台通信，GuyanApp::preview() -> Self。app.try_recv(&self) -> Option<AppEvent>。AppEvent::Theme(String)、Playback(PlaybackState)、PlaybackUnavailable、Window(WindowAction)、Command { id: String, payload: serde_json::Value }、Disconnected。WindowAction 为 Show、Hide、Focus、Close。应用执行实际窗口操作。app.request(&self, channel: &str, payload: Value) -> Result<Value, ...> 用于后台任务。app 可 Clone。UI 不阻塞等待 IPC。
- 宿主调用 runtime.window.action {action: show|hide|focus|close} 和 runtime.command.invoke {commandId,payload}，SDK 在入队时返回 {accepted:true}。应用打开命令在 manifest 中使用完整的 `<pluginId>.open`，进入 Rust 时为 `open`。宿主事件 theme.changed {mode,tokensVersion,tokenSnapshotId}、media.playback.changed {title,artist,positionMs,playing}。PlaybackState Rust 字段 title/artist 为 String，position_ms 为 u64，playing 为 bool。启动时主动查询主题和上下文，仅在上下文 permissions 包含 media.preview 时查询播放状态，失去会话时清空高亮。
- 宿主请求沿用 runtime.host.get-context / get-theme，新增 storage.get/set/delete、files.open/save、clipboard.read/write、network.fetch、notifications.show、commands.execute、shortcuts.register/unregister、jobs.create/get/cancel、media.get-state。每项都须验证当前身份、generation、声明与已批准权限、payload，复用宿主服务，权限和业务 capabilities 分开。文件通过用户选择的宿主对话框授予，files.open {kind:text|image|lyrics} -> null 或 {name,path}，files.save {name,text} -> null 或 {name,path}，无任意路径写入。原生进程从获选文件读取媒体，控制帧不传大图。存储 {key,value?}，剪贴板 {text?}，命令 {commandId,payload?}。播放使用 media.preview，宿主归一化系统媒体，歌词匹配和解析由插件负责。不可用或取消有明确返回，禁止伪造播放状态。

## 三、模板和交付

native_apps/templates/native-{slint,gpui,wgpu} 生成独立 Rust 2021 工程和 manifest。每个模板都用对应 kit 的公共组件或主题 API、SDK、窗口操作和主题事件。pnpm native-app:create <app> --backend <backend> 只生成源码，不自动升级信任。支持 dev 预览、build、test、package、build-all，拒绝路径穿越、覆盖和未知框架。构建产物同步到 desktop/resources/native-plugins/<id>/bin/<app>.exe，随 Forge 和 Builder 分发。打包包含 SHA-256 摘要，生成物不进 Git。截图现有脚本兼容。

## 四、产品验证

| app / id 后缀 | 后端 | 最小可操作流程 |
| --- | --- | --- |
| desktop-lyrics | Slint | 透明置顶窗口，可拖动、载入 LRC、根据真实播放进度定位并高亮、响应暂停与切歌、空态可见 |
| text-editor | GPUI | 多面板、可编辑文本、选择文件、保存、处理取消和错误、键盘交互 |
| image-viewer | wgpu | 选择并解码真实图片、GPU 纹理绘制、平移缩放、适应窗口、错误态与资源释放 |

每个应用的包名为 guyantools-<app>，插件 ID 为 guyantools.<app>，使用独立 Cargo.lock。三个窗口都需要预览、宿主启动、主题切换和生命周期。透明覆盖层仍走 Slint。以协议测试、宿主路由测试、真实 Rust 构建与窗口烟测分别证明对应边界，未测项目单独记录。

## 新应用接入示例

在仓库根目录执行以下命令。可将 slint 换成 gpui 或 wgpu。

```powershell
pnpm native-app:create desk-clock --backend slint
pnpm native-app:dev desk-clock
pnpm native-app:test desk-clock
pnpm native-app:build desk-clock
pnpm native-app:package desk-clock
```

生成的应用在 `native_apps/apps/desk-clock/`，声明在 `desktop/resources/native-plugins/guyantools.desk-clock/`。预览使用 `--preview` 和本地事件循环，无法访问需要运行中宿主的服务。单应用 package 构建 Release 可执行文件和摘要。不要提交 bin、target 或个人预览文件。

1. 让业务代码仅依赖所选框架的组件库和 app-sdk。使用 `GuyanApp::connect()` 连接，工作线程处理文件等耗时操作，UI 线程轮询 `try_recv()`。窗口收到 Close 时处理未保存内容，Disconnected 时退出。主进程强制停用会直接结束进程。
2. 模板的 `sandboxed` 是未批准标记，普通安装流程拒绝其原生运行时。完成来源、源码、依赖和最小权限审核后，在代码审查中同时将信任级别改为 `trusted` 并把以下记录加入 [宿主清单](../../../desktop/resources/native-plugins/catalog.json) 的 plugins 数组。

```json
{ "id": "guyantools.desk-clock", "app": "desk-clock", "backend": "slint", "runtime": "native-ui" }
```

3. 重新构建宿主并启动桌面端。进入插件管理页，启用后点击「打开应用」。窗口关闭后可再次打开。`native-hybrid` 还需声明独立的 `entry.worker` HTML 页面，Worker 注册的命令优先进入 Worker。
4. 批量发布使用 `pnpm native-app:build-all --release`，目录为 `native_apps/target/package/native-plugins`。Forge 和 Builder 都引用这一目录。Windows GPUI 编译优先读取 `GPUI_FXC_PATH`，再检查 PATH 和已安装 Windows SDK。`bin/integrity.json` 对 manifest 与 exe 分别记录 SHA-256，检测文件错配。随包摘要的可信度依赖宿主安装目录和分发包的完整性，正式发行时仍需签名与许可审查。
