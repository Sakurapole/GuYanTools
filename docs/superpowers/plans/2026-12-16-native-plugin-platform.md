# Rust 原生插件平台实施计划

2026-12-16 · [规范及固定接口](../specs/2026-12-16-native-plugin-platform.md)

先冻结通道、包名、目录和信任边界。按下表并行实现，在对应依赖可编译后联调。代码交付和运行验收分别更新，尚未取得的证据保留待验状态。

| 阶段 | 文件范围与实现 | 验收 |
| --- | --- | --- |
| 1A | desktop/src/main/plugin-host、native-runtime 与 catalog。通用注册、校验、惰性启动、单实例、命令分派、混合 Worker、清理，保留截图 | Vitest 验证错误来源、错配清单、摘要、重复启动、超时、禁用和正常重开，截图回归 |
| 1B | desktop/src/contracts、preload、plugin-host/ipc、插件页。有限窗口操作和运行状态 | 类型检查、入口单测，验证无任意通道或原生路径输入 |
| 2A | native_apps/crates/runtime-sdk、app-sdk。双向通信和类型化业务 API | cargo test，覆盖事件插队、命令、乱序响应、超时、断开与预览，兼容截图 |
| 2B | plugin-host/native_services 等。按权限复用现有平台服务，播放信息归一化 | Vitest 覆盖成功、拒绝、非法参数、跨插件访问和释放，验证播放变更 |
| 3 | native_apps/templates、scripts、构建配置。三模板与创建、开发、测试、构建、打包命令，资源校验 | node --test，验证不覆盖、路径、生成结果和摘要。实际编译三模板和三个应用，检查分发配置 |
| 4A | apps/desktop-lyrics 与 Slint kit 和对应资源 | LRC 时间轴单测、实窗、主题与进度、切歌和取消 |
| 4B | apps/text-editor 与 GPUI kit 和对应资源 | Unicode 编辑单测、实窗、打开编辑保存和取消 |
| 4C | apps/image-viewer 与 wgpu kit 和对应资源 | 变换和解码单测、实窗、打开图片、平移缩放和重置 |

## 集成顺序

1. 1A / 1B 与 2A / 2B 依据协议并行。3 与 4A/B/C 依赖 2A 的公开类型，按规范先写，合并时用真实 SDK 重新构建。
2. 模板不写信任清单。显式批准三款应用，审核各自最小权限。重用已有组件和 token，运行 pnpm native-components:test 与组件测试。
3. 执行桌面相关 Vitest、pnpm --dir desktop run typecheck、各独立 crate 的 cargo test --locked、工具链测试和 git diff --check。记录环境错误与相关回归。
4. 实际宿主协议拉起 Rust 进程并检查窗口动作、主题、命令、断线及退出。记录 Windows 测试结果、尚未验证的环境和发布限制。以现场结果更新本计划，避免将静态声明计作运行验证。

## 执行记录

2026-12-16 在 Windows 工作区完成四阶段实现。桌面端相关回归共 62 个测试文件、316 项测试全部通过。桌面完整构建、TypeScript 检查、修改范围内的 ESLint、15 项组件设计契约和 git diff --check 均通过。

| 阶段 | 已实现 | 已复核证据 |
| --- | --- | --- |
| 1 | 受信任清单、按需启动、窗口控制、混合命令、停用清理 | native_catalog、native_hybrid、native_windows、manager、native_window_actions 测试。完整 Electron 45.7.0 在隔离 appData 启动，插件页识别四项。启用三个工具并点击页面按钮，Windows 窗口枚举确认显示，停用后窗口消失，退出码 0 |
| 2 | 两层 Rust SDK、18 个宿主通道、媒体适配和会话清理 | runtime-sdk 7 项，app-sdk 3 项单测和 1 项真实命名管道测试，截图 5 项。服务与播放 48 项。Windows 真实会话读取到暂停状态，切歌与进度由受控事件验证 |
| 3 | 三个模板、六个开发命令、两个发行配置 | 启用 NATIVE_APP_COMPILE 后 8 项工具链测试全部通过，包含实际生成、构建及测试三个模板。四个内置 exe 完成 Release 构建并复算 manifest 和二进制摘要 |
| 4 | Slint 桌面歌词、GPUI 文本编辑器、wgpu 图片查看器 | 应用测试依次 7、12、7 项，kit 依次 6、6、14 项。窗口烟测覆盖歌词加载、拖动和进度，编辑器中文输入、取消和未保存保护，图片纹理、缩放、平移和适应窗口 |

### 本地复测

在仓库根目录运行。使用 Windows Rust MSVC 工具链、Windows SDK、Node 和 pnpm。原生窗口测试需要交互式 Windows 桌面，执行时会显示三个原生窗口。

```powershell
pnpm install --frozen-lockfile
pnpm --dir multi_platform_core run build:debug
pnpm --dir packages/plugin-sdk run build
pnpm run build:ui-vue
pnpm run build:image-enhancement
pnpm run build:knowledge-plugins
pnpm --dir desktop run build:app
pnpm --dir desktop run typecheck
pnpm native-components:test
cargo build --manifest-path native_apps/apps/fake-native-runtime/Cargo.toml --locked
cargo test --manifest-path native_apps/crates/runtime-sdk/Cargo.toml --locked
cargo test --manifest-path native_apps/crates/app-sdk/Cargo.toml --locked
$env:NATIVE_APP_COMPILE = '1'
pnpm test:native-app
pnpm native-app:build-all --release
$env:GUYANTOOLS_TEST_NATIVE_WINDOWS = '1'
pnpm --dir desktop exec vitest run --config vite.main.config.ts src/main/plugin-host src/main/native-runtime src/main/screenshot src/contracts/native_screenshot.test.ts src/windows/main/pages/Plugins
git diff --check
```

应用和 kit 的独立测试分别在其目录运行 `cargo test --locked`。完整 Electron 检查另用隔离配置启动主窗口，在插件页验证三个工具的实际按钮。保留的 `native_windows.test.ts` 使用真实 PluginHost、Rust 可执行文件及 Windows 窗口枚举，将数据库和 Electron 外壳替换为测试对象。

### 验证范围

Windows 开发宿主、原生 Release 资源目录和两条打包配置已验证。没有制作或安装签名 MSI/NSIS 包，未做非 Windows 实机测试，未操作用户的播放器进行真实切歌。尚未进行商业分发许可审批。
