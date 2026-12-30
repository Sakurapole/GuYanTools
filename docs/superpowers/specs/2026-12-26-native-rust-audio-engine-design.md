# 原生 Rust 实时音频处理与播放引擎规格

- **日期**：2026-12-26
- **状态**：设计草案（已按最新范围修订：新增完整音频效果器，本期移除频谱分析/FFT）
- **适用范围**：`multi_platform_core`（Rust 核心 + N-API）、`desktop/` Electron 主进程 / Preload / 主窗口音乐页；预留 `mobile/` Flutter 复用边界
- **技术基线**：`Symphonia` + `CPAL` + `Rubato` + 纯 Rust 实时音频效果器（可选 `souvlaki` 对接系统媒体控件）
- **相关文档**：[MUSIC_ARCHITECTURE.md](../../desktop/music/MUSIC_ARCHITECTURE.md)、[IMPLEMENTATION_PLAN.md](../../desktop/music/IMPLEMENTATION_PLAN.md)

## 1. 决策摘要

在现有跨端 Rust 核心 `multi_platform_core` 中新增平台无关的实时音频引擎模块（`src/audio/`），通过新增 `NativePlaybackOutput` 实现桌面端既有的 `PlaybackOutput` 接口（定义于 `desktop/src/main/plugin-host/services/playback_output.ts`），作为 `PlaybackService` 的默认原生音频后端。

- **零破坏接入**：`PlaybackService` 的焦点仲裁、15s watchdog、状态序号（`sourceRevision` / `sequence`）、权限复检与租约撤权逻辑保持不变。
- **完整音频效果器**：原生与前端同步交付「音频效果器」，包含总开关、8 组预设与重置、10 段频段增益（PEQ）以及在频段之后处理的 3×3 九项实时效果链（低频截止、高频截止、饱和失真、比特降质、抖晃、黑胶噪声、立体声宽度、空间混响、动态压缩）。
- **本期不做频谱分析/FFT**：由于视觉器将在后续完全重写，本期不引入 FFT 依赖、不实现频谱分析线程与分析帧回调，仅在 DSP 末级预留轻量内部扩展位。
- **保留回退路径**：一期保留 `SharedPlaybackOutput`（隐藏 `WebContentsView`）作为故障自动降级和用户配置切换的回退后端。
- **单一安全事实来源**：Rust 层不接收上游 URL、Cookie、Token 或未校验的本地绝对路径；所有音频字节继续由主进程 `AuthorizedAudio`（`desktop/src/main/plugin-host/services/playback_source.ts`）按块校验并提供。

## 2. 背景、目标与非目标

### 2.1 现有 `SharedPlaybackOutput` 瓶颈

1. **进程内存开销高**：播放任意音频需常驻一个独立隐藏 `WebContentsView` Chromium 渲染进程（约 50~120 MB）。
2. **解码与采样率受限**：绑定 Electron 内置 Chromium 编解码裁剪范围，无法掌控设备采样率跟随或高保真输出。
3. **缺少实时音频效果器与无缝切歌**：音频图硬编码为 `Audio -> AnalyserNode -> GainNode -> destination`，缺少 ReplayGain、10 段均衡器、后置效果链、防削波限幅、Gapless 与 Crossfade。
4. **无法跨端复用**：`WebContentsView` 强绑定 Electron，`mobile/`（Flutter）无法共享播放与 DSP 处理逻辑。

### 2.2 一期目标

- 以纯 Rust 解码 + 实时 DSP + CPAL 输出替代隐藏 Chromium 播放进程，覆盖现有格式白名单（`mp3` / `flac` / `wav` / `ogg` / `oga` / `opus` / `m4a` / `aac`）。
- 完整实现 Rust 端与前端「音频效果器」（总开关平滑旁通、8 组预设与 2 个自定义槽位持久化、10 段 PEQ、9 项后置实时效果链），并支持 ReplayGain、Gapless 无缝衔接、Crossfade 交叉淡变与前瞻软限幅。
- 支持输出设备枚举与热切换、设备拔插 `device-change` 上报。
- 通过 `souvlaki` 双向同步 Windows SMTC（及 macOS Now Playing / Linux MPRIS），确保系统媒体中心、媒体键与 `native_apps/apps/lyric-island/src/player.rs` 无缝联动。
- 严格复用 `AuthorizedAudio` 安全边界与 `PlaybackService` 状态机，支持异常自动回退 `SharedPlaybackOutput`。

### 2.3 非目标

