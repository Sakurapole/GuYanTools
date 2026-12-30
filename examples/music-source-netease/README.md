# 网易云音乐音源

插件通过 `network.fetch` 访问兼容 API。宿主负责队列、音频输出、歌词时钟和播放效果。

## 本机部署

使用 Node.js 22.18+ 和 pnpm 10.33.0，在仓库根目录执行以下命令。API 服务有独立的依赖目录，使用 MIT 许可的 `@mf-creations/neteasecloudmusicapi@4.42.1`。

```powershell
pnpm --dir examples/music-source-netease/api install --ignore-workspace --ignore-scripts --lockfile=false
pnpm --dir examples/music-source-netease/api run start
```

服务默认只监听 `127.0.0.1`。启用插件后，宿主会校验并启动包内 `node-service`，服务绑定动态空闲端口，等待 `/health` 通过后将实际 `http://127.0.0.1:<port>` 写入插件 `apiBase`，并在插件停用、Worker 关闭或应用退出时终止服务。服务复用同一 Worker 运行实例，重复激活不会创建第二个进程。

在另一个终端构建插件和包内服务。每次更新上报逻辑后都需要重新构建两者。

```powershell
pnpm --dir examples/music-source-netease run typecheck
pnpm --dir examples/music-source-netease run pack
pnpm --dir examples/music-source-netease run validate
node --test examples/music-source-netease/tests/*.test.mjs
```

1. 启用插件时需要批准“运行插件包内程序”权限。该权限只启动经过包内摘要校验的本机服务。插件的网络请求仍只允许本机服务健康检查通过的回环地址。
2. 如果你希望使用自己的 API，关闭“本机 API 自动管理”并填写 HTTPS 地址。自动管理开启且 `apiBase` 为空时，插件会优先启动自己的服务。然后在「插件」页面安装 `examples/music-source-netease`，使用具备网络访问能力的 Worker 运行模式，启用插件。插件启动时注册音源，申请后台驻留以保持音源可用。
3. 自动管理模式会把动态端口写入 `apiBase`。手动启动 API 时默认使用 `http://127.0.0.1:27163`，本机访问开关可关闭。外部服务需填写 HTTPS 地址。插件在每次请求时读取设置。
4. 打开「音乐 → 在线搜索」选择「网易云音乐」。服务支持 `/cloudsearch`、`/song/detail`、`/song/url/v1`、`/relay/play/state/submit`、`/scrobble`、`/scrobble/v1`、二维码登录、`/lyric/new` 和兼容的 `/lyric`。

## 歌单与喜欢

登录后，歌曲卡片的「添加到歌单 → 网易云音乐」列出账号自己的普通歌单。点击「喜欢」可分别管理本地和网易云音乐的喜欢状态。插件读取 `/likelist`，使用 POST 调用 `/like` 和 `/playlist/tracks`，写入使用与登录凭据绑定的 API 地址。手动配置的兼容服务也需支持这些接口。更新插件时先执行 `pnpm --dir examples/music-source-netease run build`，以同步本机服务及其清单摘要。

## 播放来源

搜索结果可以直接在线播放。服务调用兼容 API 的 `/api/song/enhance/player/url/v1`，按 `standard`、`exhigh`、`lossless` 或 `hires` 请求网易云播放地址。插件不会传入 `unblock` 参数，也不会使用第三方解灰或本地媒体库回退。默认自动管理的本机服务不配置网易云 Cookie，按匿名 provider 权限请求。网易云返回试听地址时，播放器会标记试听。网易云未返回地址时，页面保留登录、会员、地区或不可播放原因。主音乐页的登录按钮使用二维码登录，登录 Cookie 只存入插件 secrets。

如果在插件设置中填写了“播放地址服务”，仅 `/song/url/v1` 会改用这个兼容服务，接口需要返回 `data[0].url`。未填写时使用本机 API 直接请求网易云播放地址。该设置与主应用的本地音乐导入无关。二维码登录返回的 Cookie 只写入插件 secrets，自动管理的本机 API 不读取这份 Cookie，仍按匿名 provider 权限请求。

宿主收到有效播放地址后创建媒体预览租约，再由共享播放器通过 Range 请求读取音频。页面不会直接请求网易云地址。播放地址失效时需要重新播放，音频是否可用始终由网易云接口决定。

## 最近播放时间

宿主通过 `MusicPlaybackReporter` 追踪在线歌曲的播放会话。未登录或播放本地文件时不会上报，上报失败不会中断播放。

- 起播时，包内服务的 `/scrobble` 只发送 `startplay`，事件时间取自本次起播的 Unix 毫秒时间戳。播放过程中，`/relay/play/state/submit` 按秒同步进度。暂停时不增加收听时长。
- 包内服务确认只发送了起播事件后，约 45 秒后读取一次最近播放的首条记录。仅当仍在同一会话（含暂停）、首条仍为这首歌，且云端时间比本次起播早超过一分钟时，按原起播时刻补报一次。切歌、停止、退出账号或停用插件会取消核对。未声明 `startOnly` 的外部 API 不触发补报。
- 自然播放结束或有效收听（至少 15 秒或达到曲长的 50%）后切歌、停止时，优先调用 `/scrobble/v1` 结算听歌排行。失败时，包内服务的 `/scrobble` 只发送实际收听时长，避免重复写入起播记录。

provider 没有返回播放地址时，插件保留 `auth-required`、`subscription-required`、`region-restricted` 或 `not-playable` 错误，不构造 URL，也不切换到其他音源或本地文件。
