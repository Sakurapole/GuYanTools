# GuYanTools 工具链耗时评估

2026 年 12 月 20 日至 21 日 · Windows x64 · `codex/0.1.x-dev` · `32f76e1` 加测量开始时的本地改动

**先修增量启动和构建编排，再试点桌面端 Vite 8。** 无改动启动的大部分时间花在 Electron 启动之前。Vite 7 下，Vue 模板热更新中位数只有 26 毫秒。生产构建更适合试用新打包器。以下优化均在隔离副本中验证，仓库运行脚本和依赖保持原状。

| 场景 | 当前实测 | 对照实验 | 能得出的结论 |
| --- | ---: | ---: | --- |
| 默认开发启动，已有产物 | 56.91–57.91 秒 | 现有增量入口 17.84–17.97 秒，修正 UI 指纹后 8.13–8.57 秒 | 优先处理重复编译。两种入口的准备范围不同 |
| `build:app`，已有前端产物 | 中位数 45.76 秒 | 去重并行 24.64–25.19 秒，再单独升级渲染端 10.65–10.78 秒 | 只改编排约省 46%，组合约省 77% |
| `build:app`，前端输出目录为空 | 48.01 秒 | Vite 7 并行 24.92 秒，桌面六目标 Vite 8 并行 10.31、10.33 秒 | 上述收益在没有上轮输出时仍然成立 |
| 原生核心 Release | 首次 182.53 秒 | 无改动重跑 139.45 秒 | 发布耗时还受 Rust 编译影响，需独立治理 |
| 本地 ESLint 和类型检查 | 16.95 秒和 5.93 秒 | 缓存命中约 1.66 秒和 2.27 秒 | 缓存前后诊断一致，当前均有错误 |

## 计时口径

- 机器为 Ryzen 9 9950X，32 个逻辑处理器，系统报告内存 47.1 GiB。Node 24.17.0、pnpm 10.33.0、Electron 45.7.0、Forge Vite 插件 8.1.1、Stencil 4.43.5、Cargo 1.100.0。CI 配置使用 Node 22，以下结果来自本机。
- 在同一磁盘复制 Git 跟踪文件以及未忽略的新文件，独立复制已安装依赖并重建工作区链接。没有复用原项目的 `target`、`.vite`、插件构建产物或用户配置。保留本机未入库的 Cargo 配置，使用现有 sccache 0.21.0、pnpm 和 Cargo 缓存。首次编译不代表完全空缓存。测量期间原工作区还有其他活动。
- 以 Node 单调时钟记录命令开始、逐行日志及退出。不同方案依次执行，只有并行方案内部并发。开发态改用端口 24173、独立用户目录、隐藏窗口，在主进程收到主窗口的 `splash:main-renderer-ready` 时停表。该信号位于 Vue 挂载和 `nextTick` 之后，未计自动退出、可见帧或后续后台任务。构建与检查计至命令退出。
- [逐次样本、退出码和产物摘要](./results.json) 保留原始秒数。启动列为从启动命令开始的累计时刻，HMR 单位为毫秒。两次采样的百分比取两次中点，三次基线取中位数。单次样本仅用于定位。不同阶段的局部收益有重叠，不能相加。

## 开发启动与热更新

入口见 [根脚本](../../../../package.json)、[桌面脚本](../../../../desktop/package.json) 和 [增量启动器](../../../../scripts/start-desktop-incremental.cjs)。

| `pnpm run desktop:start` | 命令启动及插件工具 | UI 构建 | 原生核心及终端代理 | Forge 至主窗口就绪 | 总计 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 首次，核心 target 为空 | 5.22 | 9.75 | 116.32 | 10.43 | 141.72 |
| 已有产物 A | 5.36 | 10.32 | 33.89 | 8.34 | 57.91 |
| 已有产物 B | 4.75 | 8.99 | 31.51 | 11.66 | 56.91 |