- **本期不实现频谱分析与 FFT 算法**：不采集、不计算、不推送分析帧；后续重写视觉器时另立规格设计新的特征采集通道。
- 不替代离线 FFmpeg 转码/压图/压视频服务（`desktop/src/main/plugin-host/services/media_service.ts` 与 `desktop/src/main/media/service.ts`）。
- 不支持视频播放、HLS/DASH 直播流媒体或字幕渲染。
- 一期不交付 `mobile/` Flutter 移动端 UI，仅通过 Cargo feature 保持 `src/audio/` 核心平台无关。
- 不引入 GPL/AGPL 依赖或数十 MB 的外部动态库（如 libmpv / FFmpeg DLL）。
- 一期不删除 `SharedPlaybackOutput`。

## 3. 技术选型与依赖矩阵

已通过 crates.io 检索确认以下最新版本。当前开发环境 `rustc 1.100.0` / `cargo 1.100.0`，满足 `symphonia` 0.6 MSRV `1.85.0`。

| Crate | 版本 | 许可证 | Cargo Feature 归属 | 用途与备注 |
| --- | --- | --- | --- | --- |
| `symphonia` | `0.6.1` | MPL-2.0 | 默认 / `audio` | 纯 Rust 容器解封装与 MP3/FLAC/WAV/Vorbis/AAC/ALAC/M4A 解码 |
| `symphonia-opus` | `0.1.3` | MIT / Apache-2.0 | 默认 / `audio` | 纯 Rust `#![forbid(unsafe_code)]` Opus 解码，以 `Tier::Fallback` 注册至 `CodecRegistry`，补齐 `music_session.ts` 已支持的 `.opus` |
| `cpal` | `0.18.2` | Apache-2.0 | 默认 / `audio` | 跨平台低延迟音频输出流与设备枚举（二期 Windows 独占模式可另加 `wasapi` `AudioSink`） |
| `rubato` | `5.1.1` | MIT | 默认 / `audio` | 高质量同步/异步采样率转换（同采样率零拷贝直通） |
| `rtrb` | `0.4.1` | MIT / Apache-2.0 | 默认 / `audio` | 实时安全无锁 SPSC 环形缓冲区 |
| `biquad` | `0.4.0` | MIT / Apache-2.0 | 默认 / `audio` | 10 段 PEQ 峰值滤波器及低频截止/高频截止 Butterworth 滤波器 |
| `souvlaki` | `0.9.3` | MIT | `desktop-native` | Windows SMTC / macOS Now Playing / Linux MPRIS 元数据与媒体键同步 |

> 9 项后置音频效果（高/低通滤波、饱和失真、比特降质、抖晃、黑胶噪声、立体声宽度、空间混响、动态压缩）全部采用纯 Rust 预分配缓冲实现，零额外第三方重依赖。
>
> **二期演进**：Windows WASAPI 独占模式不修改解码与 DSP 主链，仅在 `src/audio/sink/` 新增实现 `AudioSink` trait 的 `wasapi_sink.rs`（基于 `wasapi` crate）即可平滑接入。

## 4. 总体分层架构

```mermaid
flowchart TD
    subgraph Renderer["Renderer (主窗口 / 首页卡片)"]
        UI["MusicPage / MusicStage / BuiltinMusicWidget"]
        FX["MusicAudioEffectsPanel (音频效果器面板)"]
    end

    PRELOAD["Preload (window.musicApi)"]

    subgraph Main["Electron 主进程"]
        SESSION["MusicSession / MusicPlaybackController"]
        SVC["PlaybackService (焦点 / 状态机 / Watchdog)"]
        AUTH["AuthorizedAudio (playback_source.ts)"]
        FACTORY["PlaybackOutputFactory"]
        NATIVE["NativePlaybackOutput"]
        CHROME["SharedPlaybackOutput (回退后端)"]
        SMTC_READER["native_playback.ts (SMTC 读取)"]
    end

    NAPI["@guyantools/core (JsAudioEngineHost N-API)"]

    subgraph RustCore["multi_platform_core/src/audio/"]
        ENGINE["AudioEngine (双轨控制 / 状态机)"]
        PIPE["BufferedChunkMediaSource -> Symphonia -> Rubato -> rtrb"]
        DSP["10 段 PEQ + 9 项后置效果链 + 混音 + 软限幅"]
        TAP["未来视觉器特征扩展位 (本期未启用)"]
        SINK["AudioSink (CPAL / Mock)"]
        SOUVLAKI["SmtcBridge (souvlaki, desktop-native)"]
    end

    ISLAND["lyric-island (Windows SMTC 消费)"]

    UI -->|"播放控制 IPC"| PRELOAD
    FX -->|"效果器 / 预设 / 设备 IPC"| PRELOAD
    PRELOAD -->|"状态 / 队列 / DSP 配置"| UI
    PRELOAD --> SESSION
    SESSION --> SVC
    SVC --> AUTH
    SVC --> FACTORY
    FACTORY -->|"默认"| NATIVE
    FACTORY -->|"回退"| CHROME
    NATIVE <-->|"分块读 / 控制 / DSP 配置"| NAPI
    NAPI <--> ENGINE
    ENGINE --> PIPE
    PIPE --> DSP
    DSP --> SINK
    DSP -.->|"预留接口"| TAP
    ENGINE <-->|"desktop-native"| SOUVLAKI
    SOUVLAKI -.->|"OS SMTC"| SMTC_READER
    SOUVLAKI -.->|"OS SMTC"| ISLAND
```

