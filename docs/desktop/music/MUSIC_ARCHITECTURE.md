# GuYanTools 内置音乐架构

## 文档状态

- 状态：实现基线
- 目标版本：音乐内置化第一期
- 适用范围：desktop Electron 主进程、preload、主窗口 renderer、音乐音源插件
- 相关实现：`desktop/src/main/plugin-host/services/playback_service.ts`、`desktop/src/main/plugin-host/services/native_playback_output.ts`、`desktop/src/main/plugin-host/services/playback_output_factory.ts`、`desktop/src/main/plugin-host/services/playback_output.ts`、`desktop/src/main/plugin-host/services/playback_source.ts`、`desktop/src/contracts/plugin_media.ts`、`desktop/src/contracts/music_audio_effects.ts`、`multi_platform_core/src/audio/`

本文将现有插件媒体播放能力扩展为宿主音乐域。页面、首页卡片、独立音乐窗口和视觉器共享一套宿主状态。网易云等平台只通过音源插件提供平台数据和播放地址。

## 目标和边界

### 目标

1. 将旧 `examples/music-player` 产品插件移除，音乐界面由宿主提供。
2. 在 desktop 内置音乐页面、首页音乐卡片和独立音乐窗口。
3. 复用现有 `PlaybackService` 和 `SharedPlaybackOutput`，保持焦点、租约、撤权、Range 播放和生命周期处理。
4. 在同一条播放链路上提供音频分析数据，驱动歌词动画和播放特效。
5. 通过音源插件接入网易云音乐和 QQ 音乐，插件负责搜索、登录、歌曲信息、评论、歌词、封面和音频地址。
6. 让队列、播放器、歌词时间、音频分析、视觉器和用户界面保持平台无关。

### 第一阶段明确不做

- 不把网易云接口写进 `MusicService`。
- 不在音乐页面创建第二个 `Audio` 元素。
- 不把 Cookie、Token 或平台原始响应交给 renderer。
- 视觉器源码按第三方目录规范独立隔离在 `visualizers/folia/` 并保留来源与许可证说明，宿主逻辑与渲染器实现解耦。
- 不在第一期加入深度学习节拍模型、自动混音和视频导出。
- 不一次迁移所有旧音乐示例测试为产品测试。

## 分层结构

```text
desktop/src/contracts/music.ts
desktop/src/contracts/music_source.ts
desktop/src/contracts/music_visualizer.ts
        │
        ├── desktop/src/main/music/music_service.ts
        ├── desktop/src/main/music/music_queue.ts
        ├── desktop/src/main/music/music_source_registry.ts
        ├── desktop/src/main/music/music_playback_controller.ts
        ├── desktop/src/main/music/music_lyrics_service.ts
        └── desktop/src/main/music/music_analysis_service.ts
                │
                ├── PlaybackService
                ├── PlaybackOutputFactory
                │   ├── NativePlaybackOutput (multi_platform_core/src/audio/, 默认)
                │   └── SharedPlaybackOutput (Chromium 回退后端)
                └── PluginHost source runtime

desktop/src/windows/main/pages/Music/
desktop/src/windows/main/stores/music_store.ts
desktop/src/windows/main/music/visualizers/
```

### 宿主音乐域

宿主音乐域持有可序列化状态和生命周期对象。renderer 只通过 preload 暴露的白名单 API 访问它。

```ts
export interface MusicSong {
  ref: string;
  sourceId: string;
  sourceSongId: string;
  publicId?: string;
  title: string;
  artists: MusicArtist[];
  album?: MusicAlbum;
  durationMs?: number;
  coverUrl?: string;
  lyricIds?: Record<string, string>;
  availability: 'playable' | 'unavailable' | 'unknown';
  availabilityReason?: 'taken-down' | 'restricted';
  sourceData?: Record<string, unknown>;
}
```

`sourceData` 只保存经过验证的 JSON，建议限制为 16 KB。凭据和平台会话必须存放在插件自己的 secrets 空间。

### 播放器

播放器的唯一音频输出仍由 `PlaybackService` 管理，通过 `PlaybackOutputFactory` 按配置选择输出后端：

