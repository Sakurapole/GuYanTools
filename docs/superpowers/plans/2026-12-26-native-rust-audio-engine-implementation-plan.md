# 原生 Rust 实时音频处理与播放引擎实现计划

- **日期**：2026-12-26
- **对应规格**：[2026-12-26-native-rust-audio-engine-design.md](../specs/2026-12-26-native-rust-audio-engine-design.md)
- **状态**：Phase 0–5 代码实现与自动化验证已交付；Phase 6 打包核查与文档同步已完成，实机人工验收项待验

## 1. 交付原则

1. **Rust 先行**：遵循仓库 `.agents/rules/coding-notes.md`，先完成 `multi_platform_core` Rust 核心、音频效果器 DSP 与 N-API 绑定，再接入 Electron 主进程与前端「音频效果器」面板。
2. **渐进替换与可回退**：通过 `PlaybackOutput` 接口以 `NativePlaybackOutput` 接入 `PlaybackService`，全程保留 `SharedPlaybackOutput` 作为回退后端与对比基线。
3. **本期不做频谱分析/FFT**：后续视觉器将完全重写，本期不引入 `rustfft`，不实现 `analysis.rs` 或分析帧回调通道，仅在 DSP 末级保留未来扩展说明。
4. **安全不变量零放宽**：分块读回源继续统一经过主进程 `AuthorizedAudio`（`check()` / `read()`），不将上游 URL、Cookie、Token 或未校验路径传入 Rust。
5. **内置 UI 规范**：遵循 `.agents/rules/builtin-func-rule.md`，前端「音频效果器」面板使用 SVG 图标、适配明暗主题切换、优先复用现有 WebComponent / UI 组件库。
6. **CI 可确定性测试**：Rust 核心与全套 DSP 效果链全部支持 `MockAudioSink`，无声卡环境即可执行确定性单元测试，测试波形由代码内存合成。
7. **最小影响范围**：不触碰已有未提交改动，不破坏离线 FFmpeg 媒体服务（`media_service.ts` / `main/media/service.ts`）与插件平台现有测试。

## 2. 阶段总览

```mermaid
flowchart LR
    P0["Phase 0: 依赖与骨架 (Rust)"]
    P1["Phase 1: 解码与输出 MVP (Rust)"]
    P2["Phase 2: 音频效果器 DSP (Rust)"]
    P3["Phase 3: N-API 与 SMTC (Rust)"]
    P4["Phase 4: 主进程接入与回退 (Electron)"]
    P5["Phase 5: IPC 与音频效果器 UI (Desktop)"]
    P6["Phase 6: 实机验收与文档收尾"]

    P0 --> P1 --> P2 --> P3 --> P4 --> P5 --> P6
```

| 阶段 | 核心交付物 | 前置依赖 | 关键验证门槛 |
| --- | --- | --- | --- |
| Phase 0 | Cargo 依赖（无 FFT）、Feature 划分、`src/audio/` 骨架与 `MockAudioSink` | 无 | `cargo check` 与骨架单测通过 |
| Phase 1 | `BufferedChunkMediaSource`、Symphonia+Opus 解码、Rubato、CPAL 与 `AudioEngine` MVP | Phase 0 | 波形解码、分块缓存、Seek、Gapless 基础单测通过 |
| Phase 2 | 10 段 PEQ、9 项后置效果链、8 组预设、总开关平滑旁通、ReplayGain、混音器、软限幅 | Phase 1 | 频响/失真/门控/宽度/混响/压缩/旁通单测通过 |
| Phase 3 | `souvlaki` SMTC、`JsAudioEngineHost`（无分析回调）、DTS 生成与 TSFN 退出回归 | Phase 2 | `pnpm --dir multi_platform_core run build`、`event-sink.test.cjs` 通过 |
| Phase 4 | `NativePlaybackOutput`、`PlaybackOutputFactory`、`app_config` 开关与自动回退 | Phase 3 | `pnpm --dir desktop run test:main`、`typecheck`、`lint` 通过 |
| Phase 5 | `music:audio:*` IPC、Preload 白名单、前端「音频效果器」面板与设备/引擎设置 | Phase 4 | `test:unit`、`typecheck`、`lint:fast`、`lint`、`build:app` 通过 |
| Phase 6 | 格式/效果器/噪声门控/安全/SMTC 实机验收、性能对比、打包核查与文档同步 | Phase 5 | 满足 Spec 第 11 节全部验收与性能指标 |

## 3. 逐阶段实施清单

