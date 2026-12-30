# 并发下载器 Web UI 与原生核心规格

2026-12-22。目标是把当前 guyantools.download-manager 从 native-ui + Slint 改成 Web 页面加独立 Rust 原生核心。通用宿主协议同时支持纯 Rust sidecar 和 Node-API 模块。

## 决策摘要

下载器使用当前 Web 插件的 pooled Worker 和 Remote UI，Rust 下载算法保留在插件自己的原生核心进程中。

文本调用链：

GuYanTools 主窗口
→ Web 插件 Remote UI 页面
→ pooled Worker
→ nativeCore RPC
→ 每插件一个 native core 进程
→ download-core Rust sidecar 或 napi-rs Node-API 模块
→ Tokio 和 reqwest 下载任务

本方案不使用 native-hybrid。仓库没有真实插件声明它，正式执行配置会拒绝旧 HTML Worker 通道，CLI 也不接受它作为可发布的原生插件运行时。删除它的代码、类型、校验和测试，保留 native-ui 供其他独立原生窗口插件使用。

下载器首版优先使用 Rust sidecar，避免为长时间网络任务引入 Node runtime 的常驻内存。需要高频库调用的其他插件可以选择 Node-API 后端。

## 目标

- Web 页面承担输入、队列、进度、暂停、继续和错误展示
- Rust 核心承担 URL 校验、文件命名、HEAD 检查、Range 分段、单流回退、续传、限速和 SHA-256 校验
- 一个插件实例复用一个原生核心进程
- 下载任务可以持续较长时间，不占用一次长时间 RPC
- 停用、撤权、切工作区、卸载和应用退出时释放连接、文件句柄、任务和进程
- 下载业务继续留在插件，不向宿主增加下载器专用逻辑
- 保持插件 ID guyantools.download-manager

## 非目标

- 第一阶段不支持透明桌面悬浮窗
- 第一阶段不支持任意 DOM，页面沿用 Remote UI v1
- 第一阶段不把下载流转发给宿主 network.fetch
- 第一阶段不把大文件读入 JSON、Base64 或 Remote UI
- 第一阶段不允许原生核心调用其他插件能力
- 第一阶段不支持未审核来源的 native code
- 第一阶段不把下载算法并入 multi_platform_core

## 当前实现拆分

当前下载器的 Web 页面、Worker、manifest 和 Rust runner 都位于 examples/download-manager。

| 当前文件               | 迁移职责                                                           |
| ---------------------- | ------------------------------------------------------------------ |
| src/model.rs           | 提取到 download-core，保留队列、设置、状态和恢复校验               |
| src/http.rs            | 提取到 download-core，保留 URL 过滤、HEAD、Range、续传、限速和校验 |
| src/names.rs           | 提取到 download-core，保留 URL 和 Content-Disposition 文件名清理   |
| src/main.rs            | 删除 Slint 事件循环，改成原生 runner 和任务事件适配器              |
| ui/main.slint          | 改写为 Remote UI Vue 页面                                          |
| guyantools.plugin.json | 从 native-ui 改为 worker、pooled、nativeCore 清单                  |

必须保持现有行为。当前实现包含公开 HTTP(S) 限制、SSRF 基础过滤、512 GiB 单文件限制、200 个任务限制、6 个任务并发、16 个连接上限、Range 回退、.part 续传和 SHA-256 校验。

## 目标清单

以下字段属于新增契约，完成阶段 B 前不能被现版宿主接受。

```json
{
  "schemaVersion": "1.1",
  "id": "guyantools.download-manager",
  "version": "0.2.0",
  "hostVersionRange": ">=1.3.0",
  "trustLevel": "sandboxed",
  "runtime": "worker",
  "workerRuntime": "pooled",
  "executionApiVersion": 1,
  "entry": { "worker": "dist/worker.js" },
  "permissions": [
    "ui.contribute",
    "storage.self",
    "system.dialog",
    "files.read",
    "files.write",
    "commands.execute",
    "jobs.manage",
    "native.execute",
    "observability.logs"
  ],
  "nativeCore": {
    "engine": "native-process",
    "protocolVersion": 1,
    "minNodeApi": 8,
    "methods": [
      "download.queue.get",
      "download.task.add",
      "download.task.start",
      "download.task.pause",
      "download.task.resume",
      "download.task.cancel",
      "download.settings.update"
    ],
    "artifacts": {
      "win32-x64-msvc": {
        "path": "native/win32-x64-msvc/download-core.exe",
        "sha256": "由打包工具生成"
      }
    }
  }
}
```

engine 为 native-process 时，artifacts 指向宿主以 utilityProcess 或受控子进程启动的 Rust runner。engine 为 node-api 时，artifacts 指向 Node-API 模块，并额外检查 minNodeApi。两种后端共享请求、事件、权限、生命周期和审计协议。

## 请求、响应和事件

Worker 只提交目录授权 ID。主进程检查插件归属、读写模式、工作区和授权版本，再把受限真实目录路径注入原生请求。原生核心不能从插件包中读取任意路径。