职责边界：
- **Renderer / Preload**：纯状态订阅与控制命令发送，不持有 `<audio>` 或 `AudioContext`；新增「音频效果器」面板只负责交互展示、预设管理与节流下发参数。
- **Main Process**：保留 `MusicSession`、`MusicPlaybackController`（`MUSIC_HOST_ID = 'guyantools.music-host'`、`runtimeId = 0`）、`PlaybackService` 和 `AuthorizedAudio`；通过 `PlaybackOutputFactory` 按配置与降级状态选择 `NativePlaybackOutput` 或 `SharedPlaybackOutput`。
- **N-API (`JsAudioEngineHost`)**：沿用 `desktop/src/main/ssh/host.ts` 的 `JsSshHost` 宿主单例模式，将播放控制、事件、分块读与 DSP 配置桥接到 Rust。
- **Rust Core**：承载全部音频 I/O 缓存、解码、重采样、10 段 PEQ、9 项效果链、双轨混音、限幅与设备输出。

## 5. 实时线程模型与零阻塞音频管线

```mermaid
flowchart LR
    CTRL["控制面线程 (Command Channel)"]
    IO["I/O 预读缓存线程 (512 KiB 对齐)"]
    DEC["解码 + 重采样 + PEQ + 9 项效果链 + 混音/限幅线程"]
    RING["无锁 rtrb 环形缓冲 (Interleaved f32)"]
    RT["CPAL 实时回调线程 (RT-safe)"]
    TAP["未来视觉器 Tap (本期未启用)"]

    CTRL -->|"Start/Seek/DspParam/Close"| DEC
    CTRL -->|"Prefetch/Cancel"| IO
    IO -->|"BufferedChunkMediaSource"| DEC
    DEC -->|"Stereo f32 PCM"| RING
    RING -->|"pop"| RT
    DEC -.->|"预留旁路"| TAP
```

### 5.1 线程职责与实时铁律

1. **控制面线程**：接收 N-API 指令并转发至各工作线程；合并控制事件并向主进程发布状态。
2. **I/O 预读缓存线程**：维护 2~4 MiB 滑动分块缓存（对齐 512 KiB 块），顺序预读当前位置前方的块，Seek 命中缓存时零回源。
3. **解码 + 重采样 + DSP 生产者线程**：执行 Symphonia 解码、声道归一化、Rubato 重采样、ReplayGain、总开关控制的 10 段 PEQ 与 9 项后置效果链、双轨混音、软限幅与主音量斜坡，写入 `rtrb`。效果链全部延迟线（抖晃、混响、限幅器前瞻缓冲）在构建管线时**一次性预分配**，处理期间零堆分配。
4. **CPAL 实时音频回调线程（RT-safe 铁律）**：
   - **严禁**互斥锁、堆内存分配/释放、磁盘/网络 I/O、日志打印、panic。
   - 参数热更新全部通过无锁原子变量或预分配快照完成，系数变化做平滑插值避免爆音。
   - 缓冲欠载（underrun）时填零静音并置位原子标志，由控制面异步上报 `waiting`（配合 `PlaybackService` 15s watchdog）。
   - 开始、暂停、Seek、停止、切歌与撤权均应用 **5~15ms 线性/余弦静音斜坡**，消除 click/pop 爆音。
5. **未来视觉器扩展位**：本期不创建旁路分析线程，待后续重写视觉器时按需挂载独立无锁 PCM Tap（满时丢弃旧块，绝不阻塞播放）。

## 6. 安全模型与 `AuthorizedAudio` 跨边界协议