### Phase 0 · 依赖接入、Feature 划分与骨架（Rust）

**目标**：建立平台无关的 `src/audio/` 模块边界与可测试的 `AudioSink` 抽象。

**改动文件**：
- `multi_platform_core/Cargo.toml`
- `multi_platform_core/src/lib.rs`
- `multi_platform_core/src/audio/mod.rs`
- `multi_platform_core/src/audio/types.rs`
- `multi_platform_core/src/audio/sink/mod.rs`
- `multi_platform_core/src/audio/sink/mock_sink.rs`

**工作项**：
1. 引入已核实版本的依赖：`symphonia = "0.6.1"`、`symphonia-opus = "0.1.3"`、`cpal = "0.18.2"`、`rubato = "5.1.1"`、`rtrb = "0.4.1"`、`biquad = "0.4.0"`，以及仅归属 `desktop-native` 的 `souvlaki = "0.9.3"`（不引入频谱/FFT crate）。
2. 定义 `audio` feature（由 `napi` / `flutter` 启用），确保不依赖 `napi` 或 `souvlaki` 也能独立编译核心音频模块。
3. 在 `types.rs` 定义 `AudioDeviceInfo`、`AudioEffectPresetId`（8 组预设枚举）、`AudioEffectsChain`（9 项效果字段）、`AudioEffectSnapshot`、`AudioEffectsConfig`、`DspConfig`、`ReplayGainMode`、`ReplayGainInfo`、`AudioTrackMeta`、`AudioEngineEvent`、`AudioErrorCode`。
4. 定义 `AudioSink` trait 与 `MockAudioSink`（支持推进虚拟采样时钟、捕获输出 PCM、模拟暂停/播放门控与 underrun/设备变更）。

**验证命令与门槛**：
```bash
cargo check --manifest-path multi_platform_core/Cargo.toml --features audio
cargo test --manifest-path multi_platform_core/Cargo.toml --features audio audio::
```
- 门槛：零编译错误、不破坏现有 `ssh` / `ftp` / `db` / `terminal` 模块编译。

---

### Phase 1 · 解码、安全分块缓存、重采样与输出引擎 MVP（Rust）

**目标**：跑通从分块拉取、解码、重采样到 `AudioSink` 的完整无阻塞音频管线。

**改动文件**：
- `multi_platform_core/src/audio/source.rs`
- `multi_platform_core/src/audio/decoder.rs`
- `multi_platform_core/src/audio/resampler.rs`
- `multi_platform_core/src/audio/sink/cpal_sink.rs`
- `multi_platform_core/src/audio/engine.rs`

**工作项**：
1. 实现 `BufferedChunkMediaSource`（实现 Symphonia `MediaSource` trait）：对齐 512 KiB 请求块，维护 2~4 MiB 滑动 LRU 缓存，支持顺序预读、取消令牌、`rejectChunk` 即时中断唤醒。
2. 在 `decoder.rs` 注册 Symphonia 默认解码器，并以 `Tier::Fallback` 注册 `symphonia_opus::OpusDecoder`；提取容器 encoder delay / padding / Opus pre-skip 元数据，输出交错 `Stereo f32`；实现可恢复帧错误跳过与重同步。
3. 在 `resampler.rs` 包装 `rubato`：源采样率与输出设备一致时零拷贝直通，否则高质量重采样，并在 Seek 时清零历史滤波状态。
4. 在 `cpal_sink.rs` 实现输出设备枚举、默认设备选择、流创建与 `device-change`/流错误回调；音频回调严格遵守 RT-safe 铁律（禁锁/禁分配/禁 I/O/禁 panic），欠载填零并置位原子标志。
5. 在 `engine.rs` 串联控制面线程、I/O 预读线程、解码生产者线程、`rtrb` 环形缓冲与 5~15ms 静音斜坡，支持 `start` / `preloadNext` / `activate` / `seek` / `close` 与 1s 内心跳 `time` 事件（并在 DSP 末级预留注释化的未来视觉器 Tap 扩展点）。

**测试夹具策略**：使用代码在内存中合成 WAV/正弦波与多块分片源，覆盖缓存命中、跨块 Seek、取消唤醒、同/异采样率重采样、欠载静音恢复与损坏包跳过。

**验证命令与门槛**：
```bash
cargo test --manifest-path multi_platform_core/Cargo.toml --features audio audio::
```
- 门槛：上述单测在无声卡环境下全部通过，`MockAudioSink` 输出波形误差在浮点容限内。

