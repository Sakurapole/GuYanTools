# 并发下载器 Web UI 与原生核心实施计划

2026-12-22。对应规格 docs/superpowers/specs/2026-12-22-download-manager-web-native-core.md。

## 交付原则

- 先删除已失效的 native-hybrid 运行时，避免新方案继续依赖旧 HTML Worker 通道
- 先提取 Rust 业务核心，再接统一原生核心协议。下载器首版使用 Rust sidecar，Node-API 作为可选后端
- 先实现受控 Windows x64 路径，再扩展平台矩阵
- 将代码实现和运行验收分别记录
- 不删除 native-ui 插件平台，因为其他插件仍使用独立原生窗口
- 保留下载器旧实现到迁移验收结束，完整通过后再清理 Slint 专属代码

## 阶段 0 · 运行时清理和基线

### 改动

删除 native-hybrid 的正式契约和死路径。

- packages/plugin-sdk/src/contracts.ts
- desktop/src/contracts/plugin_host.ts
- desktop/src/main/plugin-host/audit_store.ts
- desktop/src/main/plugin-host/manifest_resolver.ts
- desktop/src/main/plugin-host/native_plugin_security.ts
- desktop/src/main/plugin-host/permission_manager.ts
- desktop/src/main/plugin-host/marketplace_resolver.ts
- desktop/src/main/plugin-host/runtime_router.ts
- desktop/src/main/plugin-host/index.ts
- desktop/scripts/verify-plugin-platform.cjs
- packages/plugin-cli/src/commands/native.ts
- packages/plugin-cli/src/publish/catalog_entry.ts
- packages/plugin-cli/src/publish/publish_config.ts
- 删除 desktop/src/main/plugin-host/native_hybrid.test.ts
- 删除 native_installation.test.ts 中的旧 HTML Worker 测试
- 更新当前开发文档和 Web 原生核心调研

### 验收

- 生产代码、SDK、CLI 和测试中不再出现 native-hybrid
- 所有现有 native-ui manifest 仍通过校验
- native-ui 窗口、命令、主题、开发会话和打包路径不变
- 旧 native-hybrid 包明确返回不支持错误
- 不再创建旧 HTML Worker
- 历史规格可以保留旧文字，但不再作为当前契约

## 阶段 1 · 提取下载核心

### 目标

让下载算法不依赖 Slint、GuyanApp 或窗口事件。

### 新目录

text
examples/download-manager/native/
├── Cargo.toml
├── src/lib.rs
├── src/http.rs
├── src/model.rs
└── src/names.rs
text

Rust 核心直接位于 examples/download-manager/native/src，页面、Worker、manifest 和 runner 保持在同一个 example 中。

核心 crate 保留：

- Queue
- Settings
- Task
- Status
- URL 校验
- 文件名安全处理
- HEAD 检查
- Range 分段
- 单流回退
- 续传
- 限速
- SHA-256 校验
- 可取消任务
- 进度快照

### 设计调整

- 把全局 AtomicBool 改成 task ID 级别的 CancellationToken
- 把 DownloadEngine::download 的回调抽成 DownloadEvent
- 为暂停、取消、失败和完成建立确定的状态转换
- 让队列快照不包含锁、线程和 Tokio 对象
- 为恢复、重定向、Range 回退和文件重命名写独立测试
- 对每一跳重定向重新执行地址过滤

### 验收

text
cargo test --manifest-path examples/download-manager/native/Cargo.toml --offline
text

现有下载器测试全部迁移并通过。

## 阶段 2 · 原生核心 runner 和可选 Node-API 适配

### 目标

把 examples/download-manager/native 中的 Rust 下载核心变成 Web 插件可以调用的原生核心进程，并保留 Node-API 适配后端。下载器首版构建 download-runner.exe，需要高频库调用的其他插件再使用 download-node.node。

### 新目录

text
examples/download-manager/native/
├── Cargo.toml
├── build.rs
└── src/lib.rs
text

原生核心固定导出：

text
describe()
invoke(method, payload_json)
subscribe(event_sink)
shutdown()
text

第一版方法：

- download.queue.get
- download.task.add
- download.task.start
- download.task.pause
- download.task.resume
- download.task.cancel
- download.settings.update

第一版事件：

- download.task.updated
- download.progress
- download.core.failed

实现要求：

- 网络和重计算使用异步任务
- 一个方法一个明确输入和输出 schema
- 方法不接受模块路径、动态脚本或任意命令
- 结果限制 JSON 大小
- 事件使用有界队列
- 事件积压时合并同一任务的进度
- shutdown 等待任务取消和文件句柄释放
- 原生核心崩溃不会让主进程退出