```mermaid
sequenceDiagram
    participant PS as PlaybackService
    participant NO as NativePlaybackOutput
    participant RS as "Rust (BufferedChunkMediaSource)"
    participant AA as AuthorizedAudio

    PS->>NO: start(audio, position, notify)
    Note over NO,RS: 仅传 trackId / mime / size / seekable / initialPosition (无 URL/Cookie)
    NO->>RS: startTrack(meta)
    loop 按需拉取或预读 (对齐 512 KiB)
        RS-->>NO: chunkRequest(requestId, trackId, start, end)
        NO->>AA: audio.check()
        alt 授权有效
            NO->>AA: audio.read(start, end)
            AA-->>NO: Uint8Array (<= 512 KiB)
            NO-->>RS: resolveChunk(requestId, bytes)
        else 租约过期 / 权限撤销
            NO-->>RS: rejectChunk(requestId, "PERMISSION_DENIED")
            NO->>NO: AbortController.abort() + closeTrack(trackId)
            NO-->>PS: notify({ type: "error", code: "PLAYBACK_OUTPUT_LOST" })
        end
    end
    PS->>NO: stream.close()
    NO->>NO: AbortController.abort()
    NO->>RS: closeTrack(trackId)
    Note over RS: 清空缓存与 rtrb, 5~15ms 静音斜坡 (< 20ms)
```

安全不变量：
- Rust 层**永不接收**原始上游 URL、Cookie、Token 或未校验的本地绝对路径。
- 延续 `playback_source.ts` 约束：单文件上限 **256 MiB**、单块上限 **512 KiB**、容器魔数与 MIME 校验仍留在主进程。
- 每次分块回源前主进程必须执行 `audio.check()`；`closeTrack` 或撤权后立即中止在途 `AbortController`，丢弃预读缓存并在 **< 20ms** 内完成静音斜坡。
- 主进程同时保留 `rejectChunk` 幂等保护，确保过期或已取消的 `requestId` 不污染新曲目。

## 7. 实时 DSP 处理链与音频效果器规格

### 7.1 信号处理顺序（全部 `Stereo f32`）

```text
声道归一化 -> Rubato 重采样 -> ReplayGain
  -> [音频效果器总开关区间 (关闭时 10ms 交叉淡变旁通)]
       10 段频段增益 (PEQ)
       -> 后置效果链 (在频段之后处理):
          1. 低频截止 (HPF)
          2. 高频截止 (LPF)
          3. 饱和失真 (Saturation)
          4. 比特降质 (Bitcrusher, 噪声门控)
          5. 抖晃 (Wow & Flutter)
          6. 黑胶噪声 (Vinyl Noise, 噪声门控)
          7. 立体声宽度 (Stereo Width M/S)
          8. 空间混响 (Reverb)
          9. 动态压缩 (Compressor)
  -> 双轨混音器 (Gapless / Crossfade)
  -> 前瞻软限幅器 (-0.5 dBFS Soft Limiter)
  -> 主音量与静音斜坡
```

> 总开关关闭时，仅旁通「10 段 PEQ + 9 项后置效果链」，ReplayGain、Gapless/Crossfade、Soft Limiter 与主音量/静音斜坡继续工作。

### 7.2 频段增益（10 段 PEQ）

- 基于 `biquad` 级联 10 个峰值滤波器（Peaking EQ）。
- 中心频率：`31 / 62 / 125 / 250 / 500 / 1k / 2k / 4k / 8k / 16k Hz`。
- 增益范围：`-12.0 dB ~ +12.0 dB`，步进 `0.5 dB`（默认全 `0 dB`），固定 Q 值（默认 `1.41`）。
- 运行期参数热更新采用目标增益平滑过渡（避免系数突变爆音）。

### 7.3 在频段之后处理的 9 项效果链