---

### Phase 2 · 实时 DSP 效果器引擎（PEQ + 9 项效果链 + 混音 + 限幅）

**目标**：完整实现总开关、8 组预设、10 段频段增益、9 项后置实时效果链及引擎级混音/限幅，全部缓冲一次性预分配、运行期零堆分配。

**改动文件**：
- `multi_platform_core/src/audio/dsp/mod.rs`
- `multi_platform_core/src/audio/dsp/replay_gain.rs`
- `multi_platform_core/src/audio/dsp/eq.rs`
- `multi_platform_core/src/audio/dsp/filter.rs`
- `multi_platform_core/src/audio/dsp/saturation.rs`
- `multi_platform_core/src/audio/dsp/bitcrusher.rs`
- `multi_platform_core/src/audio/dsp/wow_flutter.rs`
- `multi_platform_core/src/audio/dsp/vinyl_noise.rs`
- `multi_platform_core/src/audio/dsp/stereo_width.rs`
- `multi_platform_core/src/audio/dsp/reverb.rs`
- `multi_platform_core/src/audio/dsp/compressor.rs`
- `multi_platform_core/src/audio/dsp/presets.rs`
- `multi_platform_core/src/audio/dsp/limiter.rs`
- `multi_platform_core/src/audio/dsp/mixer.rs`

**工作项**：
1. `replay_gain.rs`：支持 `off` / `track` / `album`、`preampDb`（`±12 dB`）及 peak 防削波上限计算。
2. `eq.rs`：基于 `biquad` 实现 10 段峰值滤波器（`31/62/125/250/500/1k/2k/4k/8k/16k Hz`，`±12 dB`），增益变更平滑插值避免爆音。
3. 9 项后置效果链（按 Spec 第 7.3 节固定顺序在频段之后处理）：
   - `filter.rs`：二阶 Butterworth 低频截止（`20 ~ 2000 Hz`）与高频截止（`500 ~ 20000 Hz`），边界值旁通。
   - `saturation.rs`：`tanh` 软削波谐波激励 + 自动电平补偿（`0% ~ 100%`）。
   - `bitcrusher.rs`：位深量化（`16 -> 4 bit`）+ 降采样保持（`1x -> 16x`）+ **静音门控**。
   - `wow_flutter.rs`：预分配环形延迟线（覆盖 `±15 ms`）+ 双正弦 LFO（Wow/Flutter）+ 插值读取。
   - `vinyl_noise.rs`：PRNG 合成粉噪 + 随机爆豆脉冲 + 带通塑形，**严格受播放状态/信号门控**，暂停/停止/静默淡出归零。
   - `stereo_width.rs`：Mid/Side 矩阵变换（`0% ~ 200%`，`100%` 原样）。
   - `reverb.rs`：预分配延迟线 Freeverb/Schroeder 立体声混响（并行梳状 + 串联全通）。
   - `compressor.rs`：单参数映射 RMS 包络、阈值/压缩比、Attack/Release 与自动化妆增益。
4. `presets.rs`：内置 6 组预设（`flat` / `lofi` / `radio` / `hall` / `vocal` / `bass-boost`）默认值、2 组自定义槽位（`custom-1` / `custom-2`）结构及参数边界钳位校验。
5. `mixer.rs` & `limiter.rs`：实现 Gapless 裁剪与 `0 ~ 12s` 等功率 Crossfade、`-0.5 dBFS` 前瞻软限幅。
6. `dsp/mod.rs`：实现总开关 **10ms 交叉淡变平滑旁通**（仅旁通 PEQ 与 9 项效果链）。

**确定性单元测试要求**：
- EQ 目标频点增益响应误差 `±0.5 dB` 内；高/低通截止频点衰减符合二阶 Butterworth 曲线。
- 饱和失真产生谐波且不硬削波；Limiter 峰值严格不超过 `-0.5 dBFS`。
- 比特降质在零输入静音段不输出底噪；黑胶噪声在暂停/停止后衰减至 `0`。
- 抖晃与混响处理循环内零堆分配，混响尾音呈指数衰减。
- 立体声宽度在 `0%` 时 `L == R`，`100%` 时保持原信号，`200%` 时 Side 能量翻倍。
- 动态压缩器在大信号下产生预期增益衰减；总开关关闭时输出与未经过 PEQ/效果链的参考波形一致且切换无突变。
- Crossfade 等功率包络恒定，Gapless 无额外静音间隙。

