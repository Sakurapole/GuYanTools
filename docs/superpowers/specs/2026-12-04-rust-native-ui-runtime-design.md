# Rust Native UI Runtime Design

> 状态：已确认，按 Windows-first 顺序进入实现计划

## 1. 目标

为 GuYanTools 增加受控的 Rust 原生 UI 运行时，用于 Electron Web 窗口不适合承担的两类界面：

- 高性能、短生命周期的截图和选区窗口；
- 低负载、长时间运行的桌面小组件，例如监听系统媒体并滚动显示歌词。

本设计优先解决两个基础问题：

1. 将当前 Web Components 的常用组件真正重写为可运行的 Rust UI kits，而不是停留在 JSON contract、token 或 fixture 层；
2. 在 Rust UI kits 通过门禁后，把完整截图工作流迁移到一个宿主拥有的 Rust 内置插件中。

Electron 仍然是应用壳、插件管理器、权限与能力中心、配置/数据库所有者和窗口调度中心。Rust UI 进程不是 Electron 的替代品，也不获得未经声明的 Node、Electron、SQLite、文件系统或网络权限。

本文描述目标架构和验收边界，不把规划中的实现写成已实现能力。当前已经存在的 runtime foundation、token 生成和组件 JSON contract，以对应验证文档的实测记录为准。

## 2. 决策

1. Electron 继续作为宿主。renderer 不得直接启动 Rust 可执行文件，也不得拿到 endpoint、session token 或子进程句柄。
2. Rust UI 是一种由 `PluginHost` 管理的 runtime 类型，进程生命周期、窗口策略、能力调用和崩溃恢复全部由宿主控制。
3. Qt 不在本方案范围内。第一阶段同时实现 `native-ui-kit-slint`、`native-ui-kit-wgpu` 和 `native-ui-kit-gpui`，但 GPUI 是否进入产品由后续证据门禁决定。
4. 所有 Rust kits 共享 JSON 设计令牌、组件 ID、visual state、variant 词汇、token refs 和设计样本；渲染、布局、命中测试、事件 dispatch、焦点、IME 和 accessibility 由各框架独立完成。
5. Stage 1 的交付物必须是可运行、可交互、可测试的 Rust 组件实现。仅生成 Rust 常量、解码 fixture 或提交视觉 mock 不算组件迁移完成。
6. Stage 2 的第一个真实 native 产品是完整截图内置插件，而不是只迁移一个 overlay 或 capture API。
7. 截图插件使用固定身份 `guyantools.screenshot-native`，只由宿主从打包资源中注册，不能通过 marketplace 或普通本地插件安装流程获得。
8. “最高权限内置插件”表示最高的宿主批准 capability tier：它可以请求截图工作流所需的完整能力集合，但每次调用仍经过 typed IPC、能力白名单和宿主策略校验；不表示任意进程逃逸或直接访问 Electron 内部。
9. Windows 是首发和当前唯一实机窗口验证平台。Linux 不因 WSL 编译或测试通过而被声明支持。

## 3. 当前实现基础与未完成边界

当前已存在并已在独立验证文档中记录的基础包括：

- versioned JSON runtime protocol、握手、request/response、event、ping/pong、cancel；
- Windows Named Pipe 和非 Windows Unix socket transport；
- `NativeRuntimeManager`、generation-safe cleanup、启动超时、进程退出清理和主题事件广播；
- native manifest 的基础类型、内置插件注册和路径/符号链接边界校验；
- JSON token source、CSS/Rust token 生成和 token version；
- P0 组件矩阵、design fixture schema、Rust contract mirror 和 JSON design samples；
- Rust native capture 的既有实现，但它不等于 native screenshot window 或完整截图产品。

以下能力仍属于本计划后续实现，不得从上述基础推导为已完成：

- Slint、wgpu、GPUI 的真实 P0 组件 kit；
- 三个 Rust kit 对同一设计样本的独立消费和各自视觉基线；
- native screenshot app 的选择、标注、OCR、输出和错误恢复全流程；
- screenshot plugin 的最终签名、打包、升级/回滚和发布门禁；
- Linux 原生窗口、输入、透明度和媒体集成。

## 4. 目标架构

```text
Vue/Web Components renderer
        | typed preload API
        v
Electron Main / PluginHost
  NativeRuntimeManager
  CapabilityRouter / PluginCommandRouter
  ScreenshotHostService / MediaPlaybackService
        | authenticated local IPC
        +-- Slint native-ui-kit: screenshot product and lightweight widgets
        +-- wgpu native-ui-kit: low-level candidate and future surfaces
        +-- GPUI native-ui-kit: candidate, product use only after evaluation
```

Stage 2 的截图流程如下：

```text
shortcut / renderer command
        -> Electron Main / PluginHost
        -> built-in screenshot runtime bootstrap
        -> native display discovery and selection overlay
        -> host-mediated capture and annotation session
        -> OCR / clipboard / file / pin / knowledge / AI capabilities
        -> typed final result and lifecycle event back to Electron
```

