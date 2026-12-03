# Rust Native UI Runtime Design

> 状态：已确认，进入分阶段计划

## 1. 目标

为 GuYanTools 增加受控的 Rust 原生 UI 运行时，用于 Electron Web 窗口不适合承担的高性能短生命周期界面和低负载长驻窗口。首批目标是截图/选区覆盖层和桌面歌词组件。原生组件允许按场景使用不同 Rust UI 框架，但必须共享设计令牌、窗口生命周期、权限模型和进程通信协议。

本文是目标架构，不表示任何原生 UI runtime、Slint/wgpu/GPUI 窗口或跨平台打包已经实现。当前 Rust 核心中已有的截图捕获能力以其独立实现和验证记录为准。

## 2. 决策

1. Electron 继续作为应用壳、插件管理器、权限与能力中心、配置/数据库所有者和窗口调度中心。
2. 原生 UI 作为新的插件 runtime 类型，由 `PluginHost` 管理；不得由 renderer 任意启动外部可执行文件。
3. 第一批可交付后端为 `winit + wgpu`（截图覆盖层）和 `Slint`（歌词/桌面小组件）。GPUI 是后续候选后端，须通过技术验证与维护成本评估后才能进入产品依赖。Qt 不在本设计范围内。
4. 不同框架不在一个窗口或进程内混合；统一的是进程协议、窗口策略、权限、主题 token、图标和组件状态契约。
5. 共享 UI 设计令牌的唯一源为结构化 JSON；CSS 和 Rust 数据文件为生成物。原生组件重写，不要求复用 Vue/Web Components 实现。
6. 常用 Web Components 必须迁移为 Rust 组件库，而不是只迁移 token。Web Components 的 contract、状态、事件、键盘语义和视觉 fixture 是迁移基准；Slint、GPUI、wgpu 各自提供实现。
7. 第三方 sandboxed 插件不允许携带或执行原生 UI 二进制。原生 UI 首期仅开放给内置或签名可信插件，并需逐项批准能力。
8. 原生运行时默认不直接访问 SQLite、Electron/Node API、任意文件或任意网络。宿主经能力路由提供最小化数据和操作。

## 3. 现状与项目边界

- `desktop/src/main/plugin-host/utility_worker_host.ts` 已使用 `utilityProcess` 和 `MessageChannelMain` 运行隔离的 JS worker。
- `PluginCommandRouter` 提供 namespaced 命令路由；插件权限和签名/安装策略位于 PluginHost 现有边界。
- 插件主题桥 `PluginThemeDescriptor` 当前只包含 `mode` 与 `tokensVersion`，不足以独立渲染完整原生主题。
- `packages/ui-core/src/styles/tokens.css` 和 light/dark CSS 是现有 Web token 的主要来源，需在不破坏当前构建消费方的前提下建立 JSON 源及代码生成。
- `packages/ui-core/src/components/gt-*/` 已包含 Web Component 的 contract、样式和部分测试；这些文件是组件迁移的语义与回归基线，不是 Rust 运行时依赖。
- `multi_platform_core` 是 Rust 2021 crate，但当前 Cargo manifest 不属于 workspace 根目录；原生 UI workspace 应独立放在 `native_apps/`，通过本仓库脚本构建，不把 GUI 依赖塞进核心 N-API/Flutter crate。
- 已存在截图原生捕获代码/方案时，runtime 只复用经过验证的 API；不得将“原生捕获”误称为“原生窗口”。

## 4. 目标架构

```text
Vue/Web Components renderer
        │ typed preload API
        ▼
Electron Main / PluginHost
  NativeRuntimeManager
  CapabilityRouter / PluginCommandRouter
  MediaPlaybackService / WindowPolicyManager
        │ authenticated local IPC
        ├── Slint process: lyrics and lightweight widgets
        ├── winit + wgpu process: screenshot/selection overlay
        └── GPUI process: future candidate, not enabled by default
```

原生进程只能经 `NativeRuntimeSdk` 与宿主交互。宿主为每个 runtime generation 建立私有本地端点、短期 session token 和允许的 capability 集合。窗口由原生进程创建，但位置、置顶、全屏可见、鼠标穿透、显示器边界、关闭/隐藏策略由 manifest 声明并由宿主校验。

## 5. 进程协议

第一版使用带长度前缀的 UTF-8 JSON 消息，设置单帧最大字节数、最大并发请求数、请求超时和事件队列上限。控制通道使用 Windows Named Pipe、Linux/macOS Unix Domain Socket；仅在开发或不可用回退时使用绑定 `127.0.0.1` 的临时 HTTP/WebSocket 端点。禁止监听 `0.0.0.0`。

