# Windows 原生录屏验证记录

2026-12-31 · [详细设计](../specs/2026-12-31-native-screen-recording-design.md) · [实施计划](../plans/2026-12-31-native-screen-recording-implementation.md)

## 验证边界

在 Windows 10.0.26300、Rust 1.100、pnpm 10.33.0、Electron 45.7.0 的工作区运行。Rust 和 Vite 产物使用独立目录，未覆盖已安装的程序、开发资源、历史构建或用户数据。验证分为媒体核心、真实 Win32/Slint 窗口、宿主通信、文件处理和 Electron 回放几部分。只将合成输入及测试程序自己的窗口写入样片。桌面捕获测试只在内存中核对受控矩形的颜色。

## 结果概览

| 模块 | 实际结果 |
| --- | --- |
| 共享契约 | 9 项 Rust 测试通过，含驼峰命名、完成消息无源路径、停止 ID 和不完整授权 |
| 原生截图 | 常规 50 项通过。12 项需显式启用，其中 8 项录屏测试均已单独运行，另 4 项为原有 OCR 和共享帧专项测试 |
| 主进程 | 截图、契约、原生 runtime 和原生窗口 55 项通过，14 项默认跳过。另启用截图预热并验证真实二进制，未启用其余 13 项可选用例 |
| 录屏运行时 | 用独立 release 二进制启动真实宿主管道。记录不存在时停止返回 false，不完整的打开授权被拒。隐藏超过 31 秒后同一 PID 仍响应 |
| 回放 | preload 和 Vue 共 3 项通过。Electron 实际播放、定位、保存和关闭清理另做验证 |
| 构建和静态分析 | Rust release、桌面 TypeScript、Vite main、preload-recording 和完整 renderer 均成功。新增录屏模块的 Rustfmt、Prettier、Clippy 与聚焦 Oxlint 检查通过 |

### 选区与交互

![Slint 浅色设置、录制中状态和深色窄屏布局，内容为测试数据](../benchmarks/2026-12-31-native-screen-recording/toolbar.png)

- 选区和宿主授权分两次校验。覆盖过期 assetId、伪造第二份矩形和路径、重复打开、打开中取消、原生代次改变、过期录制 ID、重复终态和显示器缩放、旋转、移除监听的释放。
- 上游坐标可为负。针对 DIP 取整多出 1～2 像素的边缘，用物理显示器与授权矩形的交集。对 180° 旋转单独比较方向。实际不同 DPI 和旋转设备的覆盖情况见文末。
- Slint 软件渲染和真实指针事件覆盖明暗主题、706 / 440 / 360 逻辑像素宽度、设备和质量设置、选区与窗口选择、显示鼠标、恢复、开始、暂停、继续、结束和错误重试。检查展开后标题栏与内容的位置、窄屏读数和按钮可达性。
- 真实 Winit 测试在程序自己的纯色窗口上叠加受保护的工具栏和点击穿透边框。DXGI、GDI、WGC 各自命中全部 115,200 个目标像素。DXGI 和 WGC 在暂停后重建采集，仍命中相同像素。GDI 在 WGC 启动前测量，排除系统绘制的窗口采集提示边缘。
- 真实 Slint 窗口配合合成截图背景，驱动选区、资产回复、错误授权拒绝、正确授权、窗口录制、暂停、恢复、结束及完成回执。测试完成时得到 640 × 360 的 MP4，时长约 1.8 秒。该试验模拟宿主资产回复，原生运行时通信另测。
- GPU 颜色边界测试使用蓝色背景、1279 × 719 的绿色选区，起点为 (233, 101)。编码尺寸 1280 × 720。解码首帧及第 90 帧，蓝色外圈像素计数均为 0，绿色有效边缘仍在，新增行列只有对齐填充。

### 编码与声音

| 项目 | 结果 |
| --- | --- |
| 硬件编码 | NVIDIA GeForce RTX 5070 上的 NVIDIA H.264 Encoder MFT 实际输出 H.264。通过适配器 LUID 筛选和 D3D11 输入探测 |
| 其他设备 | 系统也列出 AMDh264Encoder。本机初始化返回 0x8007000E。已验证选择其他可用路径，未把枚举计为 AMD 编码成功 |
| CPU 编码 | Windows 软件 H.264 真实出帧。硬件与 CPU 均写出无声和带 AAC 的 4 秒 1280 × 720、30 FPS 视频，解码各 120 帧 |
| 选择失败 | 指定不存在的硬件编码器时返回错误且不生成文件。自动模式和强制 CPU 模式均实际运行 |
| 音源选择 | 静音文件仅有视频轨。单路 440 Hz、单路 880 Hz、双路混合各生成一条 48 kHz 双声道 AAC。解码 0.15 秒及 1.05 秒附近的样本，混音的两路幅度比均为 1.50，单路未混入另一频率 |
| 暂停与停止 | 24 FPS，暂停 0.5 秒后恢复并在第二次暂停时结束。4 份样片有效时长约 1.9 秒，混音样片音画时长差约 4.3 ms。清空队列、饱和限幅、静音间隙和落后帧跳过另有单测 |
| WASAPI | 本机回环、指定麦克风端点能初始化为目标格式，无效端点被拒。没有启动真实音频设备的内容采集 |
| 多次启停 | 同进程 10 次交替自动与 CPU 编码，15 FPS，覆盖 AAC 128 / 192 / 256 kbps。每次释放后句柄读数均为 366，测试适配器两类视频内存均回到 0。进程私有内存首尾分别约 152.9、148.9 MiB |

