# 安卓工具箱 Windows 投屏验证记录

2027-01-01，本地时间。对应[功能和连接说明](../specs/2027-01-01-android-windows-mirroring.md)以及[实体设备矩阵](2026-08-28-android-toolbox-device-matrix.md)。

## 测试环境和边界

Windows x64，Android Platform-Tools 37.0.1，scrcpy 4.1，SDL Direct3D 11。新建隔离的 Android 16 / API 36 x86_64 模拟器，显示尺寸 1080 × 2400，标称刷新率 60 Hz。设备报告的 H.264 和 VP8 编码器均为软件实现。测试没有连接实体手机，没有修改已有的 AVD。

| 链路 | 实际验证 |
| --- | --- |
| 工具链 | 在空的临时目录用应用下载器获取两个固定归档，校验 SHA-256、暂存区执行版本检查、安装、并发请求合并和进度完成顺序。缺少独立 UHID 服务时仍能投屏。一次重复下载比较中，进度通知从 2413 次降到 15 次，次数随网络速度变化 |
| 设备和投屏 | 真实 Vue 页面、preload、IPC 和主进程服务装入隔离的 Electron 窗口。通过独立 ADB 服务器读取系统版本、选中 TCP 设备、启动 scrcpy、接收实际尺寸与帧率、停止和断开。测试仅为 scrcpy 额外指定窗口位置、大小和测试标题 |
| 无线调试 | 在模拟器的系统页面开启无线调试并生成一次性配对码。通过两条仅供测试的本机端口转发访问配对及连接端口，调用主进程设备服务，ADB 从 stdin 完成配对并以已授权状态建立 TLS 连接，投屏后收到 12 个统计样本。实际地址校验与页面表单另由 IPC 测试和浏览器验证 |
| 会话恢复 | 同一次设备连接中，首次极速投屏先检查编码器、选中 VP8，第二次直接启动。一次对照里点击到首次报告纹理分别约 1000 ms 和 705 ms。强制断开测试 TCP 连接后收到 `device-disconnected`，无活动会话遗留。另测在纯音频会话中销毁主窗口，进程正常退出 |
| 无缝键鼠 | Windows 端采用合成输入，运行真实的主进程路由、ADB 与 x86_64 UHID 服务。Android 系统识别到虚拟键鼠，测试应用确认收到来自 GuYanTools 键盘的 Shift+B，停止后路由返回 Windows 并解除阻塞。未操作用户实际的全局键鼠钩子 |
| 页面 | Playwright 使用测试数据检查 1440 × 900、980 × 640、670 × 620、390 × 660 等窗口，覆盖浅色、深色、亚克力、液态玻璃、空列表、缺少工具链、未授权、无线配对与直接连接、质量切换、高级设置、停止投屏以及各工具页签 |

## 渲染帧率和画面时间测量

在同机模拟器上，连续滚动的测试内容每帧绘制一个移动标记和可从画面读回的 Android 单调时钟时间。Windows 通过只连接到测试程序的 ADB 转发对时，每 20 个读数取 25 次往返中用时最短的一次来估算时钟差。各次用于校准的往返时间最大为 1.27 ms。Windows 每次读取 scrcpy 测试窗口后，用读取结束时刻减去画面上的绘制时刻。这一差值包括编码、传输、显示排队和窗口读取本身。它不包括实体屏幕扫描、触摸采样或实际 Wi-Fi 环境。

每组执行 3 轮，每轮 15 秒，交换顺序，统一使用 4 Mbps、零额外视频缓冲、默认音频、UHID 键鼠、关闭 mipmap。累计 2888 个有效画面读数。平均 fps 取 scrcpy 上报的 42 个每秒统计值。P50 和 P95 取每组所有有效画面读数合并后的中位数和第 95 百分位。窗口读取耗时的各轮 P95 最多约 7.5 ms。帧率上限是编码请求，不能推断屏幕实时刷新率。