### 验收

- Rust 单元测试
- native runner smoke test
- 错误码测试
- 多任务测试
- 取消和重启测试
- 进程退出测试
- Node-API 版本测试（仅 Node-API 后端）
- 产物摘要测试

## 阶段 3 · 宿主 NativeCoreService

### 目标

在宿主中增加通用原生核心能力，不写下载器专用逻辑。

### 改动

新增：

text
desktop/src/contracts/plugin_native_core.ts
desktop/src/main/plugin-host/native_core_service.ts
desktop/src/main/plugin-host/native_core_runner.ts
desktop/src/main/plugin-host/native_core_service.test.ts
text

扩展：

text
packages/plugin-sdk/src/native_core.ts
packages/plugin-sdk/src/runtime.ts
packages/plugin-sdk/src/index.ts
desktop/src/contracts/plugin_host.ts
desktop/src/main/plugin-host/manifest_resolver.ts
desktop/src/main/plugin-host/permission_matrix.ts
desktop/src/main/plugin-host/permission_manager.ts
desktop/src/main/plugin-host/ipc.ts
desktop/src/main/plugin-host/execution/admission.ts
desktop/src/main/plugin-host/lifecycle_manager.ts
desktop/src/main/plugin-host/index.ts
desktop/src/main/plugin-host/runtime_router.ts
text

宿主负责：

- 解析和校验 nativeCore
- 检查平台和 Node-API 版本
- 校验真实路径和摘要
- 取得 native.execute 批准
- 为每个插件和工作区维护一个进程
- 绑定 ExecutionRegistry
- 检查权限和 grant revision
- 转发请求和事件
- 处理中断、超时、退出和重启
- 接入进程指标和审计
- 清理旧进程和旧上下文

宿主不负责：

- 解析下载 URL
- 命名下载文件
- 计算下载分段
- 了解下载器业务方法语义
- 为下载器增加专用 IPC

### 验收

- 普通 Web 插件回归
- native-ui 插件回归
- nativeCore 无权限拒绝
- 错误摘要拒绝
- 错误平台拒绝
- 错误方法拒绝
- 撤权后旧请求拒绝
- 子进程崩溃后页面继续工作
- 更新和卸载没有进程残留
- 工作区切换没有事件串接

## 阶段 4 · Web 下载器页面

### 目标

把 Slint 页面迁移为 Remote UI Vue 页面。

### 建议目录

text
examples/download-manager/
├── guyantools.plugin.json
├── package.json
├── src/worker.ts
├── src/api/download_api.ts
├── src/ui/main.ts
├── src/ui/App.vue
└── native/
└── win32-x64-msvc/
└── download-core.exe
text

Rust 源码、runner、Cargo manifest 和 Web 页面统一位于 examples/download-manager。其他插件如果需要 Node-API，可以在各自 example 内增加对应 binding。

页面组件：

- URL 批量输入
- 保存目录选择
- 并发数、连接数和限速设置
- 任务列表
- 当前速度和进度
- 暂停、继续、取消
- 重试
- 错误详情
- SHA-256 目标值
- 空队列、恢复中和核心异常状态

Vue 组件只调用 download_api.ts。它负责 nativeCore 调用、返回值校验、事件订阅、任务状态转换、进度节流、重试和错误文案。

Vue 页面不直接访问 Electron、Node、文件系统、ipcRenderer、Rust 模块路径或宿主数据库。

## 阶段 5 · 下载器切换

1. 新 Web 插件使用本地开发 channel 验证
2. 使用同一 Rust 核心 crate 对比旧 Slint 行为
3. 使用 HTTP Range fixture 完成回归
4. 在主窗口完成 Remote UI 验收
5. 通过真实包安装和卸载验收
6. 将正式 manifest 切换到 worker + nativeCore
7. 迁移旧版本 storage.self 队列
8. 旧版本运行中的原生窗口先完成退出
9. 删除 Slint 页面、原生 UI manifest 和旧窗口适配
10. 保留 examples/download-manager/native 和可选的 Node-API binding

### 兼容策略

- 插件 ID 不变
- 数据 key 保持 downloads.v1
- 状态字段保持兼容
- 旧版运行中的任务不自动恢复为下载中
- 旧版任务统一恢复为暂停
- .part 文件继续可续传
- Web 版首启读取旧队列并校验
- 新版失败时保留队列和临时文件，不删除用户数据

## 阶段 6 · 内存和性能验收

每个场景至少运行 10 轮，记录：