Rust 进程只通过 `NativeRuntimeSdk` 与宿主通信。宿主为每个 runtime generation 建立私有 endpoint、短期 session token 和 capability set。窗口位置、置顶、全屏可见、鼠标穿透、显示器边界和关闭策略由 manifest 声明并由宿主校验。

## 5. 协议和能力边界

控制通道使用带长度前缀的 UTF-8 JSON 消息，设置单帧最大字节数、最大并发请求数、请求超时和事件队列上限。Windows 使用 Named Pipe，Linux/macOS 使用 Unix Domain Socket；开发回退端点只能绑定 `127.0.0.1`，禁止监听 `0.0.0.0`。

```json
{"version":1,"type":"request","id":"uuid","channel":"runtime.lifecycle.ready","payload":{}}
{"version":1,"type":"response","id":"uuid","ok":true,"payload":{}}
{"version":1,"type":"event","channel":"screenshot.session.changed","sequence":12,"payload":{}}
```

必须支持握手、request/response、event、ping/pong、structured error、关闭和取消。重复 ID、错误 plugin ID、过期 generation、未授权 channel 和超限 payload 必须拒绝。

截图插件的宿主能力按职责拆分：

| 能力             | 宿主职责                                                    | Rust UI 进程职责                                                    |
| ---------------- | ----------------------------------------------------------- | ------------------------------------------------------------------- |
| 显示器和窗口信息 | 返回已校验的显示器布局、DPI 和窗口候选                      | 渲染选择界面、返回选择结果                                          |
| 屏幕/窗口捕获    | 调用既有 native capture 或受控 capture service，校验 bounds | 请求捕获、显示当前帧                                                |
| 标注             | 保存会话状态、必要时生成最终图像资产                        | 绘制和编辑 rect/ellipse/arrow/line/text/pen/mosaic/highlight/number |
| OCR/识别         | 模型权限、任务路由、结果回传                                | 展示识别状态和结果                                                  |
| 剪贴板           | 由宿主写入系统剪贴板                                        | 请求写入并展示结果                                                  |
| 文件保存         | 文件选择器、路径校验、原子写入                              | 请求保存并展示错误/重试                                             |
| 置顶窗口         | 宿主校验窗口策略并管理 pin 生命周期                         | 展示 pin 状态                                                       |
| 知识库           | 创建 asset、调用现有 knowledge service                      | 提交图片/文本元数据                                                 |
| AI               | 选择模型、权限、任务生命周期                                | 提交选区/标注结果、展示响应状态                                     |

大图像和帧不得长期通过 renderer IPC 传递 giant base64。第一版可以使用受限 native asset/file grant；后续再增加二进制流或共享内存通道，并保持 capability 校验。

## 6. 设计令牌和 Rust UI kits

`packages/ui-core/tokens/tokens.json` 是唯一 token source。CSS、Rust 常量和主题描述都是生成物。每个 kit 必须通过统一 adapter 读取 `ThemeMode`、token version、颜色、字体、间距、控件高度、圆角、边框和阴影等值；禁止在某个框架中复制一套长期独立的颜色或尺寸常量。

P0 组件为：

```text
text, button, icon-button, card, panel-header, input, checkbox, switch,
tabs, menu, menu-item, tooltip, dialog, select, setting-row
```

每个 Rust 实现必须覆盖：

- 共享组件名称、variant、visual state 和设计 token refs；
- light/dark、spacing、typography、radius、border、shadow 等设计语言；
- 每个框架自己的 props 映射、事件 dispatch、鼠标/键盘、焦点、IME 和 accessibility 实现；
- 每个框架自己的视觉样本和渲染截图，不要求不同框架像素相等；
- 用户意图行为由各框架本地测试验证，不由共享设计 fixture 强制事件或 accessibility 文本相等。

`native-ui-kit-slint` 是当前 Windows 透明窗口的首选生产 kit。`native-ui-kit-wgpu` 必须自行补齐文本布局、命中测试、焦点、输入/IME 和无障碍桥接，不能只提交绘制 demo。`native-ui-kit-gpui` 作为真实候选 kit 实现，是否用于产品由 Stage 5 的证据决定。

## 7. Windows 截图原生产品

由于 Stage 0 实测中 Slint 的 frameless transparent window 通过了 Windows 像素检查，而标准 winit/wgpu HWND surface 的透明 overlay 仍显示为不透明白色，截图生产路径暂定优先使用 Slint kit。

wgpu 只有在 DirectComposition/composition-surface 路径通过透明、输入和多显示器验证后，才能替代或新增截图生产后端。当前不能把 wgpu 透明 overlay 写成已支持能力。

截图内置插件必须迁移完整流程：