| 顺序 | 名称 | 字段名 | 参数范围 | 默认值 | 算法与 RT-safe 约束 |
| --- | --- | --- | --- | --- | --- |
| 1 | 低频截止 | `highPassHz` | `20 ~ 2000 Hz`（对数刻度） | `20`（旁通） | 二阶 Butterworth 高通 `biquad`，切频 `<= 20 Hz` 时旁通 |
| 2 | 高频截止 | `lowPassHz` | `500 ~ 20000 Hz`（对数刻度） | `20000`（旁通） | 二阶 Butterworth 低通 `biquad`，切频 `>= 20000 Hz` 时旁通 |
| 3 | 饱和失真 | `saturation` | `0 ~ 100`（`%`） | `0` | `tanh` 软削波谐波激励 + 驱动增益自动电平补偿，干湿混合 |
| 4 | 比特降质（噪声） | `bitcrush` | `0 ~ 100`（`%`） | `0` | 映射量化位深（`16 bit -> 4 bit`）与采样保持因子（`1x -> 16x`）+ 轻量抖动；**静音门控**：无音频或暂停时不输出量化底噪 |
| 5 | 抖晃 | `wowFlutter` | `0 ~ 100`（`%`） | `0` | 预分配固定环形延迟线（覆盖最大 `±15 ms`）+ 双低频正弦 LFO（Wow `~0.5 Hz` / Flutter `~6 Hz`）+ 线性/三次插值 |
| 6 | 黑胶噪声（噪声） | `vinylNoise` | `0 ~ 100`（`%`） | `0` | 纯 Rust xorshift PRNG 合成粉噪底噪 + 低概率随机爆豆脉冲 + 带通塑形；**严格门控**：仅在播放中且存在音频会话时注入，暂停/停止/静默时平滑淡出归零 |
| 7 | 立体声宽度 | `stereoWidth` | `0 ~ 200`（`%`） | `100` | Mid/Side 矩阵变换（`M = (L+R)*0.5`, `S = (L-R)*0.5*width`），`0%` 单声道、`100%` 原样、`200%` 宽声场 |
| 8 | 空间混响 | `reverb` | `0 ~ 100`（`%`） | `0` | 预分配固定延迟线 Freeverb/Schroeder 立体声混响（并行梳状 + 串联全通），参数联动干湿比、房间大小与高频阻尼 |
| 9 | 动态压缩 | `compressor` | `0 ~ 100`（`%`） | `0` | 单参数映射 RMS 包络检测、阈值（`0 -> -24 dB`）、压缩比（`1:1 -> 8:1`）、Attack/Release 与自动化妆增益 |

### 7.4 8 组预设定义与重置规则

| 预设 ID | 显示名 | 典型 EQ 曲线（10 段 dB） | 默认效果链要点 |
| --- | --- | --- | --- |
| `flat` | 水平 | `[0, 0, 0, 0, 0, 0, 0, 0, 0, 0]` | 全部默认旁通（`highPassHz: 20, lowPassHz: 20000, stereoWidth: 100`，其余 `0`） |
| `lofi` | Lo-Fi | `[2, 1.5, 1, 0, -1, -1.5, -2, -3, -4, -5]` | 低频截止 `90 Hz`、高频截止 `4.5 kHz`、饱和 `18%`、比特降质 `12%`、抖晃 `25%`、黑胶噪声 `22%`、压缩 `20%` |
| `radio` | 收音机 | `[-8, -6, -3, 1, 3, 4, 3, 0, -5, -8]` | 低频截止 `320 Hz`、高频截止 `3.4 kHz`、饱和 `22%`、立体声宽度 `30%`、压缩 `35%` |
| `hall` | 大厅 | `[2, 1.5, 0.5, 0, 0, 0, 0.5, 1, 1.5, 2]` | 立体声宽度 `125%`、空间混响 `48%`、动态压缩 `10%` |
| `vocal` | 人声 | `[-2, -1, 0, 1.5, 2.5, 3, 2.5, 1.5, 0, -1]` | 低频截止 `80 Hz`、动态压缩 `25%`、空间混响 `10%` |
| `bass-boost` | 低音增强 | `[6, 5, 3.5, 1.5, 0, 0, 0, 0.5, 1, 1]` | 饱和 `12%`、动态压缩 `15%` |
| `custom-1` | 自定义 1 | 用户独立保存（初始同 `flat`） | 用户独立保存（初始同 `flat`） |
| `custom-2` | 自定义 2 | 用户独立保存（初始同 `flat`） | 用户独立保存（初始同 `flat`） |

- 选中内置预设（前 6 项）后拖动任意参数时，若用户继续在当前槽位调整，可选择保留并高亮修改状态或提供一键重置回当前预设默认值。
- 选中 `custom-1` / `custom-2` 时，参数变动自动持久化到该自定义槽位；点击重置按钮恢复为 `flat` 默认值。

### 7.5 其余引擎级处理

- **ReplayGain 响度归一化**：对接 `desktop/src/contracts/music.ts` 既有 `MusicReplayGain`（`trackGain / albumGain / trackPeak / albumPeak`），支持 `off / track / album` + `preampDb`（`±12 dB`）+ peak 防削波。
- **双轨混音器**：
  - **Gapless**：读取容器 encoder delay / padding 与 Opus pre-skip，精确裁剪首尾静音样本，预解码下一首无缝拼帧。
  - **Crossfade**：支持 `0 ~ 12s` 等功率交叉淡变（`cos(t * π/2)` / `sin(t * π/2)`）。
