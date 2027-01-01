# 音乐音源插件契约

## 文档状态

- 状态：第一期实现契约
- 目标：让平台专属逻辑保持在插件，宿主只处理统一音乐模型
- 相关代码：`desktop/src/contracts/plugin_host.ts`、`desktop/src/contracts/plugin_media.ts`、`packages/plugin-sdk/src/runtime.ts`

## 设计原则

音源插件负责平台知识，宿主负责播放和用户体验。

音源插件可以实现网易云、QQ 音乐、酷狗、Spotify 或局域网媒体服务。每个音源只注册自己的 source id，平台名称和接口细节不能进入宿主通用音乐服务。

## 清单贡献

插件清单增加 `musicSources` 贡献点。清单只声明元数据和能力，函数实现由运行时注册。

```json
{
  "contributes": {
    "musicSources": [
      {
        "id": "netease",
        "displayName": "网易云音乐",
        "shortName": "网易云",
        "capabilities": [
          "search",
          "songs",
          "playback.audio",
          "lyrics",
          "auth"
        ]
      }
    ]
  }
}
```

清单校验要求如下。

- source id 只允许小写字母、数字、短横线和点号
- 同一个插件内 source id 不重复
- 能力名称必须属于宿主支持集合
- `displayName` 和 `shortName` 必须经过长度限制
- 播放能力必须同时声明 `media.playback` 所需的宿主授权提示
- 插件停用后，宿主必须撤销 source registration

## SDK 形状

```ts
export type MusicSourceCapability =
  | 'search'
  | 'songs'
  | 'playback.audio'
  | 'comments'
  | 'comments.replies'
  | 'comments.write'
  | 'comments.like'
  | 'lyrics'
  | 'auth'
  | 'library'
  | 'catalog'
  | 'recommendations'
  | 'recommendations.daily'
  | 'recommendations.daily-playlists'
  | 'recommendations.heart'
  | `history.${MusicHistoryView}`
  | 'mutations'
  | 'reports'
  | 'covers';

export interface MusicSourceDefinition {
  id: string;
  displayName: string;
  shortName?: string;
  capabilities: readonly MusicSourceCapability[];
  getAvailability?(): Promise<MusicSourceAvailability> | MusicSourceAvailability;
  search?: (query: string, page: MusicPageRequest) => Promise<MusicPage<MusicSong>>;
  getSong?: (sourceSongId: string) => Promise<MusicSong | null>;
  getAudioSource?: (
    song: MusicSong,
    quality: MusicAudioQuality
  ) => Promise<MusicAudioDescriptor | null>;
  getLyrics?: (song: MusicSong) => Promise<MusicLyricsResult | null>;
  getHistory?: (view: MusicHistoryView) => Promise<MusicSourceHistory>;
  listComments?: (song: MusicSourceSong, query: MusicCommentQuery) => Promise<MusicCommentPage>;
  mutateComment?: (song: MusicSourceSong, change: MusicCommentMutation) => Promise<void>;
  listCollections?: (section: MusicSourceSection, page?: MusicPageRequest) => Promise<MusicPage<MusicSourceCollection>>;
  getCollectionDetail?: (collectionId: string, kind: MusicSourceCollectionKind, page?: MusicPageRequest) => Promise<MusicSourceCollectionDetail | null>;
  getFavoriteState?: (sourceSongId: string) => Promise<boolean>;
  mutateCollection?: (song: MusicSourceSong, change: MusicSourceMutation) => Promise<void>;
  getAccountState?: () => Promise<MusicAccountState>;
  login?: (method: MusicLoginMethod) => Promise<MusicLoginResult>;
  logout?: () => Promise<void>;
}
```

插件在 worker 激活期间注册。

```ts
await api.music.sources.register({
  id: 'netease',
  displayName: '网易云音乐',
  capabilities: ['search', 'songs', 'playback.audio', 'lyrics', 'auth'],
  search,
  getSong,
  getAudioSource,
  getLyrics,
  getAccountState,
  login,
  logout,
});
```