**验证命令与门槛**：
```bash
cargo test --manifest-path multi_platform_core/Cargo.toml --features audio audio::dsp
```
- 门槛：上述全部确定性单测在无声卡环境下一次通过。

---

### Phase 3 · N-API 绑定与系统媒体控制 SMTC（Rust + 生成声明）

**目标**：将 `AudioEngine`（含效果器配置读写）与 `SmtcBridge` 暴露为 `@guyantools/core` 的 `JsAudioEngineHost`。

**改动文件**：
- `multi_platform_core/src/audio/smtc.rs`（`#[cfg(feature = "desktop-native")]`）
- `multi_platform_core/src/bindings/audio_napi.rs`
- `multi_platform_core/src/bindings/napi.rs`
- `multi_platform_core/scripts/write-index-dts.cjs`
- `multi_platform_core/scripts/event-sink.test.cjs`

**工作项**：
1. 在 `smtc.rs` 基于 `souvlaki` 实现元数据/封面/播放状态/进度上报与 OS 媒体键（Play/Pause/Next/Previous/Seek/Stop）事件转发。
2. 在 `audio_napi.rs` 导出 Spec 第 8.2 节全部 `JsAudioEngineHost` 方法（**不含任何分析帧回调**）：
   - `registerEventSink` / `registerChunkReader` 及对应 `unregister*` 均支持重复覆盖注册与幂等反注册，内部释放 TSFN 避免阻塞 Node 进程退出。
   - `setDspConfig` / `getDspConfig` 校验并钳位全部 EQ、9 项效果链、ReplayGain、Gapless 与 Crossfade 参数。
3. 在 `scripts/write-index-dts.cjs` 补充 `JsAudioEngineHost` 与相关接口的 TypeScript 声明并重新生成 `index.d.ts`。
4. 在 `scripts/event-sink.test.cjs` 加入 `new core.JsAudioEngineHost()`，覆盖重复注册、重复反注册与干净退出验证。

**验证命令与门槛**：
```bash
pnpm --dir multi_platform_core run build
cargo test --manifest-path multi_platform_core/Cargo.toml --features napi
pnpm run test:node:unit
```
- 门槛：生成当前平台 `.node` 产物与 `index.d.ts`；`event-sink.test.cjs` 在 15s 内正常退出且无 panic / TSFN abort 警告。

---

### Phase 4 · Electron 主进程 `NativePlaybackOutput` 接入与安全回退

**目标**：在不修改 `PlaybackService` 核心状态机的前提下接入原生输出后端与自动降级。

**改动文件**：
- `desktop/src/main/plugin-host/services/native_playback_output.ts`（新增）
- `desktop/src/main/plugin-host/services/native_playback_output.test.ts`（新增）
- `desktop/src/main/plugin-host/services/playback_output_factory.ts`（新增）
- `desktop/src/main/plugin-host/index.ts`
- `desktop/src/main/music/music_session.ts`
- `desktop/src/main/music/music_playback_controller.ts`
- `desktop/src/contracts/app_config.ts`
- `desktop/src/main/app-config/manager.ts`

**工作项**：
1. 实现 `NativePlaybackOutput` 实现既有 `PlaybackOutput` 接口：
   - 仅传 `trackId` / `mime` / `size` / `seekable` / `initialPosition` 给 Rust。
   - 处理 `chunkRequest` 时先调用 `audio.check()`，再调用 `audio.read(start, end)`，失败立即 `rejectChunk` 并触发 `AbortController.abort()` + `closeTrack`。
   - 将播放事件与 SMTC 媒体键转发到对应处理器；**本期不推送 `analysis` 样本**（保留注释扩展点供后续重写视觉器接入）。
2. 实现 `PlaybackOutputFactory`：依据 `app_config.ts` 的 `audioEngine: 'native' | 'chromium'` 创建后端；若 `@guyantools/core` 缺失 `JsAudioEngineHost`、加载异常或设备初始化失败，自动记录日志并回退至 `SharedPlaybackOutput`。
3. 扩展 `music_playback_controller.ts` 与 `music_session.ts`：透传 `MusicAudioDescriptor.replayGain`、触发下一首 `preloadNext`（用于 Gapless/Crossfade）、在切歌/状态变化时同步 SMTC 元数据，并持有当前 `MusicDspConfig` 持久化快照。
4. 在 `native_playback_output.test.ts` 编写 mock `JsAudioEngineHost` 单测：覆盖分块授权成功、撤权即停、过期 `requestId` 忽略、自动回退 `SharedPlaybackOutput`、`device-change` 暂停及 `dispose` 释放。