- **前瞻软限幅器**：默认阈值 `-0.5 dBFS`，防止多段正增益 EQ、饱和失真与 ReplayGain 叠加硬削波。

### 7.6 频谱分析留白策略

本期不实现任何频谱/FFT 算法与分析帧发送。`NativePlaybackOutput` 不向 `PlaybackService` 上报 `analysis` 样本；待后续完全重写视觉器时，可在 `AudioEngine` 的 DSP 末级按新设计接入独立无锁 PCM Tap。

## 8. 模块布局、N-API、Electron 契约与前端 UI 规格

### 8.1 Rust 模块目录树

```text
multi_platform_core/src/audio/
├── mod.rs                 # 模块导出与引擎入口
├── types.rs               # 设备、效果器、预设、状态事件与错误码类型
├── source.rs              # BufferedChunkMediaSource (实现 Symphonia MediaSource)
├── decoder.rs             # Symphonia 解封装/解码 + symphonia-opus Tier::Fallback 注册
├── resampler.rs           # Rubato 包装器 (同采样率直通)
├── engine.rs              # AudioEngine 双轨状态机、控制命令与线程协调
├── smtc.rs                # souvlaki 系统媒体控制桥接 (cfg(feature = "desktop-native"))
├── dsp/
│   ├── mod.rs             # DspChain 编排、总开关 10ms 平滑旁通与热更新快照
│   ├── replay_gain.rs     # ReplayGain + preamp + peak 保护
│   ├── eq.rs              # 10 段 biquad 峰值滤波器
│   ├── filter.rs          # 低频截止 (HPF) / 高频截止 (LPF)
│   ├── saturation.rs      # tanh 软饱和与自动电平补偿
│   ├── bitcrusher.rs      # 位深量化/降采样与静音门控
│   ├── wow_flutter.rs     # 双 LFO 环形延迟线抖晃
│   ├── vinyl_noise.rs     # PRNG 粉噪/爆豆合成与播放态严格门控
│   ├── stereo_width.rs    # Mid/Side 立体声宽度
│   ├── reverb.rs          # 预分配 Freeverb/Schroeder 空间混响
│   ├── compressor.rs      # RMS 包络动态压缩与 makeup gain
│   ├── presets.rs         # 8 组预设默认值与校验钳位
│   ├── limiter.rs         # 前瞻软限幅 (-0.5 dBFS)
│   └── mixer.rs           # Gapless 裁剪 + 等功率 Crossfade
└── sink/
    ├── mod.rs             # AudioSink trait
    ├── cpal_sink.rs       # CPAL 输出与设备枚举
    └── mock_sink.rs       # 无声卡 CI 确定性测试输出
```

### 8.2 N-API 接口（`JsAudioEngineHost`）

新增 `multi_platform_core/src/bindings/audio_napi.rs`，经 `scripts/write-index-dts.cjs` 输出类型声明：

- **回调注册（必须支持覆盖注册、幂等反注册，且释放后不阻塞 Node 退出，纳入 `multi_platform_core/scripts/event-sink.test.cjs` 回归测试）**：
  - `registerEventSink(cb: (payload: string) => void): void` / `unregisterEventSink(): void`
  - `registerChunkReader(cb: (payload: string) => void): void` / `unregisterChunkReader(): void`
- **曲目与播放控制**：
  - `startTrack(metaJson: string): void`
  - `preloadNext(metaJson: string): void` / `clearPreload(): void`
  - `resolveChunk(requestId: string, bytes: Buffer): void` / `rejectChunk(requestId: string, code: string): void`
  - `activateTrack(trackId: string, volume: number, muted: boolean): void`
  - `seekTrack(trackId: string, positionSec: number, epoch: number): void`
  - `closeTrack(trackId: string): void`
- **DSP、效果器、设备与 SMTC**：
  - `listOutputDevices(): AudioDeviceInfo[]`
  - `setOutputDevice(deviceId?: string | null): void`
  - `getDspConfig(): DspConfig` / `setDspConfig(configJson: string): void`
  - `updateMediaMetadata(metaJson: string): void`
  - `dispose(): void`

### 8.3 TypeScript 与 Electron 契约扩展

- **配置开关**（`desktop/src/contracts/app_config.ts`）：新增 `audioEngine: 'native' | 'chromium'`（默认 `'native'`，异常自动降级并在本次运行记忆），同步 `desktop/src/main/app-config/manager.ts` 规范化默认值。
- **主进程后端**（`desktop/src/main/plugin-host/services/`）：新增 `native_playback_output.ts` 与 `playback_output_factory.ts`；在 `desktop/src/main/plugin-host/index.ts` 通过工厂注入 `PlaybackService`。
- **音乐契约**（`desktop/src/contracts/music.ts`）：