`desktop:start` 每次依次执行插件 SDK、plugin-vite、CLI、UI 三个包和原生核心。两轮重复启动到 Forge 开始分别花 49.57、45.25 秒。默认入口没有构建四个原生应用。首次日志提示截图预热不可用。两种入口默认均未构建图像和知识插件，隔离环境没有额外的 ADB 二进制。运行时间随实际启用的插件和数据量变化。

**现有增量入口适合已有完整产物的环境。** `pnpm run start:desktop:incremental` 默认检查 UI、原生核心及四个原生应用，通过 `pnpm --dir desktop exec electron-forge start` 启动。它跳过桌面 `prestart`，默认也没有单独检查 SDK、plugin-vite、CLI。直接把它设为默认会留下首次启动或工具更新时的缺口。

| 增量准备与启动 | 结果 |
| --- | --- |
| `--no-start` 首次建状态，核心已有缓存，四个原生应用没有 target | 213.34 秒，其中原生应用约 180.02 秒 |
| `--no-start` 无源码变化 | 9.75、9.42 秒，仍构建 UI |
| 仅把 UI 任务改为按路径、长度和内容计算指纹 | 建立状态 9.47 秒，命中 0.50、0.53 秒 |
| 含 Forge 和主窗口，当前增量入口 | 17.97、17.84 秒 |
| 含 Forge 和主窗口，UI 内容指纹命中 | 8.13、8.57 秒 |
| 上述方案再把 Vite 缓存移到 `.vite` 之外 | 首次 8.40 秒，重复 8.04、8.09 秒，差距较小 |

增量脚本在构建前记录输入的路径、大小和修改时间。对比 368 个 UI 输入，两轮之间只有 `ui-vue/src/generated/stencil-proxies.ts`、`plugin-ui/src/generated/react/components.ts`、`plugin-ui/src/generated/vue.ts` 三个文件的时间戳变化，内容全部相同。Stencil 的代理输出再次成为输入，这几轮都触发了重建。Forge 8.1.1 启动前还会清理 `desktop/.vite`，而 [渲染配置](../../../../desktop/vite.renderer.config.mts) 的缓存也在其中。两个问题的实测收益差异很大。

建议把生成文件从手写输入中分离，或者采用上述内容指纹。补齐任务间依赖、工具版本、平台、架构和 Debug/Release 标识，校验实际需要的输出。尤其要覆盖 `ui-core/dist/custom-elements/*.js` 和插件工具入口，防止只留下 loader 或声明文件时误命中。保留完整重建路径，验证无改动、修改一个源码、丢失一个输出、切换编译模式四种情形。

**HMR。** 在运行中的 Vite 7 开发实例里，给 `App.vue` 根节点模板连续写入六个不同属性值，用主窗口内的 `MutationObserver` 验证新值。写入至观察到 DOM 改变为 23.72–32.35 毫秒，中位数 26.02 毫秒。未测大型 SCSS 改动或主进程重启。

## 应用构建与替换实验

`pnpm --dir desktop run build:app` 生成桌面脚本、渲染资源和插件示例。它不含原生 Release、四个原生应用的发布编译或 NSIS 打包。

| 基线第一轮，按脚本边界拆分 | 秒 |
| --- | ---: |
| 启动、示例插件和它触发的 UI、SDK、plugin-vite、CLI | 14.76 |
| main、两个 worker 和普通 preload | 3.13 |
| `prebuild:preload-plugin` 第二次构建 SDK | 1.53 |
| 插件 preload | 0.57 |
| `prebuild:renderer` 第二次构建 UI | 8.66 |
| renderer 及退出 | 16.78 |

重复来自 [示例构建脚本](../../../../scripts/build-plugin-development-demo.cjs) 先构建公共包，随后 `pnpm run` 又触发两个前置脚本。第一轮重复段合计 10.18 秒。渲染端自身转换 3,878 个模块，Vite 自报构建 15.76 秒。