| 最长边 | 帧率上限 | 编码 | 实测平均 fps | P50 毫秒 | P95 毫秒 | 读数 |
| ---: | ---: | --- | ---: | ---: | ---: | ---: |
| 960 | 120 | VP8，极速自动选择结果 | 56.98 | 62.49 | 88.96 | 481 |
| 960 | 120 | H.264 | 55.67 | 211.49 | 394.52 | 481 |
| 960 | 120 | H.264，试验性优先级和延迟参数 | 56.62 | 158.91 | 353.52 | 483 |
| 720 | 120 | H.264，额外对照 | 57.48 | 79.30 | 184.83 | 483 |
| 1280 | 60 | H.264，流畅默认值 | 43.79 | 315.93 | 574.54 | 481 |
| 1280 | 120 | VP8，固定 4 Mbps 对照 | 58.74 | 65.21 | 87.33 | 479 |

三轮 960 px VP8 的中位数分别为 62.72、63.66、61.53 ms。同尺寸 H.264 的中位数分别为 133.12、199.13、271.58 ms。H.264 编码器优先级提示的效果不稳定，未纳入产品参数。720 px 和 1280 px / 120 fps / 4 Mbps 用于控制变量，不是额外的产品预设。独立的 Electron 回环 TCP 测试使用产品极速档，14 个样本均值为 55.5 fps，scrcpy 报告显示端跳帧为 0。

硬件编码、无线网络和温控均可显著改变结果。产品只在明确报告纯软件 H.264 且支持 VP8 时自动切换编码。不能据此预测硬件 H.264 手机的表现。

## 回归检查

从仓库根目录使用 pnpm 10.33.0。主进程和插件侧 95 项、页面 21 项测试通过。工具箱和无缝键鼠的两项静态门禁、定向 ESLint、Prettier 与 rustfmt 检查通过。Oxlint 指出主进程入口已有的 `systemPlugins` 字段未使用。

```text
pnpm --dir desktop run test:android-tools
pnpm --dir desktop exec vitest run --config vite.renderer.config.mts src/windows/main/pages/AndroidTools
pnpm --dir desktop run verify:android-tools
pnpm --dir desktop run verify:android-input
pnpm --dir desktop exec eslint --ext .ts,.vue src/contracts/android-tools.ts src/main/android-tools src/windows/main/pages/AndroidTools
```

- 另用 `desktop/tsconfig.check.json` 执行桌面 TypeScript 检查，增量数据写入临时目录。用 `vue-tsc` 定向检查 AndroidTools 页面、组件和相关类型。
- 按仓库 `BUILDER_ELECTRON=true` 的 Vite 主进程、preload 和 renderer 配置构建，输出及缓存使用独立目录。构建提示快捷键模块同时采用静态和动态导入，部分包大于 500 kB。未制作发行安装包。
- 使用隔离 target 执行 `cargo test --manifest-path multi_platform_core/Cargo.toml --locked --features napi --lib bindings::windows_input`。3 项通过。独立测试进程记录了缺少 Node-API 宿主符号的提示。另行构建原生模块并在 Node 中加载，验证 5 个 Windows 输入导出。Rust 构建有既有的 vendored russh 未使用导入警告。
- Android UHID 使用 CMake 运行 Windows Debug 的 CTest 协议测试，并用 NDK 28.2 构建 Android 29 目标的 ARM64 与 x86_64 服务。测试产物独立保存，没有覆盖原有原生资源。

本机验证附件在忽略目录 `output/playwright/android-tools-20270101/`。其中 `stitch.png` 为设计稿，`desktop.png`、`dark.png` 和 `compact.png` 为浏览器测试数据页面，`electron-live.png` 为真实 Electron 投屏会话，`scrcpy-window.png` 为独立窗口读取的模拟器画面。`measurements.csv` 和 `samples.json` 分别记录 18 轮对照的汇总与原始样本。

## 仍需实体设备验证

USB 数据线及驱动、真实路由器无线抖动、硬件编码器和高刷手机的持续负载、音频质量、真实 Windows 快捷键与光标跨屏、OTG 独占 USB 及 Fastboot 实机重启仍在设备矩阵中待测。测试期间没有对实体设备执行重启、刷写、解锁操作。
