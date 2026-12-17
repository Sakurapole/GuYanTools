# 用插件开发文档制作「潮汐」音乐播放器

当前 [潮汐音乐](../../../examples/music-player/README.md) 是 **pooled Worker + Remote UI + 宿主播放服务** 示例。它演示页面和两张首页卡片如何复用同一个播放状态，而不是在每个界面创建一个音频元素。

## 运行条件与授权

- 宿主平台 `>=1.2.0`。按第 11 节构建，在[平台审核记录](../../../desktop/src/main/plugin-host/execution/approved_workers.json)中核对 `guyantools.music-player`、`source: local` 和实际 `dist/worker.js` 的 SHA-256。`reviewed-examples` 是平台选择的共享组，不是清单权限。如果记录不匹配，当前没有可用的 L2 后端，不能靠用户批准或旧视图回退来运行。
- 注册包含清单与 `dist/` 的项目根目录。`ui.contribute` 负责界面，`storage.self` 保存偏好，`commands.execute` 用于内部控制命令。新增的 `media.playback` 需要**单独批准**，不默认勾选。未获批准时应保持无声，仍可浏览曲库。批准后由用户触发播放，不自动续播。
- 在首页添加「潮汐音乐」，默认 4 × 2，可调整到 2 × 2 至 6 × 4。验证时分别操作两张卡片和页面，检查切歌、静音、定位及进度同步；关页和移除一张卡片不应等同于停用插件。

## 从 HTML 首页卡片迁移到 Remote UI

1. 保留插件 ID、卡片 `player`、页面 `main`、路由及 `player.v1` 偏好键。[清单](../../../examples/music-player/guyantools.plugin.json)使用 `runtime: 'worker'`、`workerRuntime: 'pooled'`、`executionApiVersion: 1`，只保留 `entry.worker: 'dist/worker.js'`。卡片的 `dist/widgets/player.js` 是逻辑键，不是独立文件。
2. [Worker](../../../examples/music-player/src/worker.ts) 在 `ready()` 前用同一个注册表加载 [player](../../../examples/music-player/widgets/player.ts) 和 [page:main](../../../examples/music-player/widgets/main.ts)。有命令权限时还注册 `guyantools.music-player.control`。每个界面只维护自己的交互状态。
3. [播放逻辑](../../../examples/music-player/src/playback.ts)通过 `api.media.createPlayer` 获取宿主句柄，监听 `onStateChanged`，用 `sourceRevision` 和 `sequence` 防止旧状态覆盖新曲目。服务音量为 0–1，界面与偏好为 0–100。停止执行时取消订阅并释放播放器；不持久化句柄。
4. [Vite 配置](../../../examples/music-player/vite.config.ts)在构建阶段输出 `assets/` 下的 Ogg 和 WebP。运行时使用 `asset:dist/assets/…`，不解析 Blob 相对路径。图像资源与播放授权相互独立。更换资产后重新构建、校验并复核准入记录。

**回退边界**：旧的 HTML 独立视图默认关闭，不能用切回 `ui` 或 `custom` 作为应急路径。没有通过审核的兼容构建时，停用插件并保留数据。更多说明见[开发流程](DEVELOPMENT.md)。

## 旧版开发记录（非当前运行步骤）

第 1–10 节和第 13 节保留 2026-12-16 纯页面方案的开发过程、故障与截图，环境为 Windows PowerShell、Node.js 24.17.0、pnpm 10.33.0。涉及 `window.pluginAPI`、HTML、浏览器音频及专属视图的写法只供迁移对照，不代表当前实现或验收。当前构建从第 11 节开始。

## 1. 确定依据和范围

只取「插件平台 → 开发文档」展示的[入门指南](GETTING_STARTED.md)、[开发流程](DEVELOPMENT.md)、[API 参考](API_REFERENCE.md)、[完整指南](FULL_GUIDE.md)和[示例项目](../../../examples/hello-plugin/README.md)及页面展示的示例文件。通过文档页面的引用定位原文。遇到页面未解释的报错，先在本文写复现、预期、实际，再定向查对应文件，单独记录影响范围。无需查源码即可解决的情况也标明依据。