| 方案 | 已有前端产物的逐次耗时（秒） | 清空前端输出后的耗时（秒） |
| --- | --- | --- |
| 现有串行命令 | 45.426 / 46.194 / 45.760 | 48.010 |
| 只去掉聚合流程中的第二次 SDK 和 UI 构建 | 35.671 / 36.134 | 未测 |
| 每项构建一次，按依赖并行，保留 Vite 7 | 25.191 / 24.635 | 24.923 |
| 并行，只有桌面 renderer 使用 Vite 8 | 10.784 / 10.646 | 未测 |
| 并行，桌面六个目标使用 Vite 8，公共包仍用 Vite 7 | 未测 | 10.307 / 10.331 |

**复现实验的任务顺序**

1. 同时启动两条链。第一条先构建 UI Core，再并行构建 plugin-ui 和 ui-vue。第二条按 SDK、plugin-vite、plugin-cli 顺序执行。
2. 等两条链全部完成，示例插件只做 CLI 构建和资源同步。与此同时分别调用 [桌面 Vite 脚本](../../../../desktop/scripts/build-electron-vite.mjs) 的 main、sync-worker、plugin-worker、preload、preload-plugin、renderer 六个目标。保留各包声明生成和现有校验。正式实现应保留独立子命令的依赖准备能力，聚合命令共享一次准备结果。
3. 冷输出实验先移走副本的 `desktop/.vite`、示例插件源和资源输出、上述六个工作区包的 dist。保留依赖与编译器缓存。正式构建应隔离开发和生产输出，或在并行前统一准备独立目录。五个非渲染目标共用 `.vite/build`，不应各自清空该目录。

### Vite 8 的可行性

