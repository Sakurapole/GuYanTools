# 内置音乐实现计划

## 计划状态

- 状态：执行计划
- 目标：完成内置音乐、音频分析、第一批视觉器和网易云音源插件
- 实施方式：按阶段落地，每阶段有可验证交付物
- 旧产品插件已移除，音源插件与宿主音乐域保留

## 当前执行快照

已完成第一轮实现基础。

- 文档目录和 P0 设计基线已落地。
- 宿主歌曲、源歌曲、歌词、音频描述、队列和源能力契约已落地。
- `MusicQueue`、`MusicSourceRegistry`、`MusicService` 和 `MusicSourceRuntime` 已有单元测试。
- `SharedPlaybackOutput` 已加入 `AnalyserNode`、五频段、power 和限长 spectrum 分析帧。
- 插件 SDK 已加入 `api.music.sources.register`，并实现 source RPC 的注册、调用、响应和注销。
- 已有网易云第一期 API Base 插件骨架，支持搜索、歌曲详情、播放地址和 LRC 歌词。
- 主窗口已增加 `/music` 内置页面、音乐首页卡片和 `musicApi` preload 白名单。
- 视觉器基础 registry、可取消帧循环和 Aurora Canvas2D 视觉器已落地，并在 `/music` 页面展示为宿主视觉层。
- Spectrum Ring Canvas2D 视觉器已落地，当前作为第二个可注册的宿主视觉器，后续可接入页面切换器。
- `/music` 页面已经通过 source runtime 拉取普通/YRC 基础歌词，并把歌词时间和音频分析交给 Aurora 视觉上下文。

当前实现已通过 `MusicSession` 将音源、本地曲库、共享播放控制器与队列接入主窗口和首页卡片。曲库、歌单、本地喜欢、最近播放和播放进度均可跨重启恢复。页面支持本地导入、分页搜索、队列编辑、自然切歌、歌词舞台和四种 Canvas2D 效果。网易云独立 API 进程的配置见[音源使用说明](../../../examples/music-source-netease/README.md)。独立音乐窗口、扫码登录和长期性能测量仍待后续迭代。

## 阶段总览

| 阶段 | 交付物 | 依赖 | 完成证据 |
| --- | --- | --- | --- |
| P0 | 契约和文档冻结 | 无 | 文档审阅和类型草案 |
| P1 | 宿主音乐域和本地测试源 | P0 | 单元测试、TypeScript 检查 |
| P2 | 音频分析总线 | P1 | 播放输出测试、分析帧测试 |
| P3 | 四个内置视觉器 | P2 | 组件测试、帧循环释放测试 |
| P4 | 音源插件桥接 | P1 | 插件 runtime 测试和 IPC 测试 |
| P5 | 网易云第一期插件 | P4 | 音源合约测试和真实 API mock 测试 |
| P6 | 音乐页面、首页卡片和独立窗口 | P1、P2、P3 | 页面集成测试和手工验收 |
| P7 | 旧音乐插件清理 | P6 | 全仓库搜索、回归测试和 diff 审阅 |

## P0 契约和文档冻结

### 文件

```text
desktop/src/contracts/music.ts
desktop/src/contracts/music_source.ts
desktop/src/contracts/music_visualizer.ts
packages/plugin-sdk/src/music_source.ts
```

### 工作项

- 定义统一歌曲、歌词、播放、错误和音频分析模型
- 定义 source plugin 注册和调用形状
- 定义视觉器 context、图层和设置形状
- 确认 `music:*` IPC 命名
- 确认许可证策略
- 保留现有 `PlaybackSource` 作为内部媒体输入

### 验收

- 类型不依赖 Vue、Electron 或具体平台
- renderer 不需要重复声明 payload
- source contract 不包含 Node、DOM 或 Electron 类型

## P1 宿主音乐域

### 文件

```text
desktop/src/main/music/music_service.ts
desktop/src/main/music/music_queue.ts
desktop/src/main/music/music_source_registry.ts
desktop/src/main/music/music_playback_controller.ts
desktop/src/main/music/music_lyrics_service.ts
desktop/src/main/music/testing_source.ts
```

### 工作项

1. 创建 `MusicService`，统一协调队列、源注册、歌词和播放。
2. 将 `PlaybackService` 包装为音乐播放控制器。
3. 支持本地测试 source，使用现有 `asset:dist/assets` 播放源。
4. 实现队列版本、随机、单曲循环和自然结束。
5. 使用 `MusicSessionStore` 分开保存曲库、歌单、最近播放、队列和播放进度，音频配置沿用应用设置。
6. 增加媒体租约过期重试一次的逻辑。

### 测试

- `music_queue.test.ts`
- `music_service.test.ts`
- `music_playback_controller.test.ts`
- 现有 `playback_service.test.ts`

## P2 音频分析总线

### 文件

```text
desktop/src/main/plugin-host/services/playback_output.ts
desktop/src/main/plugin-host/services/playback_service.ts
desktop/src/main/music/music_analysis_service.ts
desktop/src/contracts/plugin_media.ts
desktop/src/contracts/music.ts
desktop/src/preload.ts
```

### 工作项

1. 在隐藏播放链路插入 `AnalyserNode`。
2. 计算五个频段和整体 power。
3. 以 30 Hz 生成分析快照。
4. 在主进程内保留最新帧，限制频谱长度。
5. 增加 preload 订阅 API。
6. 为 runtime、workspace 和 plugin 停止路径释放分析订阅。

### 性能门槛

- 默认不传递超过 128 个频谱桶
- 页面隐藏时不持续触发视觉器绘制
- 切歌后旧 source revision 的分析帧被丢弃
- 连续播放 30 分钟没有持续增长的订阅或定时器数量