- 选择 `examples/music-player` 下的第三方 Vue UI 插件，页面负责播放，不需要 Worker、命令、网络或外部服务。音频和交互使用浏览器能力，宿主调用只经 `window.pluginAPI`。
- 组件按「API 参考 → 页面与组件库」和示例接入。沿用示例的 `ui.components` 标识、页面贡献与主题 token。
- 原文问题（已修正）：「完整指南」第 3 节目录树把 `guyantools.plugin.json` 写成了 `guyan-tools.plugin.json`。入门指南称 Hello 有三项权限，页面所示实际清单有五项。开发流程打包前检查 `dist/worker.html` 这条应限定为包含 Worker 的插件。

## 2. 准备环境

按「入门指南 → 开发前准备」安装依赖并构建 CLI 和组件库。已有工作区用锁文件约束首次安装。

```powershell
pnpm install --frozen-lockfile
pnpm --dir packages/plugin-sdk run build
pnpm --dir packages/plugin-vite run build
pnpm --dir packages/plugin-cli run build
```

### 环境记录 E1

`pnpm install --frozen-lockfile` 输出 Done 后出现下载 `yargs-parser-20.2.9.tgz` 的 `ECONNRESET` 重试。预期安装后可以直接构建。先检查退出码与构建结果，区分网络问题与插件代码问题。

安装最终退出码 0，CLI、组件库均成功。E1 无需修改项目或查看源码。

## 3. 创建项目

照入门指南把 `my-plugin` 换成 `music-player`，只在目录尚不存在时执行。

```powershell
Set-Location examples
node ../packages/plugin-cli/dist/index.js create music-player --framework vue
Set-Location ..
```

### 报错 P1 · 按模板安装时找不到 CLI

- 复现 `pnpm --dir examples/music-player install --fetch-retries=0`，预期像文档示例一样从 workspace 解析 CLI 和 SDK。
- 实际 `ERR_PNPM_FETCH_404 GET https://registry.npmjs.org/@guyantools%2Fplugin-cli: Not Found - 404`。页面提到示例使用 `workspace:*`，没有提示 CLI 生成的项目在仓库内还需改版本。

- 记录后定位到 `packages/plugin-cli/src/templates/vue/package.json:8`，CLI 和 SDK 都写作 `^1.0.0`，React 模板同样如此。**已修复**。在本仓库 `examples/` 生成模板时 CLI 自动填入 `workspace:*`，独立项目保留版本号。

## 4. 按示例接入组件，改为纯页面

1. 在新项目 `package.json` 沿用示例的四个脚本，`dependencies` 添加 `@guyantools/ui-core`、`@guyantools/ui-vue`，二者及开发依赖 CLI、SDK 统一使用 `workspace:*`。保留 Vue 和 TypeScript。再执行 `pnpm --dir examples/music-player install`，新增的 workspace importer 需要一并保留在锁文件中。
2. `index.html` 与 `src/ui/main.ts` 沿用文档示例的 UTF-8、viewport、`tokens.css` 与 `ensureGuYanElements()` 初始化顺序。去掉模板日志调用。
3. 按完整指南第 4 节填上 `uiApiVersion`、`ui` 和唯一页面路径，改 `runtime` 为 `ui`，仅保留 `entry.ui`，移除模板 `src/worker.ts`。先验证最小页面，再加播放能力。

尝试复用缓存 `pnpm install --offline` 时遇到 `ERR_PNPM_NO_OFFLINE_TARBALL`，缺少 desktop 链路的 electron/node-gyp。属于本机缓存问题，改回普通安装。

普通安装成功，锁文件只新增本例。`pnpm --dir examples/music-player run build` 和 `pnpm --dir examples/music-player run validate` 均成功。