- **默认原生后端 (`NativePlaybackOutput`)**：基于 `multi_platform_core/src/audio/`（`Symphonia` + `symphonia-opus` + `CPAL` + `Rubato` + 纯 Rust 实时音频效果器 + `souvlaki` SMTC），主进程经 `AuthorizedAudio` 受控分块读向 Rust 供数，绝不传递上游 URL、Cookie、Token 或未校验绝对路径；同时承担 10 段 PEQ、在频段之后处理的 9 项实时效果链（低频截止、高频截止、饱和失真、比特降质、抖晃、黑胶噪声、立体声宽度、空间混响、动态压缩）、ReplayGain、Gapless/Crossfade、`-0.5 dBFS` 前瞻软限幅与系统媒体控制双向同步。
- **回退后端 (`SharedPlaybackOutput`)**：在隔离的 `WebContentsView` 中创建音频元素。当原生模块不可用、初始化失败或用户手动切换为 Chromium 回退引擎时自动/按配置启用。

音乐域只持有播放句柄和状态，不持有页面节点。

播放状态至少包含以下字段。

```ts
export interface MusicPlaybackState {
  song: MusicSong | null;
  status: 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';
  positionSec: number;
  durationSec: number;
  volume: number;
  muted: boolean;
  sourceRevision: number;
  sequence: number;
  error?: MusicPlaybackError;
}
```

切歌必须递增 `sourceRevision`。旧歌曲的状态事件在 renderer 和主进程都要丢弃。状态事件顺序使用 `sequence` 校验。

### 平台歌单与喜欢

歌曲卡片根据歌曲的 `sourceId` 查询已注册音源。启用 `mutations` 的音源可返回当前账号的可写歌单、查询歌曲喜欢状态，并处理显式选择的平台操作。主进程仅允许主窗口顶层页面调用写入和喜欢状态查询。宿主使用独立的本地收藏与账号缓存，成功后才更新界面，插件负责平台协议与认证。

### 平台云盘和个性推荐

书库的中央控制柱按当前音源声明的能力显示入口。云盘和日推歌曲使用曲目列表，日推歌单同时在控制柱和卡片墙中展示，点选后进入普通歌单详情。心动模式先由插件结合账号喜欢列表向平台请求推荐，收到可播放的批次后再通过已有队列接口开始播放。切换音源、离开详情或在等待时更换队列会使旧请求失去自动播放资格。

宿主沿用 `music:sources:collections` 和 `music:sources:collection-detail` 读取栏目与详情。音源负责账号凭据、平台歌曲编号和原始分页位置。云盘可在栏目中附带第一页，宿主按后续偏移量继续读取，按歌曲引用去重，沿用远端曲目列表的 5000 首上限。账号内容不会自动合并进本地曲库。

### 心动续播

启动心动队列时，主窗口在 `replace` 请求里附带 `heart: {sourceId, collectionId}`。主进程校验音源能力和曲目归属。进入实际播放顺序的最后一首时，`MusicSession` 预取下一批并追加到队列。自然结束与手动下一首共用待完成的请求，输出设备的常规音频预加载会等候曲目确定。单曲循环只在手动前进时取下一批。

队列版本变化、停止、退出对应账号、关闭音源或释放会话会使旧请求失效。预取失败时不会随着进度事件重复请求，前进时可以再试。队列达到 5000 首上限时，保留当前曲目并滚动到新批次。重启恢复队列时保持暂停，开始播放后才向音源请求续播。

### 平台听歌记录

主窗口顶层页面通过 `music:sources:history` 请求音源声明的统计周期或最近播放类型。主进程保留当前音源的歌曲和歌单，过滤不受支持的资源链接。历史弹窗在切换标签、登录或关闭后丢弃旧响应。平台报告不写入本地播放记录，阅读报告也不触发播放上报。

### 歌曲评论

主窗口打开评论时固定歌曲引用。主进程检查请求来自主窗口顶层页面，校验歌曲引用、分页参数和操作能力，再将不含宿主 `ref` 的歌曲交给所属音源。音源插件负责平台接口、凭据、分页游标和数据转换。主进程只返回约定的评论字段，头像只接受 HTTPS 地址，界面按纯文本显示正文。

评论窗口根据音源声明的 `comments`、`comments.replies`、`comments.write`、`comments.like` 分别提供阅读、楼中楼、发布与回复、点赞操作。切换排序、重新登录或关闭窗口后忽略旧请求返回的数据。写入由用户触发，收到平台确认后才清空草稿或更新点赞状态。评论和草稿不写入播放会话或本地曲库。

### 队列

队列服务负责以下行为。

- 添加、删除、移动和清空歌曲
- 当前索引
- 下一首和上一首
- 随机播放
- 单曲循环
- 只播放收藏
- 自然结束后的自动推进
- 不可播放歌曲的跳过策略
- 队列版本号

