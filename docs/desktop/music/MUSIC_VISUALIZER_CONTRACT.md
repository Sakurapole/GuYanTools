# 音乐视觉器契约

## 文档状态

- 状态：直接移植适配 Folia 原生实现
- 目标：在 GuYanTools 中原样呈现 Folia 五种视觉器的歌词动画、音频响应和播放页图层
- 许可证策略：第三方源码统一隔离在 `desktop/src/windows/main/music/visualizers/folia/`，详见同目录 `THIRD_PARTY_NOTICE.md` 与 `LICENSE.AGPL-3.0.txt`

## 视觉器注册

```ts
export interface MusicVisualizerDefinition {
  id: string;
  label: string;
  order?: number;
  interactive?: boolean;
  mount: (container: HTMLElement, context: MusicVisualizerContext) => void | (() => void);
}
```

宿主在视觉器切换时重新挂载；切歌、歌词数据变化、主题、暂停和显示设置变化通过回调通知，避免频繁重建 WebGL2 上下文或由视觉器自行轮询宿主状态。

## 上下文

```ts
export interface MusicVisualizerContext {
  readonly song: MusicSong | null;
  readonly lines: readonly MusicLyricLine[];
  readonly staticMode: boolean;
  readonly staticLineIndex: number | null;
  readonly lyricTime: MusicClock;
  readonly audio: MusicAudioAnalysis;

  getDuration(): number;
  getLineIndex(): number;
  isPaused(): boolean;
  getTheme(): MusicTheme;
  getSubtitleTheme(): MusicTheme;
  getCoverUrl(): string | null;
  getDisplay(): MusicDisplaySettings;
  getSettings(): Readonly<Record<string, unknown>>;
  seek?(seconds: number): void;

  onChange(listener: () => void): () => void;
  onLyricTime(listener: (seconds: number) => void): () => void;
}

export interface MusicClock {
  get(): number;
}

export interface MusicAudioAnalysis {
  getPower(): number;
  getBands(): MusicAudioBands;
  getSpectrum(): Uint8Array | null;
}
```

### 时间语义

`lyricTime` 是歌词时间。它可能受到全局歌词偏移影响。视觉器定位歌词必须使用 `lyricTime`，不能直接从页面进度条读取时间。

### 暂停语义

`isPaused()` 为 true 时，视觉器应停止动画推进并保持稳定画面。可以保留低幅度呼吸效果，但不得继续推进歌词或粒子状态。

### 静态预览语义

`staticMode` 为 true 时只绘制一帧。设置页面预览不得启动持续帧循环。`staticLineIndex` 用于指定要预览的歌词行。

## 音频分析契约

```ts
export interface MusicAudioBands {
  bass: number;
  lowMid: number;
  mid: number;
  vocal: number;
  treble: number;
}
```

频段建议使用以下范围。

| 字段 | 频率范围 |
| --- | --- |
| bass | 20–150 Hz |
| lowMid | 150–400 Hz |
| mid | 400–1200 Hz |
| vocal | 1000–3500 Hz |
| treble | 3500 Hz 以上 |

分析值已经归一化到 0 到 1。视觉器可以自行做平滑、峰值保持和动画映射。视觉器不得修改宿主返回的对象。

## 播放页图层

```ts
export type MusicStageSlot =
  | 'music.stage.back'
  | 'music.stage.front';

export interface MusicStageLayerDef {
  id: string;
  slot: MusicStageSlot;
  order?: number;
  interactive?: boolean;
  mount(
    container: HTMLElement,
    context: MusicVisualizerContext
  ): void | (() => void);
}
```

第一期只支持两个图层位置。

- `music.stage.back` 位于背景上方、歌词下方
- `music.stage.front` 位于歌词上方、播放器控件下方

默认图层是 click-through。需要交互的局部元素必须显式设置 `pointer-events: auto`。

## 设置契约

```ts
export type MusicVisualizerSetting =
  | {
      key: string;
      type: 'number';
      label: string;
      defaultValue: number;
      min: number;
      max: number;
      step: number;
    }
  | {
      key: string;
      type: 'boolean';
      label: string;
      defaultValue: boolean;
    }
  | {
      key: string;
      type: 'select';
      label: string;
      defaultValue: string;
      options: Array<{ value: string; label: string }>;
    };
```

设置值由宿主持久化。视觉器通过 `getSettings()` 读取合并后的默认值。设置变更触发 `onChange`，不要求视觉器自行监听 storage。

## 当前内建视觉器

