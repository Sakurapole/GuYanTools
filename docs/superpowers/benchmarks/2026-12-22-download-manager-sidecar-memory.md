# 下载器 Rust sidecar 内存测量

2026-12-22 · Windows x64 · Rust release runner · Electron native runtime protocol

## 测量对象

测量的是：

`examples/download-manager/native/win32-x64-msvc/download-runner.exe`

它由：

`examples/download-manager/native/src/runner.rs`

编译生成，复用现有下载器的 `http.rs`、`model.rs` 和 `names.rs`。通过 GuYanTools 已有的 `LocalEndpoint` 完成 handshake，再调用 `download.queue.get` 和 `download.task.add`。

内存读取使用 Windows `tasklist /FO CSV` 的 working set 字段。

## 结果

| 场景 | 5 次样本范围 | 中位数 |
| --- | ---: | ---: |
| handshake 完成后空闲 | 11,140–11,192 KiB | 约 10.9 MiB |
| 200 个排队任务 | 11,864–11,936 KiB | 约 11.6 MiB |
| 200 个任务相对增量 | 612–760 KiB | 约 0.7 MiB |
| 6 个并发 HTTP 任务 | 16,160–17,280 KiB | 约 16.6 MiB |
| 6 个任务相对空闲增量 | 4,956–6,036 KiB | 约 5.3 MiB |

样本：

```json
[
  { "readyKiB": 11148, "queued200KiB": 11760, "deltaKiB": 612 },
  { "readyKiB": 11152, "queued200KiB": 11900, "deltaKiB": 748 },
  { "readyKiB": 11152, "queued200KiB": 11864, "deltaKiB": 712 },
  { "readyKiB": 11192, "queued200KiB": 11936, "deltaKiB": 744 },
  { "readyKiB": 11168, "queued200KiB": 11928, "deltaKiB": 760 }
]
```

## 解释

这组数据覆盖：

- Rust runtime 启动
- runtime-sdk handshake
- named pipe 连接
- 空队列
- 200 个任务元数据
- 队列序列化和宿主请求响应

没有覆盖：

- 活跃 HTTP 下载
- 6 个任务和 16 个 Range 连接
- TLS 连接缓存
- 大文件写入
- 失败重试
- 长时间运行
- Remote UI 主窗口增量

所以 10.9 MiB 是 sidecar 基线，不是完整下载压力上限。

当前结果说明纯 Rust sidecar 明显低于之前 Node-API utilityProcess 的基线：

- Node-API utilityProcess working set 中位数约 128.95 MiB
- Rust sidecar 空闲 working set 中位数约 10.9 MiB
- Rust sidecar 200 个队列任务后约 11.6 MiB

这轮还使用了公开的 httpbin 1 MiB bytes endpoint 启动 6 个并发任务。它不是本地 Range fixture，因此只代表 6 条 HTTP 流的内存成本，不代表 Range 分段压力。

下一轮应使用本地 Range fixture 测量：

- 1 个任务、1 个连接
- 6 个并发任务
- 6 个任务、每任务 16 个连接
- 512 MiB 文件
- 暂停和继续
- 取消后 10 秒
- 30 分钟持续下载

当前 sidecar 的持久化已经使用公共宿主抽象：

`runtime.host.storage.get`

`runtime.host.storage.set`

插件 ID 仍然是存储所有权边界，runner 不直接访问宿主数据库。

另外完成了一次重启恢复 smoke test。第一进程添加一个任务并通过 `runtime.host.storage.set` 保存，第二进程通过 `runtime.host.storage.get` 恢复，`download.queue.get` 返回原任务 URL。这个测试没有直接让 runner 访问 SQLite。