## 5. 验证本地歌曲授权路径

根据「API 参考」中 `PluginRuntimeApi`、`files.pickDirectoryGrant/read/revoke()` 与「完整指南」第 7、9 节，先在新项目用 TypeScript 试写选择目录、读取授权目录内的相对文件名、释放授权。先做静态检查，避免在签名不清楚时读取真实文件。页面未列出文件枚举和二进制返回示例。

### 报错 P2 · 音频字节与文件返回类型不符

- 复现 `const grant = await api.files.pickDirectoryGrant()`，检查 grant 后写 `const audio: ArrayBuffer = await api.files.read(grant.id, name)`。运行 `pnpm exec tsc --noEmit --strict --skipLibCheck --module esnext --target es2022 --moduleResolution bundler src/ui/local.ts`。
- 原想交给 `decodeAudioData`，实际 `TS2322: Type 'string' is not assignable to type 'ArrayBuffer'`。`Blob` 接受字符串，直接套 Blob 无法证明字节正确。需要查清读文件编码、是否有可用的受控媒体预览返回值。

- 记录后核对 `desktop/src/contracts/plugin_host.ts:578-581` 和 `desktop/src/main/plugin-host/ipc.ts:340-361`。`read(grantId, targetPath)` 返回 Base64 文本，需解码后才能当音频字节用。初版选择目录需要 `system.dialog` 和 `files.write`，撤销需要 `files.write`，读取另需 `files.read`。`media.preview` 接收 URL，不能替代文件选择。
- `desktop/src/main/plugin-host/host_services.ts:233-245` 生成读写授权，弹窗固定写着“选择 B 站媒体输出目录”。首次排查仅核对了源码。**已修复**。按[文件授权](API_REFERENCE.md#文件授权)调用 `files.pickDirectoryGrant('read')`，使用 `system.dialog` 和 `files.read` 即可选择、读取和撤销。
- 本例不申请文件写入权限，删除临时 `local.ts`。音乐来自插件自身，个人音频由开发者选定后作为静态资源打包。不要把包含私人歌曲的包分发出去。

## 6. 准备能直接听的曲库

用自编的和弦、旋律和鼓点合成六段音乐，导出 Ogg/Opus，另绘制六张有颗粒质感的风景封面。源素材放在 `src/ui/tracks` 与 `src/ui/covers`。开发者构建本例时无需音频工具。`library.ts` 显式导入资源并用稳定 ID 对应标题、风格、封面、曲长与音频。新歌也按这个方式加入，避免扫描磁盘或意外打包私人文件。

## 7. 接入私有存储和主题

使用示例中的 `window.pluginAPI?.storage` 和 `storage.self` 保存当前曲目 ID、音量、静音、随机、单曲循环、收藏 ID。恢复后不自动播放。无宿主时只在内存里使用，存储失败不阻断音频。

### 报错 P3 · 页面全局类型缺失

添加 `tsconfig.json` 并启用 `@guyantools/plugin-sdk` 类型后运行 `pnpm --dir examples/music-player exec vue-tsc --noEmit`，期望与 API 参考的 `window.pluginAPI` 一致，实际 `TS2551: Property 'pluginAPI' does not exist on type 'Window & typeof globalThis'`。CLI 构建成功未暴露这一问题。

记录后检查 SDK 的 `package.json` 和 `dist/*.d.ts`，入口导出 `PluginRuntimeApi`，没有给浏览器 `Window` 增补字段。在 `src/env.d.ts` 里导入该类型并声明 `interface Window { pluginAPI?: PluginRuntimeApi }`。**已修复**。模板和 Hello 示例都提供该声明，入门指南已列出构建顺序和类型检查命令。

## 8. 组装播放界面

- `App.vue` 用示例公开的 `UiCard` 放播放列表，`UiButton` 切换收藏筛选。`Icon.vue` 绘制播放和收藏图标。本例用原生 range 和带可访问名称的 button。组件库版本见[滑杆和图标按钮示例](API_REFERENCE.md#vue-卡片滑杆与图标按钮)。
- `usePlayer.ts` 在组件内创建一个 `Audio`，用媒体事件同步播放状态、时间、自然结束和错误。换曲复用同一个播放器，关闭时暂停、清除资源和回调。
- `player.css` 采用两栏布局与主题变量。窄屏改为封面在上、列表在下。`ui.getTheme()` 读取宿主模式，`ui.onThemeChanged()` 跟随切换，卸载时取消监听。
- `pnpm --dir examples/music-player exec vue-tsc --noEmit` 与 `pnpm --dir examples/music-player run build` 通过，输出包含六张 WebP 与六个 Ogg 文件。

## 9. 在 Electron 验证页面

用本机 Electron 的隔离窗口加载 `dist/index.html`，确认渲染了 `gt-card`、`gt-button`，首曲读取到 60.54 秒，点击播放后时间推进。该窗口在宿主之外，只用于前端测试。

### 问题 P4 · 卡片深色模式和紧凑布局

切换页面为暗色，预期深底浅字，实际卡片内仍为浅底，标题对比度低。1100 × 720 下文档高度为 760，卡片上下还出现空白分割线。插件开发文档页没有给出卡片公开的主题变量和可用部件。先记录，再用渲染出的自定义元素检查公开 `part` 与尺寸。

实测组件的 `header` 和 `footer` 各占 32.8px。用 `.queue::part(header)` 和 `.queue::part(footer)` 隐藏本例未用的区域，在 `body` part 取消双重 padding。短窗口缩小间距，列表可独立滚动。**已修复**。新版 `UiCard` 只在收到具名插槽时才创建相应容器。API 参考已补充主题与公开部件示例。

## 10. 验证桌面插件平台

`pnpm --dir desktop run build:app` 成功。用临时 Electron 测试入口隔离用户目录、静音并代选本插件目录，后续通过平台页面操作。首次测试入口异步加载程序报 `protocol.registerSchemesAsPrivileged should be called before app is ready`，改为同步加载，属于测试启动顺序，不修改宿主。

在临时配置下完成以下操作。日常使用的配置未安装此插件。

1. 打开「切换页面 → 插件 → 安装本地插件」。在「插件目录或清单」旁点「选择」，选 `examples/music-player`，点击「注册插件」。
2. 检查弹窗只列出 `ui.contribute` 与 `storage.self`，确认后在插件卡片开启「潮汐音乐」，等待「运行中」。
3. 点击卡片页面按钮「潮汐音乐」，确认路由为 `/plugins/guyantools.music-player/main`。宿主打开 `dist/index.html`，此时不自动播放。
4. 测试时在真实插件页面操作按钮、滑杆和收藏，重新加载页面检查私有存储。输出已静音，检查依据是解码时长、进度、状态和界面，没有进行扬声器听感评估。

| 验证操作 | 本次结果 |
| --- | --- |
| 逐首点击六首曲目 | 六首都加载时长并推进进度，无播放报错 |
| 暂停后拖至 17 秒，下一首、上一首 | 定位成功，末首与首曲可互相切换 |
| 拖到末尾等待播放结束 | 顺序播放自动换曲，单曲循环重新播放当前曲 |
| 开启随机后切歌 | 进入其他曲目 |
| 收藏一首，筛选，再取消收藏 | 只显示收藏曲，取消后可见空状态，可返回全部六首 |
| 音量调至 33，静音，保存收藏并重载 | 恢复「夜行电台」、收藏、音量 33 和静音，保持暂停 |
| 音量归零后解除静音，页面空白处按空格 | 恢复音量 65，开始播放 |
| 点击宿主主题切换 | 插件由 light 变为 dark，重载后仍是 dark |
| 独立 Electron 窗口复查布局 | 1100 × 720、852 × 540 和 1040 × 691 无整页溢出，376 × 800 可纵向滚动，无横向溢出 |

P4 的暗色问题经复查属于隐藏测试窗口暂停 CSS 过渡，颜色停在过渡起点。结束过渡后卡片底色为 `#1c2728`。下方截图在独立 Electron 窗口关闭过渡后采集。空插槽高度的组件修复见第 13 节。

![播放器浅色状态](music-player-day.webp)

![播放中的深色状态](music-player-dark.webp)

## 11. 复现构建、校验和打包

已有源码可直接执行下列命令。首次构建需要先生成 SDK 类型与 plugin-vite 构建工具。

```powershell
pnpm install --frozen-lockfile
pnpm --dir packages/plugin-sdk run build
pnpm --dir packages/plugin-vite run build
pnpm --dir packages/plugin-cli run build
pnpm --dir examples/music-player exec vue-tsc --noEmit
pnpm --dir examples/music-player exec vitest run
pnpm --dir examples/music-player run build
pnpm --dir examples/music-player run validate
pnpm --dir examples/music-player run pack
tar -tf examples/music-player/music-player.zip
Get-FileHash examples/music-player/music-player.zip -Algorithm SHA256
```

对照 `examples/music-player/catalog-entry.json` 的 ZIP 摘要。检查根清单、`dist/worker.js`、`dist/worker.bundle.json` 及 `dist/assets/`，不应依赖 HTML 页面、独立卡片 JS 或运行时分块。另按[工具指南](TOOLING.md)核对 Worker 哈希。打包不等于发布或准入。

## 12. 添加自己的音频

例如，将有权使用的 `rain.ogg` 和 `rain.webp` 分别放进 `examples/music-player/src/ui/tracks/` 与 `covers/`，在 [library.ts](../../../examples/music-player/src/ui/library.ts) 的 `tracks` 数组中追加一条记录。无需直接导入二进制文件：

```ts
{ id: 'rain', title: '听雨', genre: 'Ambient', seconds: 95 },
```

ID 对应两个文件名的主干，必须唯一。`seconds` 用于曲目列表，进度以服务状态为准。重新执行第 11 节。包外文件和网络预览需要其他授权，见[音源权限](API_REFERENCE.md)。

## 13. 修复与验证（旧版记录）

| 项目 | 修复后的行为 | 验证 |
| --- | --- | --- |
| P1 · CLI | 本仓库 `examples/` 下使用本地 CLI 与 SDK，独立项目保留依赖版本号。 | 在不含 dist 的临时工作区安装工具链，新建 Vue 和 React 项目，均通过安装、类型检查、构建和校验。 |
| P2 · 文件授权 | 目录选择支持显式模式，读取与撤销只读授权不再要求写权限。未传模式时根据获批权限决定。 | 用 SDK、IPC 和授权服务覆盖取消、越权、读取二进制与撤销。用独立只读插件验证真实沙箱，见下文。 |
| P3 · TypeScript | 两种 CLI 模板和 Hello 示例包含 `src/env.d.ts` 与 `tsconfig.json`。应用的示例项目页展示这两个文件。 | Vue 与 React 的 `pnpm run typecheck` 通过，Hello 与播放器通过 `vue-tsc --noEmit`。 |
| P4 · 卡片 | 省略具名插槽时不再生成空容器。API 参考给出主题订阅、清理、滑杆、图标按钮和公开部件用法。 | Vue 包装器测试覆盖有无具名插槽，沙箱示例未提供的页脚高度为 0。 |
| P5 · 退出 | 四个原生宿主支持注销、替换和再次订阅，插件停机释放 UI 视图。 | 子进程测试和 Electron 复测通过。原始引用断言与已定位的回调异常分开记录，见下文。 |
| 指南一致性 | 统一使用 `guyantools.plugin.json`，当时 Hello 的授权清单为五项，当前示例另加 `settings.self`，纯 UI 打包只校验 UI 入口。 | 对照 Hello 的 manifest 和播放器发行包检查。 |

### P2 · 在只读插件里复测

1. 按[入门指南](GETTING_STARTED.md)创建 Vue 测试项目，添加 API 参考中列出的两个 UI 包。测试页面仅申请 `ui.contribute`、`system.dialog` 和 `files.read`。
2. 复制[API 参考](API_REFERENCE.md)中的全局类型、组件初始化、`readClip()` 函数和 Vue 卡片示例。把播放器的 `tracks/sunset.ogg` 复制到独立测试目录并改名为 `clip.ogg`。
3. 注册并启用测试插件，点击按钮调用 `readClip()`，选择测试目录。本次自动验证使用临时配置并代选测试目录。审计记录只出现 `system.dialog` 和 `files.read`，函数完成撤销后返回 420,367 字节，与原始文件大小相同。IPC 测试另外确认撤销后再读返回 `FILE_NOT_GRANTED`。
4. 播放器仍使用包内的六首歌曲，只申请界面和私有存储权限。目录授权不会自动列出文件。

### P5 · 原生回调和退出

首次用 `app.exit(0)` 关闭临时宿主时，日志在 `multi_platform_core/src/bindings/napi.rs:179` 打印 `failed to delete napi ref`。该行指向 `JsDatabase` 的宏声明，首次没有保存 backtrace，因此无法从这条日志确定具体的异步方法。

再次运行时启用 `RUST_BACKTRACE=full`，结合 Windows 调试符号定位到另一条可复现的异常 `ThreadsafeFunction was aborted, can not clone it`。调用栈从多设备剪贴板的发现线程进入 `emit_serialized_event`，尝试复制已关闭的回调。现在发送事件时借用回调，注销或替换时取出旧回调并在锁外释放。终端、SSH、FTP 和多设备剪贴板使用同一套处理。应用退出时清理进程级订阅，隐藏到托盘时保留。剪贴板功能停用时单独解除订阅。

普通退出还暴露出父窗口已销毁时访问 `contentView` 的问题。停机时会关闭存活的插件页面，只在父窗口仍存活时移除子视图。异步清理完成后，主进程在下一轮事件循环继续退出。

```powershell
pnpm --dir multi_platform_core run build:debug
node --test multi_platform_core/scripts/event-sink.test.cjs
pnpm --dir desktop exec vitest run --config vite.main.config.ts src/main/plugin-host src/windows/main/pages/Plugins/PluginDevelopmentDocs.test.ts
```

使用隔离配置打开播放器，开始播放、切换收藏，再分别用 `app.quit()` 和 `app.exit(0)` 退出。两次正常退出和一次强制退出均为 0。额外测试在私有存储写入后立即请求正常退出，`before-quit` 时的两次 `setPluginStateValue` 调用到 `will-quit` 时都已完成。复测日志未见 panic 或引用断言。以上证据可以确认回调与页面清理修复，原始引用断言的具体触发点尚未确定。

### P6 · 测试脚本

首次在页面切换期间查询 `.plugin-page-links`，得到 `Cannot read properties of null (reading 'getBoundingClientRect')`。测试脚本已改为等待目标页面出现，再操作该页面的元素。

## 14. 验收范围

离线测试、产物校验和真实声音输出是不同检查。第 10 节的旧截图不证明当前播放链路已验收。若要验证桌面联动，生成最新播放器与桌面构建后，使用 [music-electron.cjs](../../../desktop/test/plugin-platform/music-electron.cjs) 的独立临时环境。测试批准列表不能代替生产审批。

需单独记录的项目包括：拒绝播放权限时无声；两张卡片与页面共享同一会话；关页后持续播放；暂停休眠、撤权、切工作区和停用后的释放；真实设备可听输出、设备切换、异常恢复及非音乐插件复用。未取得目标构建的实测记录前，均不作为本文已验收结论。