消息 envelope：

```json
{"version":1,"type":"request","id":"uuid","channel":"runtime.lifecycle.ready","payload":{}}
{"version":1,"type":"response","id":"uuid","ok":true,"payload":{}}
{"version":1,"type":"event","channel":"media.playback.changed","sequence":12,"payload":{}}
```

必须实现握手（protocol version、plugin ID、generation、session token）、request/response、event、ping/pong、structured error、关闭和取消。重复 ID、错误 plugin ID、过期 generation、未授权 channel 和超限 payload 必须拒绝。大图像/帧不通过 JSON 控制通道传输；只有性能测量证明必要后才设计共享内存数据通道。

## 6. 生命周期和故障处理

运行态：`DISCOVERED → STARTING → HANDSHAKING → READY → VISIBLE/HIDDEN → DRAINING → STOPPED`，另有 `CRASHED` 与 `DISABLED`。持久插件启用状态与瞬时 runtime 状态分开保存。

`NativeRuntimeManager` 对每次启动分配单调递增 generation；退出回调只有匹配当前 handle/generation 才能清理实例。停止、禁用、卸载、升级和启动失败走幂等清理：撤销端点/token、取消 pending request、移除命令和 capability、移除事件订阅、关闭窗口并回收进程。启动和关闭均设超时；崩溃重启采用有上限的退避策略，连续失败后停用并记录可诊断错误。

常驻小组件采用单一 Slint host 进程承载多个已授权 widget runtime/window，隐藏窗口不等于停止进程。截图覆盖层可使用预热的 wgpu host；默认不为一次截图启动一份全新 GUI 进程。退出策略受托盘/应用退出状态约束。

## 7. 权限与 manifest

Manifest 声明 `nativeUi.backend`、`protocolVersion`、按目标平台的相对二进制路径、窗口角色/策略和所需权限。解析器需拒绝路径穿越、绝对路径、未知 backend、重复窗口 ID、协议不兼容的平台入口和未经信任策略允许的 native runtime。

建议能力从最小集合开始：

- `ui.native-window`：创建 manifest 已声明的窗口并执行允许的窗口策略。
- `system.media.read`：读取宿主归一化的当前媒体元数据/播放事件。
- `media.lyrics.read`：读取该插件自身已解析的歌词数据；不授予任意网络访问。
- 现有 `storage.self`、`network.fetch`、`commands.execute` 按需复用并继续经宿主校验。

操作系统媒体控制、全局快捷键、文件路径访问和任意窗口枚举不隐含在 `ui.native-window` 中，必须单独声明并批准。

## 8. 设计令牌与视觉一致性

建立 JSON token 源，至少涵盖 light/dark 基础色、语义色、字体族/字号/字重/行高、spacing、radius、control height/padding、motion、elevation、focus、icon 名称/尺寸及组件状态契约。生成器输出：

- 现有 `packages/ui-core` 消费的 CSS token 和主题 CSS；
- Rust crate 可直接编译的 token 常量/数据；
- token schema/version 与生成一致性校验。

不从 JSON 向原生端传递可执行表达式。字体缺失应有明确 fallback；平台字体指标差异通过跨栈截图测试验收。图标源应是现有可授权矢量资产或命名图标数据，按框架输出，禁止各实现自行改色/改尺寸形成分叉。

## 8.1 常用组件迁移层

组件迁移分为三层，不建立一个试图统一所有框架渲染细节的 `UniversalWidget`：

1. **语义 contract**：定义组件 ID、属性、状态、事件、键盘/焦点语义、无障碍名称和 token 依赖。
2. **跨框架 fixture**：以 JSON 描述固定 props、状态、用户操作和期望事件，供 Web、Slint、GPUI、wgpu 共同执行。
3. **框架实现**：`native-ui-kit-slint`、`native-ui-kit-gpui`、`native-ui-kit-wgpu` 分别实现渲染、命中测试、焦点、键盘/IME 和平台无障碍边界。

第一批 P0 组件必须在三个 Rust UI kit 中具备对应实现：

```text
Text / Label
Button
IconButton
Card / Panel
PanelHeader
Input
Checkbox
Switch
Tabs
Menu / MenuItem
Tooltip
Dialog
Select
SettingRow
```

P1 组件在 P0 稳定后迁移：`Textarea`、`Radio`、`SliderField`、`TagChip`、`ColorPicker`、`DatePicker`、`TimePicker`。每个实现必须保持组件 ID、属性名、事件名、禁用/焦点/选中/展开状态和键盘操作语义一致；允许框架内部布局和绘制方式不同。