```ts
export type MusicAudioEffectPresetId =
  | 'flat'
  | 'lofi'
  | 'radio'
  | 'hall'
  | 'vocal'
  | 'bass-boost'
  | 'custom-1'
  | 'custom-2';

export interface MusicAudioEffectsChain {
  /** 低频截止频率，20 ~ 2000 Hz（20 Hz 表示旁通） */
  highPassHz: number;
  /** 高频截止频率，500 ~ 20000 Hz（20000 Hz 表示旁通） */
  lowPassHz: number;
  /** 饱和失真强度，0 ~ 100 (%) */
  saturation: number;
  /** 比特降质强度，0 ~ 100 (%)，带噪声门控 */
  bitcrush: number;
  /** 抖晃强度，0 ~ 100 (%) */
  wowFlutter: number;
  /** 黑胶噪声强度，0 ~ 100 (%)，带播放态严格门控 */
  vinylNoise: number;
  /** 立体声宽度，0 ~ 200 (%)，100 为原样 */
  stereoWidth: number;
  /** 空间混响强度，0 ~ 100 (%) */
  reverb: number;
  /** 动态压缩强度，0 ~ 100 (%) */
  compressor: number;
}

export interface MusicAudioEffectSnapshot {
  /** 固定 10 段增益（31/62/125/250/500/1k/2k/4k/8k/16k Hz），范围 -12 ~ +12 dB */
  eqBands: [number, number, number, number, number, number, number, number, number, number];
  effects: MusicAudioEffectsChain;
}

export interface MusicAudioEffectsConfig extends MusicAudioEffectSnapshot {
  enabled: boolean;
  activePreset: MusicAudioEffectPresetId;
  customPresets: {
    'custom-1': MusicAudioEffectSnapshot;
    'custom-2': MusicAudioEffectSnapshot;
  };
}

export interface MusicAudioDevice {
  id: string;
  name: string;
  isDefault: boolean;
  sampleRate?: number;
}

export interface MusicDspConfig {
  outputDeviceId?: string | null;
  replayGainMode: 'off' | 'track' | 'album';
  preampDb: number;
  gapless: boolean;
  crossfadeSec: number;
  effectsConfig: MusicAudioEffectsConfig;
}
```

- **IPC 通道与 Preload**（`desktop/src/main/plugin-host/ipc.ts`、`desktop/src/preload.ts`）：
  - `music:audio:devices:list`、`music:audio:device:set`
  - `music:audio:dsp:get`、`music:audio:dsp:set`
  - `music:audio:engine:get`
- **SMTC 双向同步**：`MusicSession` 状态与元数据变更推送至 `updateMediaMetadata`；`souvlaki` 接收 OS 媒体键（Play / Pause / Next / Previous / Seek / Stop）回传主进程驱动 `MusicSession`。

### 8.4 前端「音频效果器」面板 UI 与交互规格

UI 结构严格对齐设计稿，并遵守 `.agents/rules/builtin-func-rule.md`（SVG 图标、明暗主题适配、优先复用现有 UI / WebComponent 组件库与浮层方案）：

1. **顶栏**：
   - 左侧标题「音频效果器」，副标题「频段均衡与音频效果」；
   - 右侧状态文案（`音频处理已关闭` / `音频处理已开启`）+ 总开关 Toggle + 关闭按钮（SVG `×`）。
2. **预设栏**：
   - 水平排列 8 枚预设胶囊：`水平`、`Lo-Fi`、`收音机`、`大厅`、`人声`、`低音增强`、`自定义 1`、`自定义 2`；选中态使用主题强调色填充。
   - 右侧配备逆时针旋转箭头 SVG 重置按钮，一键恢复当前预设默认值（自定义槽位恢复为 `水平` 默认值）。
3. **区块一「频段增益」**：
   - 圆角卡片容器，左侧垂直刻度标签 `+12 dB` / `0` / `-12 dB`，底部标签 `31 / 62 / 125 / 250 / 500 / 1k / 2k / 4k / 8k / 16k Hz`。
   - 10 根垂直滑块推子，每根顶部实时显示数值（如 `0` / `+3` / `-2`），各滑块圆点之间绘制 SVG 折线/平滑连线反馈整体 EQ 曲线。
   - 支持点击滑轨定位、键盘微调（`±0.5 dB`）与双击圆点归零。