- 当前 Vite 7.3.1 和 React 插件 5.1.1。试验在副本中独立解析 Vite 8.4.4 与 `@vitejs/plugin-react` 6.3.1，保留 Vue 插件 6.0.5。只跑 `node scripts/build-electron-vite.mjs renderer`，两轮从 16.50、17.24 秒降到 2.20、2.13 秒。生产渲染目录由 310 个文件、13,665,587 字节变为 337 个文件、13,545,032 字节。
- 直接替换两次都失败。Lightning CSS 拒绝 [FtpPage.scss](../../../../desktop/src/windows/main/pages/Ftp/FtpPage.scss#L338) 中的 `.ftp-config-tree::part(toggle) svg`。成功实验使用 `build.cssMinify = 'esbuild'`。应让 gt-tree 内部或公开的 part 控制图标，不再从外部穿过 part 选取后代。另有配置文件以 CommonJS 加载 ESM 语法的兼容性提示。
- 已有产物时，Vite 7 并行两轮检查的 743 个文件与第一轮串行基线的 SHA-256 全部相同。空输出时检查 741 个文件，740 个相同，唯一差异是 `host_overlay.html` 引入样式表的顺序。同样的顺序变化也出现在串行基线之间。开发启动后多出来的两个文件是 `token-*.js` 和 `token-util-*.js`。
- 六个目标使用 Vite 8 的两次空输出构建各检查 768 个文件，两次摘要相同。15 个 HTML 入口中的 227 处本地直接引用（85 个不同文件）均存在。用 Electron 加载磁盘产物，Vite 7、仅 renderer 升级、六目标升级分别在命令开始后 1.405、1.317、1.385 秒收到挂载信号。直接启动 Forge 的单次开发样本为 7.97 秒和 5.47 秒，均已有依赖和插件产物，没有走 `prestart`。
- 上述验证支持立项试点。仍需验证独立窗口、Host Overlay 样式次序、插件隔离和预加载、两个 worker、动态加载的知识库与终端页面、安装包及跨平台行为。Vite 8 的开发热更新未做同口径对照。

## 原生核心和内置应用

[核心构建](../../../../multi_platform_core/package.json) 先通过 napi-rs 产出 Node 模块，再由工作区执行单独的终端代理 Cargo 构建。`native:clean` 仅删除包根的 `.node` 文件，Cargo 的 target 仍保留。实测有两处重复工作。

1. 本机 `@napi-rs/cli` 3.5.1 的类型中间目录缺少同名条目。检查 CLI 源码和 Cargo 指纹，连续五轮 `NAPI_FORCE_BUILD_MULTI_PLATFORM_CORE` 取值都变了。即使源代码不变，N-API 库仍重编。额外运行完整 `native:build:debug` 分别为 22.58、23.68、30.40 秒。优先让无改动的开发流程在调用 CLI 前命中缓存，源码、特性、锁文件、工具版本、目标平台或产物变化时重新生成。
2. N-API 构建的显式 target 下也出现了 broker，之后又以 `desktop-native` 在默认 target 编译。非 N-API 的 [build.rs](../../../../multi_platform_core/build.rs) 原本没有缩小重跑范围，Cargo 指纹指向刚被脚本重写的 `index.d.ts`。副本给 N-API 命令追加 `-- --lib`，只在非 N-API 分支声明 `cargo:rerun-if-changed=build.rs`，保留独立代理构建。显式 target 的代理不再被改写，独立代理重复构建从 6.15–7.90 秒降至 0.35、0.36 秒。整段仍要 19.25、20.02 秒，其中 N-API 为 17.03、17.78 秒。五轮 JS 和声明内容、18 个顶层导出名及类型相同，未验证全部原生行为。

`pnpm run native:build` 首次 182.53 秒，重复 139.45 秒。第二轮 Cargo 分别报告约 117 秒和 20.52 秒。以上缩小构建范围的实验只在 Debug 做过。Release 应单独验证，不直接套用 Debug 节省量。

[原生应用目录](../../../../desktop/resources/native-plugins/catalog.json) 中的截图、桌面歌词、文本编辑器和图片查看器由 [构建脚本](../../../../scripts/native-app.cjs) 串行编译，四个独立 target 的首次 Debug 编译分别约 40.66、51.20、60、27.26 秒。产物齐全后显式重跑四项共 3.27 秒。开发期可按应用和共享 crate 变化选择重建范围，保留完整构建以及发布时的全量校验。未测共享 target 或并行 Rust 编译的收益。

## 安装、检查和发布

### 可复现性与阻塞点

- [CI](../../../../.github/workflows/ci.yml) 和 [发布流程](../../../../.github/workflows/desktop-release.yml) 都要求冻结锁文件。实测失败于 `examples/knowledge-excalidraw`，清单新增 UI Core、UI Vue 和 Vue，移除了 5 项 Excalidraw / React 依赖。复制 17 个项目的清单，在副本离线重算锁文件后冻结检查通过。已有 store、跳过生命周期脚本的安装为 22.29 秒，重跑 2.11 秒。清单副本没有生成 CLI 的 dist，存在创建 bin 的警告。该样本不包含公网下载或 Electron 安装脚本。
- `pnpm run desktop:dist:win` **9.81 秒后失败**。根 `build:image-enhancement` 指向 `image-enhancement/ui`，当前清单在 [上一级目录](../../../../desktop/resources/model-plugins/image-enhancement/package.json)。已有插件 CLI 时，从正确目录构建验证成功，用时 1.69 秒。修复入口时应确保 CLI 及其依赖先就绪。三个知识插件的当前构建用时 6.67 秒。
- `dist:win` 外层还显式构建示例插件，`build:app` 内会再构建一次。[知识插件](../../../../scripts/build-knowledge-plugins.cjs) 也各自准备 SDK、plugin-vite、CLI。Forge 的 prepackage / premake 和 electron-builder 的发布路径均引用了图像插件入口。两套打包入口可以共享准备任务。未测完整 NSIS、签名、上传、Forge make 或四个原生应用的 Release 总时长，未执行发布。

### 检查耗时

| 检查 | 用时（秒） | 结果 |
| --- | ---: | --- |
| `desktop lint` | 16.95，建缓存 17.40，命中 1.65 / 1.67 | 6 个错误、25 个警告，前后相同 |
| `desktop typecheck` | 5.93，建缓存 6.16，命中 2.29 / 2.26 | 3 个错误，前后相同 |
| 主进程 Vitest | 4.32 / 3.81 / 3.99 | 缺产物时 8 项失败，生成插件后剩 7 项，补齐本地 fixture 后 806 通过、5 跳过 |
| 渲染进程 Vitest | 6.56 | 431 通过，UI 迁移对照页 2 项失败 |
| `test:packages` | 13.52 后中断 | Stencil 主按钮明暗主题对比度 2 项失败。单独恢复 UI 后 plugin-ui、ui-vue 分别 1.57、2.22 秒，通过 |
| `test:node:unit` / `test:examples:unit` | 0.67 / 2.58 | 27 / 17 项通过 |
| 设计系统校验 / `verify:features` | 0.55 / 1.08 后失败 | 含 UiInput 插槽契约问题，功能校验引用缺失的 KnowledgeInfiniteCanvas.vue |
| Rust 核心 `cargo test --features desktop-native` | 15.49 / 6.34 | 78 个库测试、2 个代理测试、3 个文档测试通过，复用了前序的依赖编译 |
| 同步服务 `cargo check --locked --offline` | 41.97 / 0.53 | 通过，未启动外部服务 |
| Flutter 离线依赖、分析、单测 | 2.42，4.61 / 2.72，9.31 / 4.10 | 恢复本机已有 Pub 缓存与对应镜像配置后，无分析问题，11 项通过。未测 Android 构建或设备启动 |

主进程 fixture 的清单引用 `dist/worker.js`，源码位于根层 `worker.js`，dist 被 Git 忽略。副本将其复制到清单路径后再测。另一次在 Stencil 测试失败后，`ui-core/dist/custom-elements` 中只剩声明，后续构建和 HMR 均因缺 JS 失败。执行 `build:ui-vue` 后恢复。应在独立输出目录测试或确保失败也恢复 UI 产物。以上检查分别执行，不能把各行相加当作一次通过的 CI。

**低成本方案。** 本地 ESLint 使用 `--cache --cache-strategy content --cache-location .cache/eslint`，TypeScript 使用 `--incremental --tsBuildInfoFile .cache/desktop.tsbuildinfo`。保留 CI 全量检查。当前类型错误涉及 lifecycle_manager.test、plugin_window_policy.test 和 runtime_router。ESLint 错误集中在 manifest_resolver.test 的未用导入和 process_service 的变量声明。

**TypeScript 7 试验。** 原配置直接交给 7.1.2 会因 `baseUrl`、旧的 Node 模块解析方式和非相对 paths 报错。对照组统一移除 baseUrl，使用 bundler、相对 paths、`rootDir: ".."`、显式 Node 类型和两个字体包入口声明，显式保留原来的非严格模式与 `noImplicitAny`。在 desktop 目录直接执行两版编译器的 `--noEmit` 检查，5.9.2 为 5.495、5.149 秒，7.1.2 为 0.491、0.466、0.511 秒，报出的三个错误位置、编号和首行内容一致。该实验覆盖现有桌面 TS 检查范围，未验证 Vue SFC 模板、vue-tsc 声明生成、编辑器或 ESLint 的兼容性。

## 实施顺序

1. **恢复可复现性。** 同步锁文件、修复图像插件目录和工具依赖、自动准备 fixture、避免 Stencil 测试破坏输出。先让干净检出能完成安装和构建，记录剩余测试失败。
2. **缩短日常反馈。** 用统一的任务清单修正增量启动，支持缺失输出回补和强制重建。聚合构建每个包只跑一次，按依赖并行。启用本地 ESLint 和 tsc 缓存。这一步保留 pnpm、Forge、Stencil 和 Vite 7 即可验证收益。
3. **把 Vite 8 限定在桌面试点。** 优先验证 renderer，公共包和插件工具先保留现有版本。用主窗口、各独立窗口、插件和安装包做回归，再决定是否推广到其他目标。TS 7 在独立检查任务中并行比对诊断后再切换。
4. **单独治理原生发布成本。** 优先验证只构建库、精确的 Cargo 重跑依赖和 Release 缓存。Windows 发布工作流没有像 CI 一样显式恢复 Rust 缓存。按平台、工具链、锁文件和 profile 隔离缓存，保留对最终二进制和插件完整性的验证。

本次没有实测切换包管理器、替换 Electron、重写 UI 组件或引入 Nx / Turborepo 的收益。已有脚本足以验证最主要的优化机会。