wgpu/winit 是低层渲染后端，因此 `native-ui-kit-wgpu` 还必须补齐文本布局、命中测试、tab 顺序、鼠标/键盘事件、IME 输入和最小可用无障碍桥接。若某个 P0 组件无法在声明的目标平台提供这些能力，必须阻止该组件进入共享 P0，而不是只提交一个视觉 mock。

## 9. 领域数据流：系统播放和歌词

平台特定系统媒体适配器仅由 Rust core 或宿主受控服务负责，归一化为 `PlaybackState`（媒体 ID、标题、艺术家、专辑、播放状态、position/duration、更新时间）。Electron `MediaPlaybackService` 将初始快照与增量事件经 capability 路由发给歌词插件。插件负责歌词来源、匹配、解析、缓存和时间轴；Slint UI 负责呈现、滚动/高亮、透明度和窗口交互。

窗口重连后先请求完整快照，再按 sequence 应用增量事件；丢号或 sequence 回退时重新同步快照。position 以低频校准事件为主，UI 本地插值，不由宿主每帧推送。

## 10. 分阶段交付与门禁

0. **协议与窗口策略 ADR / Windows 原型门禁**：本轮先锁定并验证 Windows 首发路径、socket 实现、Slint license/打包影响和 wgpu 窗口能力；Linux 暂不声明支持，后续需单独完成目标桌面环境验证再加入发行矩阵。
1. **Native Runtime MVP**：契约、manager、authenticated local IPC、状态机、假进程、测试；不接真实 UI、不对第三方开放。
2. **共享 token 与组件管线**：JSON source、schema、CSS/Rust 生成、组件 contract、跨框架 fixture、P0 Rust UI kits 和跨栈样式/交互基准；现有 Web 输出不得发生未授权视觉回归。
3. **Slint 常驻歌词窗口**：内置 trusted plugin、归一化 playback event、歌词同步、窗口偏好与生命周期；先支持已声明的目标 OS。
4. **wgpu/winit 高性能覆盖层**：原生窗口与截图捕获 API 解耦，测冷/热启动、首帧、区域选择交互、内存；保留 Electron UI fallback。
5. **GPUI 候选验证**：用同协议实现一个非关键样例，对照 GPU/窗口能力、打包体积、启动、内存、可访问性、依赖活跃度和维护成本；无明显独立价值则不纳入产品。
6. **发行与安全收口**：Windows/Linux 包装、签名/哈希、崩溃诊断、权限 UI、升级/回滚、平台矩阵和长期稳定性测试。

各阶段必须通过本阶段验收后才允许开始下一阶段；阶段目标指标在同硬件、同 build profile、同采样协议下实测，不将目标值写成已达成事实。

## 11. 测试与验收原则

- 协议：schema/版本兼容、超时、取消、坏帧、过限帧、伪造 token、跨插件请求、重连与乱序事件。
- 生命周期：启动失败、握手失败、崩溃、重复 stop、禁用、卸载、升级和 generation 竞态。
- 安全：插件不可选任意可执行路径；endpoint 仅本机；无 token/越权请求不能调用宿主能力；所有文件路径相对安装根且规范化。
- 主题与组件：token schema 和生成产物同步；Web snapshot 不回归；P0 组件在 Slint/GPUI/wgpu 上通过 props、状态、事件、键盘、焦点和截图 fixture；light/dark、DPI 100/125/150、字体 fallback 的截图回归。
- 性能：分别记录进程冷启动、预热显示到首帧、空闲 CPU、工作集/private bytes、播放事件延迟、窗口关闭耗时；报告 p50/p95、样本数、OS、硬件和采样脚本。
- 平台：Windows 首发阶段进行实机验收；Linux 只有在选定发行版/桌面会话并完成实机窗口、输入和媒体集成验收后才能加入支持矩阵。只通过 CI 编译不等于窗口行为已验证。

## 12. 非目标

- 替换 Electron 主窗口或把所有 Vue 页面迁移至 Rust。
- 在 Rust UI 中嵌入 Vue/Web Components。
- 允许任意第三方插件运行自带 native executable。
- 为 GPUI、Slint、wgpu 强行共享同一份渲染实现；允许共享 contract、fixture、token 和图标资源，但每个框架必须有自己的组件实现。
- 承诺所有 Linux compositor 对透明窗口、置顶或点击穿透具有完全相同语义。
- 在第一阶段实现原生 UI 插件市场发布和任意系统控制能力。