`register` 返回 disposer。插件停止、运行时失效或窗口关闭时必须调用 disposer。宿主也会在 runtime abort 时兜底撤销。

## 云盘和个性推荐栏目

音源可独立声明下列推荐子能力。每项都依赖 `recommendations` 以及 `listCollections`、`getCollectionDetail` 两个方法。通用推荐页仍走 `recommend`，不默认开启个人推荐入口。

| 能力 | `listCollections` 的 section | 详情 kind | 预期结果 |
| --- | --- | --- | --- |
| `library` | `cloud` | `cloud` | 账号音乐云盘 |
| `recommendations.daily` | `daily` | `daily` | 当日歌曲列表 |
| `recommendations.daily-playlists` | `daily-playlists` | `playlist` | 可逐个打开的推荐歌单 |
| `recommendations.heart` | `heart` | `heart` | 根据喜欢歌曲生成一批推荐。宿主在队尾预取或用户换批时重新请求详情，使用 offset 0 |

云盘详情的 `nextOffset` 表示下一页的原始偏移量。过滤无效行后，偏移量仍按原始行数递增。栏目可直接返回第一页 `items` 并设置 `itemsNextOffset`，数值表示下次请求起点，`null` 表示已读完。省略该字段时仅将 `items` 当作预览，详情从零开始。

未登录或凭据失效返回 `auth-required`。心动模式缺少可用的喜欢歌曲时返回 `MUSIC_HEART_NO_FAVORITES`。账号凭据、原始文件路径和平台内部会话信息不随条目返回。

## 歌单和喜欢写入

运行时注册 `mutations` 的音源须同时提供 `getFavoriteState` 和 `mutateCollection`。宿主从歌曲的 `sourceId` 查找音源，校验 `ref` 后仅向插件发送 `MusicSourceSong`。平台请求、凭据、可写性判定和响应校验由插件处理。

```ts
export type MusicSourceMutation =
  | { action: 'addToPlaylist'; playlistId: string }
  | { action: 'setFavorite'; liked: boolean };
```

- `listCollections('playlists', page)` 仅对当前账号可添加曲目的普通歌单标注 `writable: true`。未标注的歌单仍可浏览。平台喜欢列表通过专门的喜欢操作管理。
- 主窗口通过 `getSourceFavorite(sourceId, sourceSongId)` 读取此歌的平台喜欢状态，通过 `mutateSourceCollection(song, change)` 提交用户选定的操作。对应通道为 `music:sources:favorite` 和 `music:sources:mutate`，均要求主窗口发送。
- 平台写入必须等音源确认后才更新缓存。需要重新登录时返回 `auth-required`，无法确认时返回 `MUSIC_SOURCE_WRITE_FAILED`。失败时保留本地收藏和歌单原状。未提供 `mutations` 的音源继续使用本地收藏。

## 统一数据模型

### 歌曲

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
  availability: MusicAvailabilityState;
  availabilityReason?: 'taken-down' | 'restricted';
  sourceData?: Record<string, unknown>;
}

export interface MusicArtist {
  id?: string;
  name: string;
}

export interface MusicAlbum {
  id?: string;
  name: string;
  coverUrl?: string;
}

export type MusicAvailabilityState = 'playable' | 'unavailable' | 'unknown';
```

`ref` 由宿主生成。插件不能自行伪造跨源 ref。`sourceData` 只能是 JSON，不能包含凭据、二进制、函数或无限递归对象。

### 分页

```ts
export interface MusicPageRequest {
  limit: number;
  offset: number;
  sessionId?: string;
}

export interface MusicPage<T> {
  items: T[];
  hasMore: boolean;
  total?: number;
  nextOffset?: number;
}
```

### 播放音频

```ts
export type MusicAudioQuality = 'standard' | 'high' | 'lossless' | 'hires';

