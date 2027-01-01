# GuYanTools QQ 音乐音源

音源 ID 为 `qqmusic`。插件通过 GuYanTools 音乐页提供搜索、单曲详情、封面、同步歌词及翻译、推荐歌单、新专辑和榜单。使用手机 QQ 扫码后，可读取账号歌单、喜欢的歌曲、最近播放、云盘和每日推荐，并请求当前账号有权播放的音频地址。

## 安装和使用

1. 在「插件」页选择 ZIP 安装，导入 `music-source-qq.zip`。本地开发可注册已经构建的 `examples/music-source-qq` 目录。
2. 选择完整 Worker 运行方式，授权网络访问、插件私有凭据、后台驻留和运行包内程序，再启用插件。宿主校验包内服务的 SHA-256 后启动服务，并在插件停用时终止它。
3. 在「音乐」侧栏选择「QQ音乐」，或在「搜索」中选择「QQ音乐」。点击「登录」，使用手机 QQ 扫码并在手机上确认。退出登录会清除本机保存的会话。
4. 选择歌曲后，宿主通过媒体预览授权播放。音源优先请求所选音质，必要时尝试较低音质。QQ 只提供试听时，播放器显示试听状态。没有可用地址时，音乐页显示不可播放或授权提示。

在歌曲卡片上选择「添加到歌单 → QQ音乐」即可选择当前账号的普通自建歌单。点击「喜欢」可选择本地或 QQ 音乐，并可单独取消。插件用 `/user/subscription-status` 读取喜欢状态，向本机服务的 `/user/song/like`、`/user/playlist/tracks` 发送已登录的单曲 POST 请求。服务只允许向普通歌单添加单曲，保留上游对歌单归属和歌曲标识的校验。

## 云盘、日推和心动模式

从 0.3.0 起，在音乐书库选择 QQ 音乐并登录后，可从中央控制柱打开以下功能。

- 「音乐云盘」通过 `/user/cloud` 分页读取。未匹配曲库的上传文件仅显示名称，平台明确限制的歌曲不会加入播放队列。
- 「日推歌曲」使用 `/user/daily-songs`。「日推歌单」从账号首页个性推荐 `/recommend/feed` 中提取歌单，排除歌曲和其他卡片，按歌单编号去重。歌单内容和更新频率由平台决定。
- 「心动模式」使用 QQ 音乐的智能续播。插件从 `/user/liked-songs` 选取最多 5 个不同的歌曲编号，请求 `/recommend/autoplay` 并播放平台返回的曲目。「换一批」会轮换起始歌曲。

## 听歌足迹与最近播放

从 0.4.0 起，按随包 API 3.3.9 的 API Explorer 和服务实现读取当前账号数据。心动模式在本批最后一首开始时自动请求下一批。

- 「听歌足迹」组合 `/user/listening-report` 和 `/user/listening-rank`，参数 `range` 为 `day`、`week`、`month` 或 `year`。不传其他用户标识。年度排行以平台默认的上一完整年度为准，未提供累计视图。
- 「最近播放」按 `/user/recent-plays?type=...` 返回的顺序展示歌曲、歌单、专辑、电台和 MV。每次读取一个类型，接口没有分页。电台和 MV 仅展示记录，缺少 MID 的专辑也只展示信息。

## 歌曲评论

从 0.2.0 起，使用支持评论的桌面端即可查看 QQ 音乐歌曲的热门评论、最新评论、点赞数和回复数。评论列表使用公开接口，登录后仍为只读，当前插件不提供楼中楼、发表、回复或点赞操作。

插件优先使用歌曲的数字编号 `publicId`，缺失时通过歌曲详情补齐。评论请求不携带账号凭据。本机服务的 `GET /comment/hot` 按偏移量翻页，`GET /comment/new` 从第二页起同时传入上一页返回的 `cursor`。该游标对应平台的 `SeqNo`，须按字符串原样传递。

## 构建和测试

使用 Node.js 22.18+ 和 pnpm 10.33.0。在仓库根目录执行下列命令。工作区依赖及插件工具链已就绪时，可以从安装本机 API 依赖开始。

```powershell
pnpm install
pnpm run build:guyantools-plugin
pnpm --dir examples/music-source-qq/api install --ignore-workspace --ignore-scripts --frozen-lockfile
pnpm --dir examples/music-source-qq run typecheck
pnpm --dir examples/music-source-qq run pack
pnpm --dir examples/music-source-qq run validate
pnpm --dir examples/music-source-qq run test
pnpm --dir examples/music-source-qq/api run test
```

打包脚本生成 `bin/qq-api.cjs`，将摘要写入清单，并通过插件 CLI 输出 `music-source-qq.zip`。服务仅监听宿主分配的动态回环端口。插件通过 `secrets.self` 保存会话，网络凭据仅绑定到当前服务的回环地址。

## 接口来源

参考 Folia `chthollyphile/folia-major@a5e21ea` 的 `sources/qq` 音源分层、歌曲标识和扫码流程。GuYanTools 的适配代码独立实现，使用同一第三方依赖 `@yakult-green-tea/qq-music-api@3.3.9` 的 serverless 入口。MIT 许可和上游署名随本机服务打包。

QQ 音乐使用歌曲 mid 标识曲目，媒体 mid 用于请求播放地址。宿主生成 `qqmusic:<歌曲 mid>` 作为队列引用。歌词采用 LRC 时间轴。播放只接受 QQ 返回的官方音频地址和明确的试听片段。服务遇到缺少 CDN 地址的响应时会返回不可播放，平台接口变化也可能影响可用性。

已登录账号播放歌曲时，宿主通过通用的 `MusicPlaybackReporter` 在开始播放（或未上报过且达到有效收听门槛的结算节点）调用 `/user/recent-plays/report`（上游 `music.musicasset.PlayRecentlyWrite.ReportPlayRecentlyInfo`），按 `sessionId` 去重写入云端「最近播放」，上报失败不会中断播放。