队列的 `loopMode` 支持顺序播放（`off`）、列表循环（`all`）、单曲循环（`one`）和随机播放（`shuffle`）。随机模式在宿主维护单独的索引排列，预加载、自然结束和手动切歌沿用同一排列。切换模式不移动列表中的歌曲。原有 `action: 'shuffle'` 仍会一次性打乱列表。

### 退出与续播

主进程在主窗口加载前恢复播放会话。首页音乐卡片和音乐页通过同一份快照显示上次的歌曲、进度和播放设置。启动后保持暂停，点击播放或使用系统播放键时才申请新的音频地址或本地文件授权。未加载音源时仍可显示歌曲信息并调整音量、静音和进度。

- 用户数据目录下的 `music/library.json` 由主进程保存已导入音频的稳定标识和原文件路径。启动时先恢复本地文件索引，再关联歌单、最近播放和队列。旧版 `queue.json` 中仍有对应歌曲的 `localPaths` 会并入曲库。文件路径不传给界面，重复导入相同路径沿用原标识。
- `music/collections.json` 保存本地喜欢、自建歌单、歌单顺序和歌曲展示信息。`music/recent.json` 单独保存最近播放。恢复时不依赖音源已注册，歌单里的歌曲记录不能自行授权读取本地路径。显式导入和编辑操作等待主进程完成写入，文件通过临时文件重命名替换，保存失败会向界面返回错误。
- `music/queue.json` 保存歌曲标识和展示信息、当前下标、循环模式、随机排列，以及可选的心动音源和列表标识。重复歌曲按下标区分。清空队列不会修改曲库、歌单、喜欢或最近播放。
- `music/playback.json` 保存当前歌曲引用、秒数、时长、音量和静音状态。只有引用匹配时才恢复进度。播放过程中约每 10 秒写入一次，暂停、拖动进度和调整音量时合并近期改动，正常退出前再保存一次。播放句柄、媒体租约、播放地址和临时错误不会写入文件。
- 首选音质、音频引擎和效果器沿用 `guyantools.config.json` 的 `music` 配置。恢复后按首选音质请求播放，实际可用音质由音源返回。

主进程 `ShortcutService` 从 `app.shortcuts` 的 `system` 配置读取 `musicPlayPause`、`musicPrevious` 和 `musicNext`。旧配置缺少字段时使用默认值，显式清空的绑定保持关闭。全局快捷键和系统媒体键使用同一个 `MusicSession`，切歌沿用手动上一首、下一首的队列规则，不依赖音乐页是否挂载。

### 歌词

歌词服务接收音源插件返回的标准化歌词。网易云 YRC、LRC、翻译歌词和罗马音在插件内部转换。宿主只处理统一的 `MusicLyricLine` 和 `MusicLyricWord`。

```ts
export interface MusicLyricLine {
  startTime: number;
  endTime?: number;
  fullText: string;
  words?: MusicLyricWord[];
  translation?: string;
  romanization?: string;
  background?: boolean;
}
```

### 音频分析

> **当前状态说明**：原生 Rust 音频引擎（`NativePlaybackOutput`）一期**不采集、不推送频谱分析/FFT 帧**（视觉器将在后续完全重写，届时另立音频特征采集方案）。以下 `AnalyserNode` 链路仅保留在 `SharedPlaybackOutput` 回退后端中。

播放输出链路调整为以下结构。

```text
Audio
  └─ MediaElementSource
      └─ AnalyserNode
          └─ GainNode
              └─ AudioContext.destination
```

默认分析配置如下。

- `fftSize` 使用 1024
- `smoothingTimeConstant` 使用 0.78
- 分析快照默认 30 Hz
- 默认传递五个频段和整体能量
- 高级模式最多传递 128 个频谱桶
- 页面隐藏时停止视觉器帧循环
- 暂停时保留低幅度 idle breath，避免画面突变

```ts
export interface MusicAudioBands {
  bass: number;
  lowMid: number;
  mid: number;
  vocal: number;
  treble: number;
}

export interface MusicAnalysisFrame {
  sequence: number;
  sampledAt: number;
  power: number;
  bands: MusicAudioBands;
  spectrum?: Uint8Array;
}
```

### 视觉器

视觉器通过宿主注册表加载。视觉器只读取 `MusicVisualizerContext`，不依赖播放器组件、队列 store 或平台插件。

当前内建视觉器范围如下（旧版 Aurora Lyrics、Spectrum Ring、Beat Ripple、Particle Cover 已移除）。

