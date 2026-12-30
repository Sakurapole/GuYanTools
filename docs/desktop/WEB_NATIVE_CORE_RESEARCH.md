# Web 插件调用自有原生核心的可行性调研

2026-12-22 · GuYanTools 桌面端 · 基于 `32f76e1` 及当前工作区的未提交改动

下载器的正式重构规格和实施计划见 [规格](../superpowers/specs/2026-12-22-download-manager-web-native-core.md) 与 [计划](../superpowers/plans/2026-12-22-download-manager-web-native-core.md)。

**结论是可行，建议一个插件包保留一个 Web Worker 入口，按需附带一个 Node-API 原生核心。** Vue 继续负责界面和交互，插件自己的 Rust 库负责计算，宿主只管理准入、授权、消息、进程和任务。普通 Web 插件无需新进程，现有 Rust 原生窗口插件保持自己的生命周期。

这是技术提案。本文的 `nativeCore`、`native.execute` 和 `api.nativeCore.invoke` 在独立实验中验证过调用思路，当前正式 SDK 和宿主尚未提供这些接口。今天需要交付的 Windows 批处理工具可先用已有的 `api.process.run`。

## 1. 先按业务选运行方式

| 场景 | 推荐方式 | 取舍 |
| --- | --- | --- |
| 表单、列表、轻量变换 | 现有 pooled Worker + Remote UI | 沿用 JS/TS，省去原生二进制发布和进程开销 |
| 偶尔执行一次文件转换、已有命令行工具 | 现有 `bundledProcesses` + `process.execute` | 可以一次处理一批文件。当前实现按次启动 Windows EXE，通过参数和标准输出交互 |
| 交互式预览、反复查询索引、复用解码器或模型状态 | **提议的 Web Worker + 独立原生进程 + `.node`** | 复用已初始化的实例，需要额外内存、信任判断和平台构建 |
| 透明桌面覆盖层、独立原生窗口、原生图形渲染 | 现有 `native-ui` | 保留 Slint、GPUI 或 wgpu 窗口及相应的原生协议 |
| 来源未获信任且只需纯计算 | 维持现有 Worker 准入限制，按需评估 WebAssembly | 不授予本机代码执行权。Wasm 加载、CSP 和资源配额需要单独验证 |

插件拥有自己的算法和版本。已有 Rust 代码若依赖窗口或 UI 事件循环，先把可复用业务提取为普通 Rust crate，原生窗口和 Node-API 绑定各写一层适配器。已有的 [timed-lyrics](../../native_apps/crates/timed-lyrics/src/lib.rs) 就是实例，[桌面歌词](../../native_apps/apps/desktop-lyrics/Cargo.toml)和[歌词岛](../../native_apps/apps/lyric-island/Cargo.toml)已共用这个库，本次实验又从 Web 插件调用了同一个 `Lyrics::parse`。无需向 `multi_platform_core` 添加歌词 API。

## 2. 当前两套体系能直接复用什么

| 代码位置 | 现状和影响 |
| --- | --- |
| [主应用 Rust 核心](../../multi_platform_core/Cargo.toml)、[构建脚本](../../multi_platform_core/package.json)、[桌面打包](../../desktop/electron-builder.config.cjs) | 应用通过 napi-rs 构建 `@guyantools/core`，按平台发布 `.node`。可复用编译经验。主应用模块随应用受信发布，插件应有独立的加载和故障边界 |
| [宿主清单校验](../../desktop/src/main/plugin-host/manifest_resolver.ts)、[SDK Worker 协议](../../packages/plugin-sdk/src/widgets.ts)、[Vite 校验](../../packages/plugin-vite/src/manifest.ts) | 正式 JS 插件要求 `runtime: worker`、`workerRuntime: pooled`、`executionApiVersion: 1`，唯一入口是 `dist/worker.js`。类型联合中保留的 `hybrid` 不能代表整条工具链可用 |
| [Vue 示例](../../examples/hello-plugin/src/worker.ts)、[Remote UI](../../packages/plugin-sdk/src/remote_vue.ts)、[BrokerSlot](../../desktop/src/main/plugin-host/pool/broker.ts) | Vue 在 Worker 里生成节点树和变更，宿主绘制页面并回传交互事件。Worker 无 DOM、无 Node 集成。依赖任意 DOM、Canvas 或第三方浏览器库的页面还需单独评估视图支持 |
| [原生 UI 契约](../../packages/plugin-sdk/src/native.ts)、[原生路径检查](../../desktop/src/main/plugin-host/native_plugin_security.ts)、[原生管理器](../../desktop/src/main/native-runtime/manager.ts) | 当前原生插件声明 `nativeUi`、窗口角色、可执行文件和 `ui.native-window` 权限，运行独立程序。可借鉴路径校验、启动握手和停止顺序。无窗口计算无需申请窗口权限 |
| [进程 API](../../packages/plugin-sdk/src/processes.ts)、[执行服务](../../desktop/src/main/plugin-host/services/process_service.ts)、[现有示例](../../examples/ncmdump-converter/guyantools.plugin.json) | 已有选择外部程序或随包分发 EXE 的路径。平台键限 `win32-x64`、`win32-arm64`。服务每次 `spawn`，支持文件授权参数、超时、受限输出及停止。随包路径要求 `.exe` |
| [UtilityWorkerHost](../../desktop/src/main/plugin-host/utility_worker_host.ts)、[现有引导脚本](../../desktop/src/main/plugin-host/utility_worker_entry.ts) | 已有 `utilityProcess.fork`、端口与退出处理经验。现有脚本加载 Worker JS，公开 Worker 协议不接受 `workerRuntime: utility`，原生核心应使用宿主自己的专用引导脚本 |