4. **区块二「效果链」**：
   - 标题右侧标注「在频段之后处理」。
   - 圆角卡片内采用 3×3 九宫格布局：
     - 第 1 行：`低频截止`（`20 Hz`–`2.0 kHz` 对数）｜`高频截止`（`500 Hz`–`20.0 kHz` 对数）｜`饱和失真`（`0%`–`100%`）
     - 第 2 行：`比特降质` + `噪声` 徽章（`0%`–`100%`）｜`抖晃`（`0%`–`100%`）｜`黑胶噪声` + `噪声` 徽章（`0%`–`100%`）
     - 第 3 行：`立体声宽度`（`0%`–`200%`）｜`空间混响`（`0%`–`100%`）｜`动态压缩`（`0%`–`100%`）
   - 拖动滑块时对主进程 IPC 下发做 **16~33ms 节流**，本地 UI 零延迟跟手；参数持久化在配置中，重启自动恢复。
5. **扩展设置入口**：输出设备下拉、音频引擎（`native` / `chromium`）、ReplayGain 模式、Gapless 与 Crossfade 放入音乐页音频设置区域或效果器底部/设置页，避免干扰效果器核心面板的视觉简洁度。
6. **主题与无障碍**：全部表面、轨道、文字、徽章和连接线颜色均走项目主题 CSS 变量，确保亮色/暗色主题对比度达标；关闭开关或处于不支持的回退后端时，面板明确展示当前引擎状态与提示。

## 9. 错误处理、容错降级与生命周期

- **启动/硬件回退**：若 `@guyantools/core` 缺失 `JsAudioEngineHost`、原生模块加载失败或初始化默认音频设备失败，`PlaybackOutputFactory` 记录警告并透明回退至 `SharedPlaybackOutput`。
- **设备热插拔**：CPAL 报告流错误或默认设备变更时，发 `device-change` 样本给 `PlaybackService`（沿用现有自动暂停策略），并触发设备列表刷新。
- **损坏帧容错**：Symphonia 解码遇到可恢复帧错误时跳过并重同步；连续不可恢复错误达阈值时上报 `PLAYBACK_DECODE_ERROR`。
- **Watchdog 协作**：正常播放每 ≤ 1s 上报一次 `time` 样本；缓冲欠载时上报 `waiting` 并由 `PlaybackService` 既有 15s watchdog 兜底超时。
- **退出清理**：`dispose()` 依次停止 SMTC / CPAL 流 → 中止所有分块读 → 释放 TSFN 回调引用，确保无悬空句柄、无 panic、不阻塞 Electron 退出。

## 10. 跨端演进与移动端（Flutter）预留

- `multi_platform_core/Cargo.toml` 保持严格 Feature 隔离：
  - `audio`（平台无关）：`source` / `decoder` / `resampler` / `dsp` / `engine` / `sink/mock_sink`。
  - `desktop-native`：`souvlaki` SMTC 与桌面平台集成。
  - `napi`：`bindings/audio_napi.rs`。
  - `flutter`：二期通过 `flutter_rust_bridge` 暴露控制、音频效果器参数与事件流给 `mobile/`。

## 11. 验收标准与量化性能指标

1. **格式矩阵**：完整覆盖并验证 `mp3`、`flac`（含 96kHz/24bit）、`wav`、`ogg`、`oga`、`opus`（含 pre-skip 曲目）、`m4a`、`aac`。
2. **音频效果器验收**：
   - 前端面板完整呈现总开关、8 组预设、重置、10 段频段增益推子及连线、3×3 九项效果链与「噪声」徽章，明暗主题均清晰可用。
   - 切换总开关无爆音；8 组预设生效正确；`自定义 1` / `自定义 2` 修改后重启可恢复。
   - 开启 `比特降质` 和 `黑胶噪声` 时，暂停/停止/静音状态下严格无残留噪声。
3. **安全验收**：租约过期、撤权、插件停用时 Rust 预读缓存清空且 **< 100ms** 静音；日志检查确认无上游 URL/Cookie 进入原生层。
4. **内存与 CPU**：相比 `SharedPlaybackOutput`，播放态常驻进程内存净减少 **≥ 50 MB**；48kHz FLAC 开启全套 10 段 EQ + 9 项效果链连续播放 **30 分钟零 underrun**，单核 CPU 占用 **< 5%**。
5. **切歌与联动**：本地文件切歌首帧延迟 **< 60ms**；Gapless 测试专辑相邻音轨无明显静音缝隙或爆音；Seek 与暂停无 click/pop；Windows SMTC 卡片、系统媒体键与 `lyric-island` 歌词进度保持同步。