0. 标准歌词 (`lyrics`，默认)：左侧专辑封面/歌名/歌手/专辑名 + 右侧可配置圆弧（可调弧度）或直线排列、带当前行/逐字高亮的沉浸歌词视图。
1. 绘光 (`lumiere`)：Folia 原生 `VisualizerLumiere`（PixiJS v8、光位预设、线稿、bloom 与歌词窗口排版）。
2. 雾笺 (`nebbia`)：Folia 原生 `VisualizerNebbia`（WebGL2 雾面玻璃、街景建筑缓存、雪/水族箱/萤火虫、`nebbiaRaindrop.png` 水珠、哈气擦痕与骨架笔顺回退）。
3. 隐喻 (`metaphor`)：Folia 原生 `VisualizerMetaphor`（Three.js MRT 双目标墨场、19 组程序化图形与多机位镜头）。
4. 时计 (`pendolo`)：Folia 原生 `VisualizerPendolo`（WebGL2/2D 机械擒纵表盘、视差层、Pretext 排版与放射状歌词轮）。
5. 群唱 (`cappella`)：Folia 原生 `VisualizerCappella`（Framer Motion spring 聊天流、内置头像与表情包 PNG 及 Pretext 气泡度量）。

上述实现位于 `desktop/src/windows/main/music/visualizers/folia/`，通过 `visualizers/folia_bridge/` 挂载在 GuYanTools 的 `MusicStage.vue` 中。

视觉器挂载、主题变化、歌词时间、暂停和卸载都由宿主协调。视觉器在切歌或歌词更新时通过 `onChange` 原地更新，避免频繁重建 WebGL2 上下文；卸载时必须返回清理函数，并释放 `requestAnimationFrame`、定时器、事件监听器和 WebGL 资源。

## IPC 和 preload 边界

第一期建议增加 `music:*` 域通道。具体 payload 必须集中定义在 `desktop/src/contracts/music.ts`，renderer 不得重复声明形状。

```text
music:state:get
music:queue:get
music:queue:replace
music:play
music:pause
music:seek
music:next
music:previous
music:volume:set
music:mute:set
music:sources:list
music:sources:search
music:sources:collections
music:sources:collection-detail
music:sources:favorite
music:sources:mutate
music:sources:history
music:sources:comments
music:sources:comment-mutation
music:sources:login
music:sources:logout
music:lyrics:get
music:visualizer:list
music:visualizer:set
music:visualizer:settings:set
music:analysis:subscribe
music:audio:devices:list
music:audio:device:set
music:audio:dsp:get
music:audio:dsp:set
music:audio:engine:get
music:audio:engine:set
```

前端内置「音频效果器」面板（`desktop/src/windows/main/pages/Music/MusicAudioEffectsDialog.vue`）通过上述 `music:audio:*` 通道控制总开关、8 组预设与重置（含 `自定义 1` / `自定义 2` 持久化）、10 段频段增益推子、在频段之后处理的 9 项实时效果链，并在折叠区提供输出设备、ReplayGain、前级增益、Gapless、Crossfade 与音频引擎（原生 Rust / Chromium 回退）切换设置。

分析数据不通过高频 IPC 逐帧推动 Vue 响应式树。preload 只把最新分析帧写入受控的订阅缓冲，视觉器帧循环读取最新值。

## 页面和首页卡片

### 音乐页面

当前主窗口 `/music` 默认展示 `MusicLibraryHome` 书库。自建歌单和「我的喜欢」都使用 `MusicPlaylistView`，底栏独立打开 `MusicStage`。库内歌单只使用宿主标准化的歌曲引用。主进程 `MusicSession.collections` 管理歌单、喜欢和最近播放。登录状态及远端歌单仍由相应音源的能力决定。

`music:collections:get` 和 `music:collections:update` 仅接受主窗口请求，返回带版本的 `MusicCollections` 快照。更新支持创建、编辑、移动、删除、按歌曲引用去重添加及移除。「我的喜欢」只能增删歌曲。批量添加先验证全部文件引用，再一次更新。最近播放在播放服务报告 playing 后记录，最多保留 100 首不同歌曲。应用退出时等待待写入的数据保存完毕，释放内存索引和文件授权。

主窗口使用 `localStorage` 保存听歌速记、画布模式与位置、音源和搜索音源选择、GuYan 分类，以及各歌单的排序方向和列表展开状态。速记簿首次打开时可迁移当前窗口中仍可读取的旧速记。配色变体按曲目或封面标识保存。搜索文本、结果、弹窗状态和授权流程不随书库恢复。