export interface MusicAudioDescriptor {
  url: string;
  expiresAt?: number;
  quality?: MusicAudioQuality;
  preview?: boolean;
  clipStartMs?: number;
  replayGain?: {
    trackGain?: number;
    albumGain?: number;
    trackPeak?: number;
    albumPeak?: number;
  };
}
```

播放 URL 不能直接传给页面。宿主收到 descriptor 后创建媒体租约，校验协议、域名、过期时间、响应格式和 Range 支持。

### 歌词

```ts
export interface MusicLyricsResult {
  lines: MusicLyricLine[];
  source: 'source' | 'fallback';
  format: 'lrc' | 'yrc' | 'ttml' | 'plain';
  hasTranslation?: boolean;
  hasRomanization?: boolean;
}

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

### 错误

```ts
export type MusicSourceErrorCode =
  | 'auth-required'
  | 'unsupported'
  | 'not-public'
  | 'unavailable'
  | 'not-playable'
  | 'preview-only'
  | 'subscription-required'
  | 'region-restricted'
  | 'network'
  | 'invalid-response'
  | 'rate-limited';

export interface MusicSourceErrorShape {
  code: MusicSourceErrorCode;
  message: string;
  retryAfterMs?: number;
  httpStatus?: number;
}
```

插件应区分“确实没有”和“这次请求失败”。空搜索结果或无歌词可以返回空结果。超时、限流、网络中断、上游格式变化必须抛出带 code 的错误。

## 账号和凭据

```ts
export interface MusicAccountState {
  status: 'signed-out' | 'checking' | 'signed-in' | 'error';
  accountId?: string;
  nickname?: string;
  avatarUrl?: string;
  message?: string;
}

export type MusicLoginMethod =
  | { kind: 'qr' }
  | { kind: 'browser' }
  | { kind: 'form'; values: Record<string, string> };

export interface MusicLoginResult {
  status: 'signed-in' | 'pending' | 'failed';
  account?: MusicAccountState;
  message?: string;
}
```

桌面端当前通过 `login('qr')` 生成二维码，通过 `login('qr:poll:' + sessionId)` 查询扫码结果。返回的 `MusicSourceAuthState` 在等待扫码或确认时使用 `checking`。同一会话的后续轮询可以省略 `qrImage`、`qrUrl`、`expiresAt` 和 `pollAfterMs`，宿主沿用之前的展示信息。更换音源、开始新会话、登录完成或过期时不沿用旧二维码。关闭弹窗后停止轮询，迟到的响应不会重新打开弹窗。二维码和会话编号只保留在内存中。

凭据要求如下。

- 只能写入插件自己的 secrets 空间
- 不能通过 `storage.self` 保存 Cookie
- 不能出现在日志、错误消息、IPC payload 或 `MusicSong.sourceData`
- 登录窗口只能由宿主受控窗口打开
- 插件停用时释放内存中的凭据引用
- 用户退出时清除持久化凭据

## 听歌足迹与最近播放

音源逐项注册 `history.<view>`，并实现 `getHistory(view)`。主窗口的 `getSourceHistory(sourceId, view)` 只允许读取已声明的视图。

- 足迹视图包括 `day`、`week`、`month`、`year` 和 `total`。
- 最近播放视图包括 `song`、`playlist`、`album`、`video`、`voice`、`dj`、`radio` 和 `mv`。
- `MusicSourceHistory.rows` 按平台顺序返回。每行可包含 `song`、`collection`，或仅展示的标题、说明和 HTTPS 封面。时间 `playedAt` 使用毫秒时间戳，`playCount` 是该记录的播放次数。
- 报告可包含 `listenSeconds`、`durationText`、`listenCount`、`listenDays` 和 `highlights`。部分读取失败时可设置 `partial`。无记录返回空数组，不能用排行填充最近播放。凭据失效返回 `auth-required`。

## 歌曲评论