长任务不保持一个悬空的 invoke。原生核心通过以下事件发送状态：

- download.task.updated
- download.progress
- download.core.failed

进度事件默认不高于每 250 ms 一次，同一任务的积压进度必须合并。

## 任务和持久化

- Rust 核心持有正在执行的任务和网络连接
- storage.self 保存队列快照和用户设置
- jobs.manage 保存宿主可观察的长任务、配额和取消状态
- Worker 保存页面会话状态
- 页面刷新后从 Rust 核心读取队列，再重建 Remote UI
- 应用重启后运行中任务统一回到 Paused，不自动重放写文件操作

## 原生核心生命周期

每个插件安装版本和工作区最多存在一个原生核心进程。

启动前检查：

- native.execute 已批准
- 平台和架构匹配。Node-API 版本仅在选择 Node-API 后端时检查
- 原生制品真实路径和 SHA-256 匹配
- describe 的协议版本和方法集合匹配
- 当前工作区执行身份有效

插件禁用、卸载、更新、切换工作区、应用退出、空闲回收或连续崩溃退避时停止进程。异常退出时当前请求返回 TOOL_FAILED，旧执行身份失效，页面显示可重试状态，下一次显式调用才重启。

## 安全边界

- nativeCore 必须和独立的 native.execute 权限同时出现
- trustLevel sandboxed 不代表 native code 被沙箱保护
- 发行插件必须有平台批准的签名或摘要
- 拒绝绝对路径、越界路径和符号链接
- 不接受插件传入任意模块路径
- 不暴露 require、process.dlopen、任意 IPC 或通用 DLL 搜索接口
- 重定向目标必须重新执行 URL 和地址检查
- 审计记录插件 ID、版本、方法、耗时、结果码和退出原因
- 不记录下载 URL 中的凭据和完整本地路径

## 内存预算

### 已有实测基线

Windows x64、Electron 45.7.0 的独立实验得到：

| 场景                          |                           测量结果 |
| ----------------------------- | ---------------------------------: |
| 原生核心启动完成              |  48.8–68.5 ms，30 次中位数 54.1 ms |
| 已初始化 Node-API 调用        |          0.30–0.70 ms，每轮 100 次 |
| 原生核心私有内存              |     57.8–61.0 MiB，中位数 58.3 MiB |
| 原生核心工作集                | 127.9–132.0 MiB，中位数 128.95 MiB |
| 当前 Slint 下载器空闲预览进程 | 30,552 K working set，单次本机采样 |

Node-API 基线只调用短文本解析，不能直接当成下载器最终值。它用于估计 utilityProcess 和 Node runtime 的基础成本。当前 Slint 下载器采样到的空闲 working set 约 30.5 MiB，说明纯 Rust 进程可以显著低于 Node-API utilityProcess。下载器首版应以 Rust sidecar 为默认后端。

### 阶段 B 验收预算

| 场景                         |                                             预算 |
| ---------------------------- | -----------------------------------------------: |
| 页面打开但核心未启动         | 不新增独立原生进程，Remote UI 增量由完整宿主测量 |
| 核心启动但无下载             |    private bytes ≤ 90 MiB，working set ≤ 160 MiB |
| 6 个任务、每个最多 16 个连接 |   private bytes ≤ 160 MiB，working set ≤ 256 MiB |
| 200 个排队任务               |                        相对空闲核心增加 ≤ 10 MiB |
| 30 分钟持续下载              |   内存不持续单调增长，取消后 10 秒内释放任务缓冲 |

这些是工程预算，不是当前实测结果。必须使用真实下载器核心、真实 Electron 打包和本地 HTTP Range fixture 重新测量。

当前 Rust 实现的分段完成图很小，下载数据直接写入文件，不会把整个文件载入内存。主要风险来自 reqwest 连接对象、HTTP 流、Tokio 任务、事件积压、日志和重试状态。

## 验收标准

### 功能

- Web 页面可以添加、删除、开始、暂停、继续和取消任务
- 目录选择经过宿主文件授权
- URL、文件名、Range、续传和 SHA-256 行为保持现有测试结果
- 页面重开后能恢复队列
- 应用重启后运行中任务回到暂停
- Range 不可用时回退到单流
- 取消不会删除已有成品
- 下载完成前只产生 .part 临时文件

### 运行时和安全

- 核心只在首次调用时启动
- 同一插件只存在一个核心进程
- 核心崩溃后页面仍可显示错误
- 下一次显式调用可以重新启动
- 撤权后旧请求返回 STALE_CONTEXT
- 卸载后没有原生进程、网络连接和文件锁
- 错误平台、架构、ABI、摘要、方法和文件授权均被拒绝
- 任意插件不能访问另一个插件的任务和文件

### 性能

- 10 次冷启动中位数不超过 100 ms
- 已启动控制调用 P95 不超过 5 ms
- 6 任务、16 连接压力测试达到内存预算
- 进度事件不会使 Remote UI 版本积压
- 取消后进程和连接在验收时间内释放