### 帧率和内存

合成测试在 GPU 上准备动态输入，实际通过选区复制、D3D11 转换、硬件编码及 MP4 写盘。内存取 Windows 进程 PrivateUsage 与 WorkingSetSize，显存取测试适配器 DXGI 的本地和非本地段。下面是媒体测试进程读数，未包含完整桌面、实际采集服务和所有常驻窗口。帧数取封装结果，跳帧为调度器未提交的过期时间槽。

| 输入和输出 | 持续时间 | 视频帧 | 跳过 | 文件字节 |
| --- | ---: | ---: | ---: | ---: |
| 2560 × 1440 → 1080p30 无声 | 1800.100 秒 | 53,989 | 16 | 122,084,808 |
| 2560 × 1440 → 1080p60 双路混音，暂停 2 秒 | 1800.017 秒 | 107,989 | 13 | 318,536,285 |
| 2560 × 1440 → 1080p60 无声 | 60.200 秒 | 3,608 | 4 | 8,740,006 |
| 3840 × 2160 → 640 × 360，30 FPS 无声 | 约 30 秒 | 901 | 0 | 429,752 |

1080p30 无声测试的内存明细如下。单位为 MiB，最后一列为句柄个数。

| 采样时刻 | 私有内存 | 工作集 | 本地显存 | 非本地显存 | 句柄 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 启动前 | 3.2 | 14.9 | 0 | 0 | 231 |
| 1 秒 | 150.0 | 94.7 | 47.4 | 25.4 | 686 |
| 60 秒 | 142.2 | 94.2 | 47.4 | 25.4 | 690 |
| 5 分钟 | 143.8 | 96.5 | 47.4 | 11.0 | 682 |
| 15 分钟 | 143.7 | 96.5 | 47.4 | 10.9 | 674 |
| 30 分钟 | 143.7 | 78.8 | 47.3 | 10.9 | 672 |
| 停止后 1 秒 | 95.3 | 43.3 | 0 | 0 | 359 |

第 60 秒相对基线约增加 139.0 MiB 私有内存。5 分钟到 30 分钟没有随文件体积线性上涨。媒体设备释放后进程还保留一部分内存，不能据此归因为某个驱动或断言绝对无泄漏。此前 Web VP9 的两个进程在第 60 秒增加约 471.7 MiB，Web H.264 对照约 308.3 MiB。两类试验的输入生成器、进程边界、目标码率和编码器不同，只作量级参考。无声长片已用 FFmpeg 全片解码并检查 MP4 的时间、尺寸、流和视频包数量。

第二轮使用 release 配置，1080p60 加 48 kHz 双路合成音。活动时间第 900 秒暂停 2 秒后继续。视频 1800.016667 秒、AAC 1800.042667 秒，起点都为 0，轨道长度差 26 ms。107,989 个视频包和 84,377 个音频包的显示时间戳均严格递增。平均 59.99 FPS，最大视频包时间间隔 100 ms，音频约 21.334 ms。两秒暂停没有进入成品。分别取 0.30、899.50、900.25 和 1798.50 秒起的 250 ms 音频，440 Hz 和 880 Hz 两个分量均在，幅度比都约为 1.50。以上校验时间线和混音连续性，不能代替真实设备的端到端声画延迟测量。

| 混音采样时刻 | 私有内存 MiB | 工作集 MiB | 本地显存 MiB | 非本地显存 MiB | 句柄 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 启动前 | 3.2 | 14.6 | 0 | 0 | 237 |
| 1 秒 | 159.6 | 99.8 | 47.4 | 25.4 | 714 |
| 60 秒 | 151.3 | 100.7 | 47.4 | 25.4 | 713 |
| 5 分钟 | 152.7 | 102.3 | 47.4 | 11.0 | 713 |
| 15 分钟 | 152.6 | 102.3 | 47.4 | 10.9 | 709 |
| 30 分钟 | 153.0 | 84.7 | 47.3 | 10.9 | 707 |
| 停止后 1 秒 | 93.9 | 42.9 | 0 | 0 | 365 |

[两轮长测采样 CSV](../benchmarks/2026-12-31-native-screen-recording/metrics.csv) 保留启动前、预热、按分钟采样、封装完成与停止后读数。采样秒数向下取整，最终帧数以 end 行为准，包含编码器排空时写出的帧。settled 行只统计释放后的进程资源。两轮文件都通过全片解码。

### 回放、磁盘与恢复

