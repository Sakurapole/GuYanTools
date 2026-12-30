# 网易云音源实施方案

## 文档状态

- 状态：第一期实施方案
- 音源 id：`netease`
- 建议插件 id：`guyantools.source-netease`
- 第一阶段接入方式：外部 API Base
- 第二阶段接入方式：插件内置本地 API Worker

## 方案选择

网易云平台逻辑放在独立音源插件中。宿主只依赖 `MusicSourcePlugin` 契约，不直接导入网易云 SDK、请求路径、Cookie 处理或平台字段。

第一期使用用户配置的 API Base。这样可以先完成内置播放器、歌词舞台、音频分析和插件桥接。第二期再加入插件内置本地后端，避免后端线程和主窗口音乐域同时开发导致范围失控。

当前实现与启动方式见[音源使用说明](../../../examples/music-source-netease/README.md)。独立 API 进程使用回环地址提供搜索、详情、网易云在线播放地址和歌词。登录界面由宿主音乐页提供，二维码协议和 Cookie 由音源插件管理。自动管理服务只在当前进程内使用二维码登录返回的 Cookie，重启后不会从插件 secrets 恢复。未返回播放地址时保留 provider 的授权、会员、地区和可用性拒绝。插件已支持 YRC 绝对时间、LRC 回退、按时间对齐译文和罗马音、试听标记。

## 第一阶段功能

### 必须支持

- 搜索歌曲
- 按网易云歌曲 ID 获取详情
- 获取播放地址
- 获取封面
- 获取普通歌词和逐字歌词
- 扫码登录
- 登录状态检查
- 退出登录
- 标记试听片段、会员限制和地区限制

### 延后功能

- 用户歌单
- 收藏和取消收藏
- 专辑和歌手详情
- 每日推荐
- 私人 FM
- 本地 API Worker
- 诊断和自检页面

## 插件目录

```text
plugins/source-netease/
├─ guyan-tools.plugin.json
├─ package.json
├─ src/
│  ├─ worker.ts
│  ├─ source.ts
│  ├─ types.ts
│  ├─ neteaseApi.ts
│  ├─ neteaseSearch.ts
│  ├─ neteaseNormalize.ts
│  ├─ neteasePlayback.ts
│  ├─ neteaseLyrics.ts
│  └─ neteaseAuth.ts
├─ locales/
│  ├─ zh-CN.json
│  └─ en.json
└─ tests/
   ├─ neteaseNormalize.test.ts
   ├─ neteaseLyrics.test.ts
   ├─ neteasePlayback.test.ts
   └─ source-contract.test.ts
```

第二阶段增加以下目录。

```text
plugins/source-netease/main/
├─ backend.ts
├─ worker.cjs
├─ diagnostics.ts
└─ packageRoot.ts
```

## 配置

插件设置保存以下字段。

```ts
export interface NeteaseSettings {
  apiBase: string;
  quality: 'standard' | 'high' | 'lossless' | 'hires';
  enableLyrics: boolean;
  enableScrobble: boolean;
}
```

外部 `apiBase` 使用 HTTPS。插件默认启用“本机 API 自动管理”，由宿主启动经过包内校验的 `node-service`，动态选择回环端口，等待 `/health` 成功后写入 `apiBase`，并在插件生命周期结束时停止。重复激活复用同一 Worker 实例的服务。关闭自动管理后可填写外部 HTTPS `apiBase`，也可将 `apiManaged` 保持开启但手动填写外部地址，插件不会覆盖手动地址。API 路径固定，查询参数单独编码。

## API 调用层

`neteaseApi.ts` 只负责请求、超时、响应读取和错误分类。平台字段转换放在 `neteaseNormalize.ts`。请求层不得把平台原始响应直接返回给宿主。

建议接口映射如下。