### 为什么不保留 native-hybrid

[当前仓库没有任何真实插件声明 `native-hybrid`。它只剩旧 HTML Worker 的类型分支、测试和兼容判断。[PluginRuntimeRouter.assertLegacyTransport](../../desktop/src/main/plugin-host/runtime_router.ts) 在正式执行配置后会拒绝旧通道，改成 pooled 又会被 `validateWorkerProtocol` 拒绝。[Rust CLI](../../packages/plugin-cli/src/commands/native.ts) 的清单校验也只接受 `native-ui`。因此本次删除该运行时，保留 `native-ui`、普通 `worker/hybrid` 和提议的 `nativeCore` 能力。历史文档中出现的 `native-hybrid` 只作为旧设计记录，不再属于当前契约。

本次直接运行了工作区的校验函数。普通 Web 清单和带 EXE 的 Worker 清单通过，给 `entry.worker` 填写 `.node` 返回 `PLUGIN_ENTRY_INVALID`，把它交给 `bundledProcesses` 返回 `PLUGIN_PROCESS_INVALID`，新增 `native.execute` 当前会被宿主以 `PLUGIN_PERMISSION_UNKNOWN` 拒绝。单改清单无法获得此能力。

## 3. 本地原型和实测结果

实验在 Windows x64 上使用仓库安装的 Electron 45.7.0、其内置 Node.js 24.23.0 和 Node-API 10。Rust 2021 的调试构建使用 napi-rs 2.16.17，绑定目标为 Node-API 8。过程没有修改应用运行代码，也没有向用户的插件库安装插件。

1. 用同一份 `guyantools-timed-lyrics` 分别构建异步 Node-API 模块和一次性命令行程序。两者解析同一段包含重复时间标签、乱序时间和 100 毫秒偏移的中文 LRC，校验时间序列为 `[1100, 1600, 2200]`，在第 1600 毫秒命中索引 1。
2. 实验直接打包仓库的 `BrokerSlot`、`execution.worker.ts`、`ExecutionRegistry`、`createRuntimeDispatch`、`PluginContextGuard`、Vue Remote UI 和 `PluginProcessService`。仅在实验构建中补充 SDK 方法、模拟安装及授权记录、路由表和原生进程管理。合成点击通过 Remote UI 输入校验，结果通过 `applyRemoteFrame` 回到 Vue 按钮文本。
3. 每轮在 Worker 中串行调用已就绪的 `.node` 100 次，随后关闭原生进程，通过现有 `api.process.run` 逐次启动 EXE 20 次。两批各 5 轮。每轮另有 3 次原生进程启动，分别覆盖首次使用、空闲终止后再调用及未完成请求中断后再调用。

| 指标 | 样本数和统计方式 | 中位数 | 样本范围 |
| --- | --- | ---: | ---: |
| 原生进程启动到完成加载及握手 | 30 次进程启动 | 54.1 ms | 48.8–68.5 ms |
| 已就绪的原生调用往返 | 10 个轮内 P50，每轮 100 次 | 约 0.33 ms | 0.30–0.70 ms |
| 每次启动 EXE 的调用往返 | 10 个轮内 P50，每轮 20 次 | 26.2 ms | 23.5–34.3 ms |
| 原生进程私有内存 | 10 次 `app.getAppMetrics()` 采样，取 `privateBytes / 1024` | 58.3 MiB | 57.8–61.0 MiB |

计时包含 Worker 到宿主、处理和返回。EXE 路径还包含随包文件检查、启动、标准输出解析和退出。原生启动时间从 `fork` 之前算到 `ready`，不包含页面加载，且系统文件缓存可能已热。内存只统计单个原生进程。数据适合判断创建进程和复用实例的成本，不能推导 Rust 算法加速比、图像处理吞吐量或整机常驻内存。一次性 CLI 可以批量处理多项输入，表中的逐次启动成本不应套用到批量执行。

**异常和打包验证**　未声明的方法及缺少权限的调用被拒绝，错误参数返回 `INVALID_INPUT`，撤权后旧上下文返回 `STALE_CONTEXT`。主动终止空闲进程后原 Worker 仍然响应。在测试端挂起一条请求并终止子进程后，等待者收到 `TOOL_FAILED`，下一次显式调用新建进程并成功。还验证了宿主引导脚本放在临时 ASAR 中、插件二进制放在包外的组合。

**边界**　实验验证到 Remote UI 树和补丁，没有启动 GuYanTools 的完整窗口或正式安装流程。进程终止由实验主动触发，没有注入真实内存故障。尚未验证安装包、正式签名、跨平台、长任务取消、大文件、GPU、恶意模块隔离或第三方语言产物。

## 4. 建议的调用链和开发接口

```mermaid
flowchart TB
  view["宿主渲染器 · 页面、独立窗口、卡片"]
  web["已有 pooled Worker · 插件 Vue 和 TypeScript"]
  router["宿主主进程 · 路由、身份和授权检查"]
  svc["提议新增 NativeCoreService · 文件校验、限流和进程管理"]
  runner["按插件隔离的 utilityProcess · 宿主引导脚本"]
  addon["插件 core.node · Node-API 适配层"]
  logic["插件自有业务库 · Rust 或其他语言"]
  cli["现有 PluginProcessService · Windows EXE"]
  view <-->|"Remote UI 节点、补丁和事件"| web
  web <-->|"已有 Worker 私有端口"| router
  router <-->|"native.execute"| svc
  svc <-->|"请求、结果、异常"| runner
  runner <--> addon
  addon <--> logic
  router <-->|"process.execute"| cli
```

- 以插件 ID、安装版本和工作区为边界。页面、卡片、命令可以复用同一插件实例。首次调用时启动，合并并发启动请求。不同插件的原生库分进程加载，任何插件均不能传入模块路径或指定别的插件 ID。
- 数据经已有 Worker 私有端口进入 [运行时分发器](../../desktop/src/main/plugin-host/execution/dispatch.ts)，主进程根据 [执行身份](../../desktop/src/main/plugin-host/execution/registry.ts) 校验来源、权限和有效期。注册一个固定的内部通道 `plugin-runtime:native-core:invoke`。不向业务页面暴露 `require`、`ipcRenderer`、通用 DLL 加载或任意函数名反射。
- 宿主的固定脚本在 `utilityProcess` 内加载经核实的绝对路径，只使用约定导出。主进程、共享 Worker 和插件页面均不加载插件的 `.node`。不需要将插件 Worker 切换为 Node 进程。
- 原生进程可以加载多个系统库，拥有本机权限。单独进程用于限制崩溃影响、管理资源和卸载模块，无法强制原生机器码遵守 Web 权限。首版建议限受控的本地开发和平台审核过的发行物。

### 插件包布局

```text
lyrics-inspector/
  guyantools.plugin.json
  dist/worker.js                         # 现有插件入口，照常生成配套索引和 UI 资源
  native/win32-x64-msvc/core.node        # 按平台选择一个原生模块
  native/win32-x64-msvc/...              # 必要的随包动态库，逐项声明和校验
```

插件源工程可以将 `src/ui`、`src/worker.ts`、`crates/logic` 和 `crates/binding` 分开维护。Rust 用 napi-rs 的 `cdylib`，C/C++ 可用 Node-API 或 node-addon-api。其他语言可通过 C ABI 适配层导出同一套 Node-API 接口。只要产物遵循插件协议和目标平台要求，宿主无需知道实现语言。

### 候选清单片段

以下片段只展示关键字段，省略通用元数据和现有 `contributes.pages` 声明。摘要由打包工具写入。新增字段、权限和示例中的宿主版本均为提案，不能直接装入现版。

```json
{
  "schemaVersion": "1.1",
  "hostVersionRange": ">=1.3.0",
  "trustLevel": "sandboxed",
  "runtime": "worker",
  "workerRuntime": "pooled",
  "executionApiVersion": 1,
  "entry": { "worker": "dist/worker.js" },
  "permissions": ["ui.contribute", "native.execute"],
  "capabilities": [],
  "nativeCore": {
    "engine": "node-api",
    "protocolVersion": 1,
    "minNodeApi": 8,
    "methods": ["lyrics.parse"],
    "artifacts": {
      "win32-x64-msvc": {
        "path": "native/win32-x64-msvc/core.node",
        "sha256": "<由打包工具生成的 64 位十六进制摘要>"
      }
    }
  }
}
```

- `trustLevel: sandboxed` 只描述现有 Web Worker 的执行环境。管理页、市场摘要和安装确认需要额外突出显示“含本机代码，可使用当前用户的系统权限”。`native.execute` 是新的独立授权，禁止由 `process.execute` 或 `ui.native-window` 推导。
- `nativeCore.methods` 定义同一插件内部允许调用的业务方法。只有其他插件确实需要调用时才通过现有 `capabilities`、依赖和路由显式发布能力。宿主无需知道歌词、图像或下载算法。
- `executionApiVersion`、Remote UI 协议、`nativeCore.protocolVersion` 和 Node-API 版本分别管理。示例用候选宿主 API 版本 1.3.0 阻止旧宿主误装，实际发布版本待定。当前 [SDK](../../packages/plugin-sdk/src/widgets.ts) 对宿主范围有固定校验，[权限管理器](../../desktop/src/main/plugin-host/permission_manager.ts) 使用 1.2.0。落地时需同步扩展并保留原有 1.2.0 清单的兼容性。

### 开发者看到的接口

```ts
// 提案。业务类型和结果校验由插件封装，平台只提供通用调用。
type Timeline = { title: string; times: number[]; current: number | null }

async function parseLyrics(api: PluginRuntimeApi, source: string): Promise<Timeline> {
  const result = await api.nativeCore.invoke('lyrics.parse', source)
  return validateTimeline(result)
}
```

`validateTimeline` 是示例插件自有的校验函数。实际页面只调用 `parseLyrics`，将结果写入 Vue 响应式状态，继续走 Remote UI 更新。首版可限定插件核心只有两个必需导出，实验已经验证了以下形状。

```ts
interface NodeApiCoreV1 {
  describe(): string
  invoke(method: string, payloadJson: string): Promise<string>
}
```

`describe()` 返回包含协议版本和方法列表的 JSON，仅在授权、校验并加载模块后用于兼容性握手。引导脚本核对版本和方法集合，`invoke` 在原生异步任务中执行。宿主在请求与回复两侧检查结构、长度、超时和并发上限，分配请求 ID，将异常转换为受限错误码。首版小数据用 JSON，避免跨语言对象、指针、函数或资源句柄泄漏。时间戳或计数若超出 JS 安全整数范围，协议应明确使用十进制字符串。

**大文件与长任务**　图片、音频和模型文件宜传文件授权 ID 与相对路径，宿主核对所属插件、读写模式、真实路径和工作区后，为已批准的进程准备输入或独立临时目录。返回结果引用及少量元数据，避免经多层 IPC 反复复制原始像素或 Base64。授权约束宿主提供的数据，无法阻止已加载的本机代码自行访问系统。高频交互宜批处理，例如一次解析整段歌词并由 Worker 根据时间定位，避免逐帧调用原生模块。

普通 [Worker RPC](../../desktop/src/contracts/plugin_execution.ts) 的超时为 120 秒，现有 `process.run` 特例为 30 分钟。长任务建议另加 `api.nativeCore.startJob`，要求 `native.execute` 和 `jobs.manage`，立即返回 `jobId`。复用 [JobService](../../desktop/src/main/plugin-host/services/job_service.ts) 的配额、持久化、归属检查和事件。现有 `cancel` 更新任务记录，原生计算还需按请求 ID 接入协作取消、超时和最终清理。强杀实例会影响该实例的所有在途任务，首版可限制为单个重任务并发。失败或重启后避免自动重放写文件等具有副作用的操作。

## 5. 上线前必须闭合的边界

| 环节 | 建议行为 |
| --- | --- |
| 安装与授权 | `nativeCore` 和 `native.execute` 配对校验。发行版同时核对受信发布者或平台固定的制品摘要、插件 ID、版本、来源、平台、完整包和内容清单，再取得用户明确授权。默认关闭。开发模式限定本机开发会话和绑定根目录，二进制变化后重新核验 |
| Worker 准入 | 继续走 [prepareWorker](../../desktop/src/main/plugin-host/execution/admission.ts) 和宿主批准策略。只声明新字段不会自动获得 Worker 执行资格。首版同时要求 Web 入口和原生制品通过宿主批准，不能照搬现有 `process.execute` 的特殊准入分支 |
| 完整性 | 校验包内相对路径、规范化路径和最终真实路径，拒绝绝对路径、越界、链接和未声明的随包依赖。建议将通过验证的文件固定在按版本和摘要分隔的目录，启动前重新校验。限制搜索路径和环境变量，避免从用户当前目录解析 DLL |
| 加载 | 先确定操作系统、CPU 架构、运行库和 Node-API 版本。加载前检查路径、批准记录和摘要，加载后检查插件协议，缺少对应产物时返回可解释错误。禁止自动下载依赖、执行安装脚本或悄悄换成其他二进制 |
| 调用 | 以宿主绑定确定插件身份。校验运行实例、权限修订、工作区代次和方法名单，禁止 RPC 自报身份。异步结果回传前再次检查原绑定。接收消息时限制大小和频率，日志只保留必要的错误、耗时、版本及请求标识 |
| 生命周期 | 一个活跃插件在同一安装版本及工作区内按需复用一个进程。开启页面不立即预热。由激活管理器在无在途调用、任务或有效会话时回收，内存紧张时优先释放空闲实例。注册进程指标、退出原因和崩溃退避 |
| 撤权与更新 | 先作废旧绑定并阻止新请求，取消任务、拒绝等待者、停止进程并确认退出，再切换版本目录。Windows 上避免覆盖已加载的文件。升级、禁用、卸载、切换工作区、安全模式、退出应用都要覆盖。Worker 换代时拒绝旧结果，并按新身份重建绑定 |
| 故障 | 启动失败、协议不匹配、崩溃或超时均应结束相关请求并释放配额。页面保留可恢复状态，明确提示是否可重试。连续异常进入退避或禁用，禁止自动重放可能产生副作用的请求 |

当前 [签名策略](../../desktop/src/main/plugin-host/index.ts) 默认可为 `warn`，[签名校验](../../desktop/src/main/plugin-host/plugin_signature.ts) 能验证给定公钥和摘要的一致性。原生制品需要额外确认签名者属于宿主信任来源。包自己提供的摘要或公钥不足以建立信任。独立进程里的恶意本机代码仍可能读写文件、联网、启动其他程序或耗尽系统资源。面向未审核来源时应拒绝原生加载，后续再单独评估操作系统级隔离方案。

### 构建与分发

- JS 部分继续使用现有 Vite 构建。原生部分接受预编译 Node-API 产物，Rust 模板可以另配 napi-rs 构建命令。CLI 负责检查文件、生成摘要、校验目标和打包，宿主安装时不编译第三方代码。
- 现有 [pack.ts](../../packages/plugin-cli/src/commands/pack.ts) 的 Web 分支复制 `dist`，声明随包进程时还会复制 `bin`。原生窗口分支复制 `nativeUi.entry` 指向的文件。需要为 `nativeCore` 增加精确的文件清单，签名覆盖最终发行内容，并核对市场摘要与实际清单。
- Node-API 提供跨支持版本的 ABI 稳定性，前提是插件仅使用相应的稳定 API，外部库也兼容。不能按文件扩展名推断兼容性。直接依赖 V8、NAN 或 Node 内部接口的模块需要针对 Electron 另行构建验证，建议首版不接收。
- 首版建议 Windows x64 MSVC。后续按实际需求增加 Windows ARM64、macOS x64/arm64 及 Linux 的架构和 libc 组合。针对 Electron 内置的 `process.versions.napi` 判断最低版本，还要验证 CRT、动态库和 macOS 签名。保留默认库校验策略，不把放宽未签名库加载作为常规方案。
- 宿主引导脚本由桌面端构建并随应用发布。插件资产留在独立的真实目录。内置分发场景应将 `.node` 和配套库放在 ASAR 外，随应用的 [Forge](../../desktop/forge.config.ts) 与 [electron-builder](../../desktop/electron-builder.config.cjs) 两套配置均需验收。

## 6. 最小落地顺序

| 阶段 | 主要改动 | 完成标准 |
| --- | --- | --- |
| A · 无需平台改造的业务试用 | 低频 Windows 批处理先写 Rust CLI，按已有 `bundledProcesses`、标志名单和文件授权接入 | 用户批准后能执行、取消、读取结果，缺文件或摘要错误时拒绝运行。该路径不依赖后续阶段 |
| B · 受控原生核心试点 | 在 [SDK](../../packages/plugin-sdk/src/runtime.ts)、[桌面契约](../../desktop/src/contracts/plugin_host.ts)、[清单](../../desktop/src/main/plugin-host/manifest_resolver.ts)、[权限矩阵](../../desktop/src/main/plugin-host/permission_matrix.ts)、[路由](../../desktop/src/main/plugin-host/ipc.ts) 和 Worker 准入处扩展。增加原生服务、宿主引导脚本、构建入口与释放逻辑。只支持受控 Windows x64、本地固定制品、小 JSON 和单个异步调用接口 | 使用同一个插件 ID 和安装包，从真实 Vue 页面解析 LRC，验证首次启动、实例复用、拒绝未授权调用、异常退出、重启、撤权和卸载。原有 Web 和原生窗口插件无需迁移 |
| C · 工具链和发行 | 补 SDK 类型、[清单 schema](../../packages/plugin-cli/src/commands/schema.ts)、Vite 校验、CLI 构建/验证/打包、安装审批、受信签名、市场摘要和更新事务 | 干净环境安装后可用。篡改、不同架构、错误 ABI、缺依赖、签名不受信时阻断，更新失败可回滚，卸载后无进程或文件锁 |
| D · 有需求后再扩展 | 引入进度和取消、文件授权、批处理、长期会话及多平台构建矩阵。用真实业务负载决定是否增加二进制传输 | 大文件无多次 Base64 复制，取消终止实际计算，配额无泄漏，切工作区无串数据，新平台逐个经过安装包验收 |

**三个容易漏掉的集成点**

1. [清单归一化](../../desktop/src/main/plugin-host/manifest_resolver.ts) 的 `toManifestShape` 逐项复制字段，需保留新声明并校验真实路径。只改 TS 类型会丢失运行时数据。
2. [生命周期管理器](../../desktop/src/main/plugin-host/lifecycle_manager.ts) 的 `hasPluginContractChanged`、替换前清理和市场摘要检查，以及 [installationKey](../../desktop/src/main/plugin-host/execution/registry.ts) 均需纳入原生声明、制品标识和授权变化。避免把原生版本变更和清空插件用户数据直接绑定。
3. [PluginHost](../../desktop/src/main/plugin-host/index.ts) 的工作区失效、`cleanupPluginRuntime`、任务事件桥和进程统计均需接入。把原生加载与 [现有 Worker 引导](../../desktop/src/core/plugin_core/execution.worker.ts) 分开。首版可走既有私有端口，无需向桌面 renderer 新增任意 IPC 入口。

建议第一款试点采用 LRC 时间轴预览验证 Rust 库复用，再用真实的批量图片处理或索引查询验证收益。简单歌词解析本身未必值得额外保留一个进程。只有在持续复用状态、初始化成本或重计算确实有收益时才选常驻原生方案。

## 官方技术依据

- [Electron 进程模型](https://www.electronjs.org/docs/latest/tutorial/process-model) 和 [utilityProcess](https://www.electronjs.org/docs/latest/api/utility-process) 说明 Node 环境、父子消息、退出控制及 macOS 加载选项。
- [Electron 沙箱](https://www.electronjs.org/docs/latest/tutorial/sandbox) 与 [安全建议](https://www.electronjs.org/docs/latest/tutorial/security) 解释 renderer 隔离和 IPC 来源校验。
- [Node-API](https://nodejs.org/api/n-api.html) 和 [Electron 原生模块](https://www.electronjs.org/docs/latest/tutorial/using-native-node-modules) 说明稳定 ABI 的适用范围与 Electron 构建适配。
- [napi-rs 介绍](https://napi.rs/docs/introduction/getting-started) 与 [异步任务](https://napi.rs/docs/concepts/async-task) 提供 Rust 绑定和异步计算方式。
- [Electron ASAR](https://www.electronjs.org/docs/latest/tutorial/asar-archives) 和 [MemoryInfo](https://www.electronjs.org/docs/latest/api/structures/memory-info) 分别说明真实文件路径限制和内存统计口径。