旧版 `aurora-lyrics`、`spectrum-ring`、`beat-ripple`、`particle-cover` 已完全移除。当前默认提供宿主页原生实现的「标准歌词 (`lyrics`)」，并保留直接移植自 Folia 的五种视觉器（位于 `desktop/src/windows/main/music/visualizers/folia/`）：

### 标准歌词 (`lyrics`)

- 左侧竖向展示专辑封面、歌名、歌手与专辑名（不含冗余进度条和播控按钮），背景采用封面高斯模糊与暗色遮罩过渡
- 中间至右侧为滚轮可浏览、点击可跳转 (`interactive: true`) 的歌词区，支持逐字/整行高亮与译文开关
- 切歌时清除上一首的浏览偏移、悬停和滚动惯性。新歌前奏尚无活跃行时从首行展示，歌词返回后按当前播放时间定位，忽略上首歌曲迟到的结果。
- 通过 `MusicStage.vue` 顶栏设置浮层持久化配置 `lyricLayout`（圆弧排列 / 直线排列）、`arcCurvature`（0.5°–6.0° 实时调节弧度）与 `showTranslation`

### 绘光 (`lumiere`)

- 使用 Folia 原生 `VisualizerLumiere`（PixiJS v8、多族光位、线稿、bloom 后处理、Pretext 换行与歌词窗口）
- 无内置背景层（`renderBackground={false}`），使用自身的暗场与光效层

### 雾笺 (`nebbia`)

- 使用 Folia 原生 `VisualizerNebbia`（WebGL2 雾面玻璃、街景建筑缓存、哈气擦痕、雪/凝露/水族箱/萤火虫、`nebbiaRaindrop.png` 水珠）
- `nebbia-strokes.json` 缺失时自动退回 `nebbiaSkeleton.ts` 字体骨架追踪

### 隐喻 (`metaphor`)

- 使用 Folia 原生 `VisualizerMetaphor`（Three.js MRT `WebGLRenderTarget` `count: 2`、19 组程序化图形与相机切换）

### 时计 (`pendolo`)

- 使用 Folia 原生 `VisualizerPendolo`（WebGL2/2D 机械擒纵齿轮、视差表盘、Pretext 排版、Framer Motion 歌词横扫与 Fluid/Geometric 背景）
- 支持交互跳转播放 (`interactive: true`)

### 群唱 (`cappella`)

- 使用 Folia 原生 `VisualizerCappella`（Framer Motion spring popLayout 聊天流、内置 `avatar/*.png` 与 `emo/*.png` 资源、Pretext 气泡度量与 Fluid/Geometric 背景）
- 支持点击气泡跳转播放 (`interactive: true`)

## 帧循环规则

视觉器自己管理 `requestAnimationFrame`，但必须遵守以下规则。

1. `staticMode` 下不启动持续帧循环。
2. `isPaused()` 为 true 时不推进时间相关状态。
3. `onLyricTime` 和 `onChange` 返回的 disposer 必须在清理函数中调用。
4. `cancelAnimationFrame` 必须在卸载前完成。
5. WebGL、Canvas、AudioBuffer 和大型数组必须在卸载时释放引用。
6. 不使用无限定时器保持视觉器存活。
7. 不直接修改宿主 DOM 之外的页面节点。

## 预览、主窗口和独立窗口

| 场景 | 视觉器 | 音频分析 | 交互 |
| --- | --- | --- | --- |
| 主音乐页 | 启用 | 实时 | 播放控件可用 |
| 音乐独立窗口 | 启用 | 实时 | 播放控件可用 |
| 设置预览 | 静态或合成信号 | 合成或零值 | 只允许视觉器设置 |
| 首页卡片 | 迷你模式 | 可选低频摘要 | 只允许播放控制 |
| 应用隐藏 | 保留挂载 | 允许停止更新 | 按宿主策略 |

## 性能预算

- 默认视觉器单帧逻辑目标低于 4 ms
- 默认粒子数量 80 到 160
- 默认 spectrum 桶数量不超过 128
- 页面隐藏时不持续调用 Canvas 或 WebGL 绘制
- 视觉器切换后旧实例在一个任务周期内释放
- 同一页面只允许一个主视觉器帧循环

## 测试要求

- mount 返回的 disposer 被调用
- 切歌时旧 context 不再收到时间事件
- 主题变化触发 `onChange`
- 暂停时歌词时间不继续推进
- 静态预览只绘制指定行
- spectrum 为空时视觉器使用降级画面
- 高能量输入不会产生 NaN 或无限值
- 设置超出范围时使用宿主裁剪值
- 切换窗口后不会创建重复帧循环