| 能力 | API 路径示例 | 输出 |
| --- | --- | --- |
| 搜索 | `/cloudsearch` | `MusicPage<MusicSong>` |
| 详情 | `/song/detail` | `MusicSong` |
| 播放地址 | `/song/url/v1` 或兼容接口 | `MusicAudioDescriptor` |
| 歌词 | `/lyric` | `MusicLyricsResult` |
| 登录二维码 | `/login/qr/key`、`/login/qr/create` | 登录流程状态 |
| 登录轮询 | `/login/qr/check` | 登录流程状态 |
| 登录状态 | `/login/status`、`/user/account` | `MusicAccountState` |

路径和参数必须集中在音源插件内。后续上游接口变化时，只修改插件。

## 歌曲标准化

网易云歌曲 ID 以字符串保存，避免 JavaScript 数字精度和跨系统序列化差异。

标准化步骤如下。

1. 验证 `id` 是非空数字字符串。
2. 提取标题、歌手、专辑、时长和封面。
3. 将 `http` 封面改为 `https`，但不绕过证书错误。
4. 把 `fee`、`privilege`、`resourceState` 和试听信息放入受限 `sourceData`。
5. 根据权限字段返回 `playable`、`unavailable` 或 `unknown`。
6. 保留译名和歌手别名，用于歌词匹配。

## 播放地址

插件返回如下信息。

```ts
{
  url: 'https://...',
  expiresAt: 1760000000000,
  quality: 'high',
  preview: false,
  replayGain: { trackGain: -7.2 }
}
```

宿主将这个结果转换为媒体租约。页面永远不直接请求网易云 URL。

如果返回 `freeTrialInfo`，插件必须设置 `preview: true`。宿主显示试听提示，并且不把试听资源写入长期缓存。

## 歌词解析

解析优先级如下。

1. YRC 逐字歌词
2. LRC 普通歌词
3. 翻译歌词
4. 罗马音歌词
5. 无歌词结果

YRC 时间单位通常是毫秒。插件输出前统一转换为秒，并确保每个 word 的开始时间不晚于结束时间。非法时间段丢弃，不得让单条坏歌词阻止歌曲播放。

## 登录和凭据

登录 Cookie 只通过插件 secrets API 保存。`MusicAccountState` 只包含账号 ID、昵称、头像和状态。

二维码流程如下。

1. 请求二维码 key。
2. 请求二维码图片数据。
3. 通过宿主登录窗口展示二维码。
4. 轮询确认状态。
5. 成功后把 Cookie 写入 secrets。
6. 请求登录状态和账号信息。
7. 只向宿主返回脱敏账号状态。

二维码图片和 Cookie 不能写日志。轮询必须绑定 AbortSignal。自动管理的 HTTP loopback 服务保持匿名，登录 Cookie 只保存在插件 secrets，登录后的 Cookie 不通过 loopback 服务传递。

## 错误映射

| 情况 | source error code |
| --- | --- |
| 未登录或登录失效 | `auth-required` |
| 会员歌曲只能试听 | `preview-only` 或 `subscription-required` |
| 地区限制 | `region-restricted` |
| 歌曲下架 | `not-playable` 或 `unavailable` |
| 429 | `rate-limited` |
| API Base 无法访问 | `network` |
| 响应 JSON 不符合预期 | `invalid-response` |

插件不能把所有错误都转换为 `not-playable`。宿主根据错误码决定重试、提示和切歌策略。

## 第二阶段本地后端

第二阶段可以参考 Folia 的音源模组结构，在插件 main 入口中启动独立 Worker。

要求如下。

- 只监听 `127.0.0.1`
- 端口由系统分配
- API 包在 Worker 中加载
- 主进程只保存状态和控制句柄
- Worker 崩溃后允许一次重启
- 插件停用时终止 Worker
- 诊断信息不包含凭据
- Cookie 不通过端口查询

本地后端不是第一期完成条件。第一期外部 API Base 和在线播放地址必须先稳定。

## 验收

- 搜索结果能转换为统一 `MusicSong`
- 播放地址进入宿主媒体租约
- 试听歌曲显示试听状态
- 播放开始、节流进度和结束状态通过 source reports capability 上报
- YRC 和 LRC 都能显示
- 未登录错误可操作
- Cookie 不出现在日志和 renderer
- API 超时不会阻塞音乐页面
- 插件停止后未完成请求被取消