## P3 第一批视觉器

### 文件

```text
desktop/src/windows/main/music/visualizers/registry.ts
desktop/src/windows/main/music/visualizers/aurora/
desktop/src/windows/main/music/visualizers/spectrum_ring/
desktop/src/windows/main/music/visualizers/beat_ripple/
desktop/src/windows/main/music/visualizers/particle_cover/
```

### 工作项

- 先实现 Canvas2D 路径
- 所有视觉器使用统一 `MusicVisualizerContext`
- 通过 `onLyricTime` 更新歌词读头
- 通过 `MusicAudioAnalysis` 读取频段
- 支持暂停、静态预览和切歌清理
- 设置通过宿主持久化

### 验收

- 视觉器切换时只有一个帧循环
- 组件卸载后没有 `requestAnimationFrame`
- 暂停时歌词时间不继续推进
- 无频谱时视觉器降级到主题化画面

## P4 音源插件桥接

### 文件

```text
packages/plugin-sdk/src/music_source.ts
packages/plugin-sdk/src/runtime.ts
desktop/src/main/plugin-host/music_source_runtime.ts
desktop/src/main/music/music_source_registry.ts
desktop/src/main/plugin-host/ipc.ts
desktop/src/contracts/music_source.ts
```

### 工作项

1. 给 SDK 增加 `api.music.sources.register`。
2. 在 plugin host 创建 source registration 生命周期。
3. 将 source RPC 接到 capability invoke。
4. 绑定 plugin abort、plugin disable 和 runtime dispose。
5. 统一超时和错误码。
6. 将音频 descriptor 转换为宿主媒体租约。

### 安全门槛

- source RPC 只允许 JSON
- 插件不能直接创建 `Audio`
- 插件不能把秘密字段放进歌曲 DTO
- URL 经过宿主协议、大小和响应格式校验
- 任何插件停用都撤销 source registration

## P5 网易云第一期插件

### 文件

```text
plugins/source-netease/guyantools.plugin.json
plugins/source-netease/src/worker.ts
plugins/source-netease/src/neteaseApi.ts
plugins/source-netease/src/neteaseNormalize.ts
plugins/source-netease/src/neteasePlayback.ts
plugins/source-netease/src/neteaseLyrics.ts
plugins/source-netease/src/neteaseAuth.ts
```

### 工作项

- API Base 设置
- 搜索和歌曲详情
- 播放地址和质量映射
- LRC、YRC、翻译和罗马音转换
- QR 登录和登录状态
- 试听和会员限制错误
- source contract 单元测试

### 验收

- 使用 mock API 完成搜索到播放的完整链路
- 真实网络不可用时页面仍能正常显示错误
- Cookie 只在 secrets API 中存取
- 插件停用后未完成请求可取消

## P6 页面和首页卡片

### 文件

```text
desktop/src/windows/main/pages/Music/
desktop/src/windows/main/stores/music_store.ts
desktop/src/windows/main/widgets/home/MusicWidget.vue
desktop/src/windows/main/routes/router.ts
desktop/src/contracts/home_widget.ts
```

### 工作项

- 增加 Music page route
- 增加 `music` 首页 widget type
- 页面和卡片调用同一个 preload API
- 增加独立音乐窗口
- 增加音源选择、搜索、队列、歌词和视觉器设置
- 保留旧音乐偏好迁移入口

### 页面验收

- 页面、卡片和独立窗口状态同步
- 关闭页面不会停止播放
- 页面支持键盘播放控制
- 队列、歌词和视觉器切换正确
- 深色和浅色主题可用

## P7 删除旧插件

### 清理范围

- `desktop/test/plugin-platform/music-electron.cjs`
- `desktop/test/plugin-platform/fixtures/music-legacy`
- `guyantools.music-player` 准入记录
- 旧音乐插件专属文档和截图
- 旧插件页面、卡片和命令引用

### 清理前提

- P1 到 P6 的验证完成
- `music.player.v1` 迁移测试通过
- 全仓库搜索不再发现产品代码依赖旧插件
- 旧插件测试已被宿主音乐测试替代

### 当前状态

P7 的产品插件清理已执行。旧 `examples/music-player` 目录、旧音乐平台夹具、准入记录和当前开发文档引用已移除。历史 superpowers 记录保留为历史证据，不再作为当前构建入口。

## 统一验证命令

按阶段执行最小验证集合。

```powershell
pnpm run typecheck
pnpm run test:packages
pnpm run test:node:unit
pnpm --dir desktop run lint
pnpm --dir desktop run build:app
```

音乐插件单独验证使用其包内命令。命令存在性和工作目录必须在执行前检查。

## 风险和回退

### 网易云 API 变化

通过音源插件隔离变化。宿主只依赖统一 source contract。

### 播放分析性能不足

降低频谱桶数量、分析频率和粒子数量。播放器本身不回退到页面内 `Audio`。

### 视觉器资源泄漏

在每个视觉器测试中加入清理断言。发现泄漏时停止扩大视觉器数量，先修复生命周期。

### 许可证边界不清

停止直接移植 Folia 源码，保留架构参考和重新实现路径。任何逐文件移植必须先补充第三方许可证说明。

## 完成定义

目标只有在以下证据全部存在时才算完成。

- 正式文档和实现契约已同步
- 宿主音乐域有单元测试
- 音频分析链路有测试和性能记录
- 四个视觉器有卸载和暂停测试
- 音源插件有合约和错误映射测试
- 网易云 mock 链路从搜索走到播放地址
- 页面、首页卡片和独立窗口完成集成验证
- 旧音乐插件引用清理完成并通过全仓库搜索