歌曲的 `sourceId` 决定评论归属，本地歌单中的在线歌曲仍使用原平台。主窗口通过 `music:sources:comments` 和 `music:sources:comment-mutation` 调用宿主，主进程校验顶层窗口、歌曲引用、能力、分页及写入参数，移除宿主 `ref` 后交给对应的音源 Worker。

| 音源能力 | 接口与行为 |
| --- | --- |
| `comments` | `listComments(song, query)` 按 `hot` 或 `latest` 分页返回评论，时间使用毫秒时间戳，评论标识按字符串处理。 |
| `comments.replies` | 同一查询附带 `parentId` 时读取楼中楼。 |
| `comments.write` | `mutateComment(song, change)` 接收 `publish`，附带 `replyToId` 表示回复。 |
| `comments.like` | 同一写入接口接收 `setLike`、`commentId` 和目标 `liked` 状态。 |

后三项依赖 `comments`。首次读取传入 `offset: 0` 和 1 至 50 的 `limit`。当 `hasMore` 为真时，下一次请求将返回的 `nextOffset` 和可选的 `nextCursor` 分别作为 `offset` 和 `cursor` 传入。游标为不透明字符串，切换歌曲、排序或楼中楼时从第一页开始。

每条评论必须提供字符串 `id`、`author` 和 `content`。可选字段包括 HTTPS 头像 `avatarUrl`、毫秒时间戳 `createdAt`、`likeCount`、`liked`、`replyCount` 和包含 `author` 与 `content` 的 `replyTo`。正文作为纯文本显示，凭据由插件管理，不随评论返回。

发布和回复使用 `content`，长度限制为 500 个字符，不能全为空白。写入需要用户明确点击，等待平台确认，不自动重试。需要重新登录时返回 `auth-required`，无法确认写入时返回 `MUSIC_SOURCE_WRITE_FAILED`。

## 宿主调用和超时

建议初始超时如下。

| 操作 | 超时 | 重试 |
| --- | ---: | --- |
| 搜索 | 10 秒 | 允许一次 |
| 歌曲详情 | 8 秒 | 允许一次 |
| 播放地址 | 6 秒 | 允许一次 |
| 歌词 | 8 秒 | 允许一次 |
| 登录二维码 | 10 秒 | 用户操作触发 |
| 登录状态 | 8 秒 | 允许一次 |
| 歌单页 | 10 秒 | 允许一次 |

所有等待都绑定 runtime abort。插件停用或窗口关闭后，宿主必须取消未完成调用。

## 媒体租约

```ts
export interface MusicPlaybackLease {
  leaseId: string;
  sourceId: string;
  expiresAt?: number;
  quality?: MusicAudioQuality;
  preview?: boolean;
  clipStartMs?: number;
}
```

宿主执行流程如下。

1. 调用插件 `getAudioSource`。
2. 校验 URL 和 descriptor。
3. 通过 `MediaService` 创建预览授权或专用媒体授权。
4. 把内部 source 转换为 `PlaybackSource`。
5. 交给 `PlaybackService`。
6. 监听过期和撤销事件。
7. 播放结束或切歌时释放租约。

## source runtime 生命周期

第一期可以复用 pooled Worker。音乐源插件的 main backend 延后到第二阶段。

第一期要求。

- source worker 激活时注册 source
- source worker abort 时注销 source
- source RPC 只传 JSON
- source RPC 不传函数、DOM、Electron 对象或 Node stream
- source 不能创建播放器
- source 不能注册宿主音乐页面

第二阶段允许音源插件声明 `sourceRuntime`，在受控 main Worker 中运行本地 API 后端。该运行时必须具备端口随机化、回环监听、崩溃重启和诊断接口。

## 测试要求

- 清单能力与实际注册能力一致
- source id 重复时拒绝注册
- 错误 code 映射稳定
- URL 过期后只允许一次刷新
- 插件停止后 source RPC 全部取消
- 凭据不会出现在日志和 renderer
- 非法歌曲 DTO 被宿主丢弃
- 返回过大的 `sourceData` 被裁剪或拒绝