**验证命令与门槛**：
```bash
pnpm --dir desktop run test:main
pnpm run typecheck
pnpm --dir desktop run lint
```
- 门槛：新增与既有 `playback_service.test.ts`、`playback_output.test.ts`、`music_session.test.ts`、`music_playback_controller.test.ts` 全部通过。

---

### Phase 5 · DSP/设备控制 IPC 契约与前端「音频效果器」面板

**目标**：向用户完整交付对齐设计稿的「音频效果器」窗口/面板，以及设备与引擎设置入口。

**改动文件**：
- `desktop/src/contracts/music.ts`
- `desktop/src/main/plugin-host/ipc.ts`
- `desktop/src/preload.ts`
- `desktop/src/windows/main/pages/Music/MusicAudioEffectsDialog.vue`（新增）
- `desktop/src/windows/main/pages/Music/useMusicAudioEffects.ts`（新增）
- `desktop/src/windows/main/pages/Music/useMusicAudioEffects.test.ts`（新增）
- `desktop/src/windows/main/pages/Music/MusicControls.vue`（或 `MusicStage.vue`，新增音频效果器触发按钮）
- `desktop/src/windows/main/pages/Settings.vue`（音频引擎 `native` / `chromium` 与基础输出设备设置入口，视现有结构复用）

**工作项**：
1. 在 `contracts/music.ts` 新增 Spec 第 8.3 节全部契约类型（`MusicAudioEffectPresetId`、`MusicAudioEffectsChain`、`MusicAudioEffectSnapshot`、`MusicAudioEffectsConfig`、`MusicAudioDevice`、`MusicDspConfig`）并扩展 `MusicHostApi`。
2. 在 `ipc.ts` 与 `preload.ts` 注册并暴露 `music:audio:devices:list`、`music:audio:device:set`、`music:audio:dsp:get`、`music:audio:dsp:set`、`music:audio:engine:get`，全部校验主窗口来源并执行完整参数范围钳位（10 段 EQ `±12 dB`、高通 `20~2000 Hz`、低通 `500~20000 Hz`、宽度 `0~200%`、其余百分比 `0~100%`、Crossfade `0~12s`）。
3. 实现 `useMusicAudioEffects.ts`：管理总开关、8 组预设切换与重置、`custom-1` / `custom-2` 自动保存、对数频率映射（HPF/LPF）、**16~33ms IPC 节流下发**与本地持久化恢复。
4. 实现 `MusicAudioEffectsDialog.vue`（严格对齐 Spec 第 8.4 节与 `.agents/rules/builtin-func-rule.md`）：
   - 顶栏：「音频效果器 / 频段均衡与音频效果」、动态状态文案（`音频处理已关闭` / `音频处理已开启`）、总开关 Toggle、SVG 关闭按钮。
   - 预设栏：`水平`、`Lo-Fi`、`收音机`、`大厅`、`人声`、`低音增强`、`自定义 1`、`自定义 2` 八枚胶囊 + 右侧逆时针箭头 SVG 重置按钮。
   - 「频段增益」卡片：左侧 `+12 dB / 0 / -12 dB` 刻度、底部 `31 / 62 / 125 / 250 / 500 / 1k / 2k / 4k / 8k / 16k Hz` 标签、10 根垂直推子 + 实时数值显示 + SVG 折线连接曲线 + 双击归零与键盘微调。
   - 「效果链」卡片（右上标注「在频段之后处理」）：3×3 九宫格滑块，其中 `比特降质`、`黑胶噪声` 显式展示 `噪声` 徽章；低/高频截止显示友好单位（`20 Hz` / `20.0 kHz`）。
   - 颜色全部走项目明暗主题变量；复用现有浮层/对话框与 WebComponent 组件库（若使用 `gt-dialog`，遵守独立插槽内边距规则）。
5. 编写 `useMusicAudioEffects.test.ts`：覆盖 8 组预设默认值、重置逻辑、自定义槽位持久化、对数刻度转换与节流下发。

**验证命令与门槛**：
```bash
pnpm --dir desktop run test:unit
pnpm run typecheck
pnpm run lint:fast
pnpm --dir desktop run lint
pnpm --dir desktop run build:app
```
- 门槛：渲染与主进程测试全绿，构建产物无类型或打包报错。

---

### Phase 6 · 实机验收、性能基准、打包核查与文档更新

**目标**：完成真实桌面环境验证、量化对比并更新长期架构文档。