1. Electron shortcut/命令触发、预热、启动和取消；
2. native display discovery；
3. fullscreen、window、region 三种 capture mode；
4. 选区 overlay、跨屏坐标、DPI 和边界处理；
5. 标注编辑：rect、ellipse、arrow、line、text、pen、mosaic、highlight、number；
6. undo、redo、reset、cancel、confirm；
7. OCR、local heuristic、AI vision、paddleocr-onnx 的 typed routing；
8. clipboard、save to file、pin to screen、save to knowledge、send to AI；
9. 错误、重试、超时、native crash 和 Electron fallback；
10. 最终结果、资产引用、窗口状态和错误通过 typed protocol 返回 Electron。

Electron 现有截图 UI 在 parity gate 通过前保持为 fallback。迁移不能只返回一个矩形，也不能把 annotation、OCR、输出操作继续隐式留在 Electron 后却宣称截图已原生化。

## 8. 内置最高信任模型

`guyantools.screenshot-native` 具有以下约束：

- 仅从固定打包资源目录注册；
- 不可由 marketplace 或普通 local plugin flow 安装；
- 启动和更新时校验平台、架构、文件类型、相对路径、哈希/签名；
- manifest 声明窗口策略和 capability set；
- host 为每个 generation 发放短期 token，并在 stop/crash/disable/uninstall 时撤销；
- capability router 对每个 channel 做 plugin ID、generation、权限和 payload 校验；
- 不向 native 进程暴露任意 Electron channel、数据库连接或 unrestricted file/network access。

最高信任的含义是 host-approved built-in privilege tier。即使 native 进程由产品随包提供，也必须通过同一套可审计的 typed capability protocol。

## 9. 长驻歌词组件

歌词组件安排在截图 native product 之后，用于验证 kit 的长期复用。宿主负责系统媒体适配、归一化 `PlaybackState` 和事件序列；插件负责歌词来源、匹配、解析、缓存和时间轴；Slint UI 负责呈现、滚动、高亮、透明度和窗口交互。

重连先获取完整快照，再按 sequence 应用增量事件。丢号或回退时重新同步。position 以低频校准事件为主，UI 本地插值，不由宿主每帧推送。

## 10. 分阶段交付与门禁

0. **Windows 平台门禁**：保留现有 transport、窗口行为、透明度和打包限制证据；不在 WSL 上做 GUI 验证。
1. **Rust UI kits**：在 Slint、wgpu、GPUI 中实现全部 P0 组件，运行 shared design samples，并分别完成每个 kit 的本地行为测试和视觉基线。此阶段不要求 Web/三套 kit 的事件、焦点、accessibility 文本或像素结果相等；此阶段完成前不开始截图产品迁移。
2. **完整截图内置插件**：以 Slint 为 Windows 首选后端迁移完整 screenshot workflow，Electron 保留 fallback。
3. **runtime hardening and packaging**：收口 built-in registration、签名/哈希、打包、崩溃恢复、升级/回滚和资源清理。
4. **Slint lyrics widget**：复用已验证 kit 和 runtime，接入播放事件并验证长期运行。
5. **GPUI product decision**：基于完整 kit 和实机证据决定是否进入产品 manifest；不满足独立价值则保留评估代码但不进入产品。
6. **Linux and wider platform expansion**：选择明确发行版/桌面会话后做实机窗口、输入、透明度和媒体验证，不能以 WSL 结果替代。

每一阶段必须先通过本阶段门禁，下一阶段才能开始。目标指标必须和实际测量值分开记录，报告 OS、硬件、build profile、样本数、p50/p95 和测量脚本。

## 11. 测试与验收原则

- 协议：schema/version、握手、超时、取消、坏帧、超限帧、伪造 token、越权 channel、重连和乱序事件。
- Rust kits：共享设计样本覆盖每个 P0 component 的 light/dark 与全部 visual states；props、事件、焦点、键盘/IME、可访问性和本地截图分别由各 kit 的独立测试验证。
- 截图：三种 capture mode、多显示器负坐标、混合 DPI、边界裁剪、九种标注工具、undo/redo、OCR、五类输出和错误恢复。
- 生命周期：预热、冷启动、热启动、重复打开、取消、native crash、Electron fallback、disable、uninstall 和 app quit。
- 视觉：共享 token、light/dark、DPI 100/125/150、字体 fallback、标注层叠加和文本不重叠。
- 性能：shortcut-to-visible、shortcut-to-first-frame、selection-to-result、idle CPU、working set/private bytes、IPC latency 和清理耗时，均报告 p50/p95。
- 平台：Windows 首发实机验证；Linux 只有目标发行版/桌面完成实机验证后才加入支持矩阵。

## 12. 非目标

- 替换 Electron 主窗口或把所有 Vue 页面迁移至 Rust；
- 在 Rust UI 中嵌入 Vue/Web Components；
- 允许任意第三方插件运行自带 native executable；
- 为三个框架强行共享同一份渲染实现；
- 把 wgpu 标准 HWND 透明失败隐藏为“已支持”；
- 以 WSL 构建结果声明 Linux 桌面支持；
- 在没有完整流程 parity 的情况下删除 Electron screenshot fallback。