1. 用项目 Vite 构建的页面及 preload、实际 Electron 进程和隔离测试目录验证。打开录制授权后 BrowserWindow 数量仍为 0，完成后为 1。验证跳转到约 74% 进度继续播放、点击页面保存按钮、关闭后回收临时源。保存对话框由测试替身返回隔离目录，未在用户目录弹出另存为框。30 分钟样片另测定位至第 22 分钟，保存的副本与源文件逐字节相同。
2. 把 244,027 字节的音视频样片截断尾部。恢复只提供到 219,478 字节的最后完整片段，读回 108 帧 H.264 及 170 帧 AAC，回放可定位，可另存为。另用 318,536,285 字节的混音长片验证真实保存按钮，结果和源文件逐字节一致。
3. 强制结束独立合成测试进程，未调用正常 Finalize。恢复 960 × 540、24 FPS 的 856 帧，约 35.67 秒。重新授权后从恢复入口读取，实际回放页显示恢复通知，跳转、保存和关闭成功。
4. 文件测试覆盖 Range、HEAD、416、拒绝非读取方法、硬链接和目录联接、损坏的首段、保存时关闭、拒绝重复写入、拒绝指定临时源路径、回放渲染失败保留恢复文件、保存权限在对话框期间撤销。低于 512 MiB 预警和低于 96 MiB 停止通过纯逻辑边界测试，没有填满真实磁盘。

## 复现

在仓库根目录运行。带忽略标记的测试会使用 Windows GPU、系统组件或受控窗口，需在 Windows 交互会话逐条执行。尤其两个 Winit 测试需要不同的测试进程。媒体验证会在临时目录生成随机文件，可设置 `GUYANTOOLS_RECORDING_TEST_DIR` 为现有的独立输出目录。

```text
cargo test --manifest-path native_apps/crates/native-screenshot-contract/Cargo.toml
cargo test --manifest-path native_apps/apps/screenshot-native/Cargo.toml
cargo test --manifest-path native_apps/apps/screenshot-native/Cargo.toml recording::tests::system_encoders -- --ignored --nocapture
cargo test --manifest-path native_apps/apps/screenshot-native/Cargo.toml recording::tests::gpu_crop_and_encode -- --ignored --nocapture
cargo test --manifest-path native_apps/apps/screenshot-native/Cargo.toml recording::tests::audio_and_pause -- --ignored --nocapture
cargo test --manifest-path native_apps/apps/screenshot-native/Cargo.toml recording::tests::repeated_sessions -- --ignored --nocapture
cargo test --manifest-path native_apps/apps/screenshot-native/Cargo.toml recording::audio::tests::endpoint_formats -- --ignored --nocapture
cargo test --manifest-path native_apps/apps/screenshot-native/Cargo.toml controlled_window_and_desktop -- --ignored --nocapture
cargo test --manifest-path native_apps/apps/screenshot-native/Cargo.toml overlay_handoff_to_mp4 -- --ignored --nocapture
cargo test --release --manifest-path native_apps/apps/screenshot-native/Cargo.toml recording::tests::realtime -- --ignored --nocapture
pnpm --dir desktop exec vitest run --config vite.main.config.mts src/main/screenshot src/contracts/native_screenshot.test.ts src/main/native-runtime src/main/plugin-host/native_windows.test.ts
pnpm --dir desktop exec vitest run --config vite.renderer.config.mts src/windows/screen-recording
pnpm --dir packages/typecheck exec tsc --noEmit --incremental false -p ../../desktop/tsconfig.check.json
```

- `GUYANTOOLS_RECORDING_SECONDS` 控制实际活动秒数，长测设置 1800。`GUYANTOOLS_RECORDING_FPS` 可设为 15、24、30、60。`GUYANTOOLS_RECORDING_WIDTH` 采用 1920 或 640，后者使用 4K 输入。设置 `GUYANTOOLS_RECORDING_MIX=1` 可添加两路测试音和一次两秒暂停。
- `GUYANTOOLS_SCREENSHOT_TEST_FRAMES` 指向现有输出目录时，常规 Slint 测试写出各状态的 PPM 与拼接的 `toolbar.png`。原生管道集成测试使用 `GUYANTOOLS_TEST_SCREENSHOT_PREWARM=1` 并将 `GUYANTOOLS_TEST_SCREENSHOT_ROOT` 指向带有 `bin/screenshot-native.exe` 的独立目录。
- 使用 `ffprobe -v error -count_frames -show_streams -show_format <样片.mp4>` 检查输出。用 `ffmpeg -nostdin -v error -xerror -i <样片.mp4> -f null -` 进行完整解码。FFmpeg 仅用于外部检查。

## 未覆盖场景和诊断

没有读取私人桌面内容作为样片，没有录制真实麦克风或系统播放内容。未在 Intel 硬件、物理拔出显示器、旋转屏、设备热拔插或磁盘耗尽环境做完整人工验收。未覆盖整机安装包升级。发生在首个完整片段之前的中断可能没有可恢复内容。

Clippy 的提示位于现有 capture、pin、pin_menu、Control 枚举和截图分支，录屏目录已无 Clippy 提示。Oxlint 在主进程入口报告已有的 systemPlugins 未使用。Vite 提示既有动态导入及大体积产物。这些诊断未阻断本次构建。
