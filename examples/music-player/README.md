# 潮汐音乐

GuYanTools 的离线播放器示例，附带六首原创器乐小曲。需要 **1.2.0 及以上、支持 pooled Worker、Remote UI v1 和媒体播放服务**的宿主。

## 安装和使用

在仓库完成 SDK、Vite 插件与 CLI 的构建后，可在仓库根目录执行：

```powershell
pnpm --dir examples/music-player exec vue-tsc --noEmit
pnpm --dir examples/music-player exec vitest run
pnpm --dir examples/music-player run build
pnpm --dir examples/music-player run validate
```

1. 在「插件平台 → 安装本地插件」选择包含 `guyantools.plugin.json` 和 `dist/` 的外层目录。升级保留原插件 ID、页面链接、首页实例和偏好。
2. 确认界面贡献、插件私有存储、命令执行权限，并**单独确认新增的媒体播放权限** `media.playback`。未授权时仍可查看曲库和收藏，不会发声。授权后重新启用，从暂停状态开始。
3. 首页卡片默认 4×2，支持 2×2 到 6×4。无需打开页面即可播放、切歌、定位、收藏、静音或调节音量。两张卡片和完整页面控制同一队列；关页、移除单张卡片不停止播放。停用插件或撤销播放权限时，由平台停止输出。
4. 在完整页面点选曲目，点击当前曲目、播放键或在页面空白处聚焦后按空格可暂停或继续。滑杆支持拖动和方向键微调。时长未知或不可定位时进度条不可拖动。
5. 「只看收藏」有曲目时，切歌和自动换曲使用收藏列表；收藏为空时使用全部曲目。随机播放避免连续选择同一首（队列仅一首除外）。单曲循环只影响自然播放结束。

## 运行与资源

- `src/worker.ts` 的 `activate` 注册 `player`、`page:main` 和内部命令 `guyantools.music-player.control`。`widgets/player.ts` 和 `widgets/main.ts` 导出 Vue 组件和内联样式，使用同一份响应式状态。`dist/widgets/player.js` 是卡片模块键，唯一执行入口是 `dist/worker.js`。
- `src/playback.ts` 通过 `api.media.createPlayer` 取得一个宿主播放句柄。以源版本和事件序号校准进度，滑杆由宿主按 `progressRate` 插值；不按页面或卡片轮询。仅播放服务接口使用 0–1 音量，界面、命令和存储使用 0–100。
- `src/ui/localPlayer.ts` 管理曲库与 `player.v1`，合并音量写入，只保存曲目、音量、静音、随机播放、单曲循环和收藏。暂停后可随运行时休眠，新激活不恢复播放进度或自动播放。
- 在 `src/ui/library.ts` 添加曲目时，提供对应 `src/ui/tracks/<id>.ogg` 和 `src/ui/covers/<id>.webp`。`vite.config.ts` 按原名输出到 `dist/assets/`，界面与媒体服务使用 `asset:dist/assets/` 引用。重新构建、校验后可用 `pnpm --dir examples/music-player run pack` 打包。

自动化测试通过真实 Remote UI 适配器和模拟播放句柄验证交互，不验证实际音频解码、设备切换或听感。

## 独立窗口

潮汐音乐现在把 main 页面声明为 openMode=both（主窗口和独立窗口都可以打开），并注册了一个名为 player 的独立窗口：

- contributes.windows.player 绑定到 pages.main，定义窗口标题、初始尺寸和最小尺寸。
- 首页卡片通过 windowId: "player" 打开独立窗口；卡片内的 Remote UI 与完整页面继续共享同一个 Worker 播放队列。
- 插件设置中的“页面打开方式”可以选择主窗口或独立窗口；卡片编辑器还可以单独选择跟随插件设置、主窗口或独立窗口；快速启动会自动索引已注册的独立窗口。搜索“潮汐音乐”或“独立窗口”后，可以直接打开并聚焦该窗口。

插件开发时可以复用同一模式：先在 contributes.pages 声明页面，再在 contributes.windows 绑定页面，最后在卡片中填写对应的 windowId。独立窗口需要 ui.contribute 权限。