建议目录如下。

```text
desktop/src/windows/main/pages/Music/
├─ MusicPage.vue
├─ MusicPage.scss
├─ components/
│  ├─ MusicSearchPanel.vue
│  ├─ MusicQueuePanel.vue
│  ├─ MusicNowPlaying.vue
│  ├─ MusicLyricsView.vue
│  ├─ MusicVisualizerHost.vue
│  ├─ MusicSourcePicker.vue
│  └─ MusicSettingsDrawer.vue
└─ composables/
   ├─ useMusicPlayback.ts
   ├─ useMusicQueue.ts
   ├─ useMusicSources.ts
   └─ useMusicVisualizer.ts
```

### 首页卡片

内置的 `music` 和 `music_queue` 通过 `useMusicPlayback` 订阅宿主播放状态与队列，沿用音乐页的播放、音量、音质和队列命令。卡片不创建音频元素。每个窗口宽度档独立选择预设，旧的自定义尺寸按列数和行数之差的绝对值之和匹配最近的预设。

音乐卡片右上角的全屏入口导航到 `/music?player=fullscreen`。音乐页首次挂载或从缓存恢复时打开现有的 `MusicStage`，随后移除一次性参数，保留其他查询参数和片段。点击封面从首页进入 `/music` 时显示音乐库。两种导航都沿用当前播放会话。

- `music` 的 2 × 2 使用歌曲封面，不查询歌词。4 × 2 和 4 × 3 优先使用专辑封面，分别显示单行和多行歌词。卡片与歌单控制柱共用歌词查询和播放位置匹配，忽略切歌前尚未返回的结果。当前句使用 `buildGraphemeTimeline` 生成逐字时间，按播放器采样时间和速率更新覆盖进度。无逐字时间时按行时长估算，暂停或页面停用时停止动画帧。
- `music_queue` 提供 4 × 3 和 4 × 2，复用 `MusicTrackList` 的虚拟滚动和当前行定位。点击曲目使用完整队列下标，即使有重复歌曲也可准确切换。底部控制台在指针移入或键盘聚焦时展开。播放顺序旁的定位键调用 `locateCurrent()`，按当前下标和行高滚动虚拟列表，不发送播放命令。

### 独立窗口

复用现有 workspace window 机制，增加音乐窗口定义。主窗口关闭、独立窗口关闭和页面切换都不能直接销毁宿主播放器。只有暂停、停用音源、撤权、应用退出或播放错误策略才会改变输出状态。

## 生命周期和错误处理

### 音源停用

1. 从 `MusicSourceRegistry` 删除音源。
2. 撤销该音源创建的媒体租约。
3. 当前歌曲进入 `source-unavailable` 错误。
4. 队列中的同源歌曲保留引用，等待用户重新启用或替换音源。

### 插件崩溃

1. 终止未完成的 source RPC。
2. 把当前请求标为可重试失败。
3. 不把异常栈直接显示为用户文本。
4. 如果当前歌曲播放地址已经存在，允许已有媒体继续到租约结束，除非插件撤销了租约。

### 播放地址过期

1. 播放服务检测 `expiresAt`。
2. 停止当前媒体流。
3. 通过音源插件重新请求地址。
4. 在原位置恢复播放，最多重试一次。
5. 第二次失败后显示可操作错误。

## 安全和许可证决策

- 平台专属代码只能出现在音源插件目录。
- renderer 不访问 Node、Electron、数据库或插件内部凭据。
- 音源插件只能通过宿主声明的 source contract 返回数据。
- 播放地址经过宿主媒体租约处理。
- Folia 五种视觉器源码按 AGPL-3.0 独立隔离在 `desktop/src/windows/main/music/visualizers/folia/`，已附带 `LICENSE.AGPL-3.0.txt`、`THIRD_PARTY_NOTICE.md` 及内置资源许可证说明；对外发布前需遵循 AGPL-3.0 及各附属资源许可证要求。

## 验收标准

- 主窗口、首页卡片和独立窗口共享同一当前歌曲和播放状态。
- 关闭一个页面不会停止播放。
- 同一时间只有一个播放器获得音频焦点。
- 撤销播放权限后，宿主在一个状态事件周期内停止输出。
- 切歌时旧状态事件不会覆盖新歌曲。
- 视觉器卸载后没有帧循环和事件监听器泄漏。
- 音源插件停用后无法继续创建新的媒体租约。
- Cookie、Token 和平台原始响应不会进入 renderer 或普通日志。