**核查范围**：
- `desktop/electron-builder.config.cjs`（确认新编译 `.node` 产物继续正确 `asarUnpack` 且无多余外部动态库）
- `docs/desktop/music/MUSIC_ARCHITECTURE.md`（同步 `NativePlaybackOutput`、`JsAudioEngineHost`、音频效果器 DSP 与 SMTC 链路，并注明视觉器分析链路待重写）
- `docs/desktop/music/README.md`（更新当前架构决策与验证说明）

**实机验收清单**：
1. **格式矩阵**：实测本地 `mp3` / `flac`（含 96kHz/24bit）/ `wav` / `ogg` / `oga` / `opus` / `m4a` / `aac` 以及网易云 / QQ 音源在线流播放与 Seek。
2. **音频效果器体验与噪声门控**：
   - 验证总开关实时启停无爆音、8 组预设（含 `Lo-Fi` / `收音机` / `大厅` / `人声` / `低音增强`）听感明显且重置正确、`自定义 1 / 2` 重启持久化。
   - 逐项拖动 10 段 EQ 与 9 项效果链滑块确认无卡顿、无爆音、明暗主题视觉清晰。
   - 开启 `比特降质` 和 `黑胶噪声` 后暂停/停止/静音，确认严格无漏噪。
3. **安全与撤权**：播放中手动撤销媒体租约/停用插件/过期预览地址，确认 `< 100ms` 内静音且无上游 URL/Cookie 进入原生日志。
4. **设备热插拔**：切换默认输出设备或拔出耳机，确认触发 `device-change` 自动暂停并可恢复至新设备。
5. **SMTC 联动**：Windows 系统媒体卡片、键盘媒体键与 `native_apps/apps/lyric-island/src/player.rs` 同步准确。
6. **性能对比**：对比 `chromium` 与 `native` 后端的任务管理器内存（目标净省 `≥ 50 MB`）与连续播放 30 分钟 48kHz FLAC + 全套 10 段 EQ + 9 项效果链的 CPU（目标单核 `< 5%`）及 underrun 计数（目标 `0`）。

**二期演进备忘**（不阻塞本期交付）：
- 新视觉器与音频特征采集通道：待视觉器重写时按需挂载无锁 PCM Tap。
- Windows WASAPI 独占模式：新增 `multi_platform_core/src/audio/sink/wasapi_sink.rs` 实现 `AudioSink`。
- Flutter 移动端接入：通过 `flutter_rust_bridge` 封装 `src/audio/` 并对接 `mobile/`。

## 4. 风险与回滚策略

| 风险 | 影响 | 缓解措施 |
| --- | --- | --- |
| `symphonia-opus` 对个别边缘 Opus 文件兼容差异 | 部分 `.opus` 无法解码 | 以 `Tier::Fallback` 注册；Phase 6 建立真实 `.opus` 样本测试，异常单曲返回明确错误码 |
| 9 项效果链叠加增益削波与参数热更新爆音 | 听感刺耳或出现 click/pop | 效果链统一经 `-0.5 dBFS` 前瞻软限幅；总开关采用 10ms 交叉淡变，EQ 与滤波器系数做平滑过渡 |
| 噪声效果在暂停/静音时漏噪 | 用户误认为底噪或硬件故障 | `vinyl_noise.rs` 严格绑定播放状态与包络门控，`bitcrusher.rs` 零输入时不引入抖动底噪；Phase 2/6 专项测试 |
| CPAL 在不同驱动/采样率下协商失败 | 无声或初始化失败 | 自动降级设备默认采样率并由 Rubato 转换；仍失败则触发 `PlaybackOutputFactory` 回退 `SharedPlaybackOutput` |
| Node/Electron 退出时 TSFN 悬空 panic | 进程崩溃或挂起 | 严格按「停线程 → 停 Sink → 解绑 TSFN」顺序释放，并由 `event-sink.test.cjs` 守门 |
| 多平台 CI 预编译 `.node` 产物缺失 | 非 Windows 构建缺少原生引擎 | `PlaybackOutputFactory` 检测缺失时透明降级至 `SharedPlaybackOutput`，并保持 CI 各目标构建矩阵一致 |

**一键回退策略**：任意阶段发现原生引擎严重回归时，只需将 `app_config.ts` 的 `audioEngine` 默认值切回 `'chromium'`（或在设置界面手动选择 Chromium 后端），即可无损恢复既有 `SharedPlaybackOutput` 播放链路。