- 原生核心启动时间
- ready 握手时间
- private bytes
- working set
- CPU
- 当前任务数
- 活跃连接数
- 事件队列长度
- 下载吞吐
- 取消释放时间
- 进程退出时间

场景：

1. 页面打开但不启动核心
2. 核心启动后无任务
3. 一个任务和一个连接
4. 6 个任务和 16 个连接
5. 200 个排队任务
6. 512 MiB 本地 Range fixture
7. 失败重试
8. 暂停继续
9. 取消
10. 核心异常退出后重启
11. 工作区切换
12. 插件禁用和卸载

阶段 B 目标：

- 冷启动中位数 ≤ 100 ms
- 已启动控制调用 P95 ≤ 5 ms
- 空闲核心 private bytes ≤ 90 MiB
- 空闲核心 working set ≤ 160 MiB
- 6 任务压力 private bytes ≤ 160 MiB
- 6 任务压力 working set ≤ 256 MiB
- 30 分钟运行没有持续单调增长
- 取消后 10 秒内释放请求、文件和任务
- 卸载后进程数量为 0
- 进度事件没有持续增长的待发送队列

## 阶段 7 · 发布和跨平台

第一版只发布 win32-x64-msvc。下载器默认打包 download-core.exe。需要高频库调用的插件可以打包 download-core.node。后续再增加 win32-arm64-msvc、darwin-x64、darwin-arm64、linux-x64-gnu 和 linux-arm64-gnu。

每个平台必须单独验证 Node-API、CRT 或 libc、动态库、代码签名、ASAR 外部路径、安装升级卸载、原生进程退出和文件锁释放。

## 风险和回退

### 风险

- 原生核心仍然具有当前用户权限
- Node-API 模块可能带来外部动态库冲突
- 下载任务直接使用 Rust 网络栈，宿主无法逐请求限制所有 native code 的网络行为
- 长任务事件可能造成 Worker 和 Remote UI 积压
- 原生进程内存基线高于一次性 CLI
- 多平台产物会增加发布矩阵

### 回退

- 低频转换保留 bundledProcesses + process.execute
- 原生核心启动失败时页面显示错误，不自动退回未知 EXE
- 下载器迁移失败时保留旧 native-ui 包和队列数据
- 只有完整通过功能、生命周期、安全和内存验收后才移除旧下载器 UI

## 执行记录

2026-12-22 已完成第一轮可运行实现。

| 范围 | 状态 | 证据 |
| --- | --- | --- |
| 删除 native-hybrid 正式契约和旧测试 | 已完成 | 生产代码、SDK、CLI 和脚本不再保留该运行时分支。旧包由 manifest test 明确拒绝 |
| nativeCore SDK 类型和权限 | 已完成 | packages/plugin-sdk/src/native_core.ts、native.execute 权限、SDK tests 3 passed |
| 宿主 NativeCoreService | 已完成 | 复用现有 named pipe、握手、代次、消息大小限制和 utility child 监督。native core service tests passed |
| 下载 Rust runner | 已完成 | examples/download-manager/native/src/runner.rs，cargo check 和 release build passed |
| Web 下载器 staging 插件 | 已完成 | examples/download-manager，Remote UI 页面、Worker、native runner build helper 和 manifest validation passed |
| 原生核心真实握手和调用 | 已完成 | Windows x64 smoke test 返回 download.queue.get 空队列 |
| sidecar 内存基线和队列增长 | 已完成 | 5 轮测量。空闲 working set 11,140–11,192 KiB，200 个排队任务 11,864–11,936 KiB，见 docs/superpowers/benchmarks/2026-12-22-download-manager-sidecar-memory.md |
| sidecar 并发 HTTP 内存 | 已完成 | 5 轮启动 6 个 HTTP 任务。working set 16,160–17,280 KiB，相对空闲增加 4,956–6,036 KiB。Range fixture 压力仍待补充 |
| 公共宿主存储抽象 | 已完成 | NativeCore runner 通过 runtime.host.storage.get/set 持久化 download.queue.v1，宿主按插件 ID 执行所有权检查。重启恢复 smoke test 已通过 |
| 下载器正式插件切换 | 已完成 | Web manifest 使用正式 ID guyantools.download-manager，旧 native-ui manifest 已移除。Rust 目录保留为核心源码和 runner 工程 |
| 正式安装审批、市场签名和多平台产物 | 未完成 | 进入后续阶段 |

正式插件现在使用 guyantools.download-manager。旧 native-ui manifest 已移除，旧 Rust UI 源码暂时保留作为迁移参考。storage.self 使用 download.queue.v1，.part 文件和任务 ID 保持兼容。
