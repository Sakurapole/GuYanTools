# GuYanTools

GuYanTools 是一款本地优先的桌面工作台。你可以把常用工具、插件卡片和音乐播放器放在同一张画布上。

[首页](#首页) · [AI 工作台](docs/desktop/AgentFunc/AI_WORKBENCH.md) · [插件平台](#插件平台) · [音乐](#音乐) · [插件系统设计](#插件系统设计) · [插件开发文档](#插件开发文档) · [Windows 打包](docs/desktop/WINDOWS_PACKAGING.md)

## 首页

在首页空白处右键选择「新建组件」，把卡片拖到顺手的位置。不同用途的卡片可以分组摆放，用左下角的圆环切换分类。

把「音乐」和「当前播放列表」并排放好，就能在首页直接点歌。鼠标移到封面上，还可以切歌或拖动进度条。

![GuYanTools 首页，音乐卡片展开播放控件，旁边是当前播放列表和插件快捷入口](docs/assets/readme/home.webp)

## 插件平台

从「插件市场」查找插件，或点击「安装插件」选择本地目录或 ZIP 包。在「已安装插件」中可以按类别和状态筛选，用卡片上的开关启用或停用插件，打开「详情」查看权限和设置。

![插件平台的已安装插件卡片视图，右上角悬停提示标出了插件开发文档入口](docs/assets/readme/plugins.webp)

## 音乐

拖动画布浏览歌单，用中间的书库导航切换音源、搜索歌曲或查看播放队列。将鼠标移到底部进度条上，播放器就会展开。点击封面即可进入沉浸播放舞台。

![音乐库的歌单封面墙，中间是书库导航，底部是当前曲目和播放控件](docs/assets/readme/music.webp)

音乐页的封面配色和五种可视化效果**来自 [Folia](desktop/src/windows/main/music/visualizers/folia/THIRD_PARTY_NOTICE.md)**。在舞台左上角可以切换「绘光」「雾笺」「隐喻」「时计」和「群唱」。下图展示「绘光」的逐字歌词效果。

![来自 Folia 的绘光播放舞台，歌词随播放进度逐字点亮](docs/assets/readme/music-lumiere.webp)

_以上截图使用示例工作区、虚构歌单和原创演示歌词。_

## 插件系统设计

GuYanTools 负责调度命令和检查权限，插件负责具体业务。例如，音源插件通过 `api.music.sources.register` 提供歌曲搜索、播放地址和歌词。播放器、队列和可视化由 GuYanTools 统一管理，切换音源后仍能使用同一套播放控件。

### 插件清单

插件在 `guyantools.plugin.json` 中分别声明入口、权限和业务能力。声明业务能力不会自动获得宿主 API 权限。

| 字段           | 用途                     | [Hello Plugin 的清单](examples/hello-plugin/guyantools.plugin.json) |
| -------------- | ------------------------ | ------------------------------------------------------------------- |
| `contributes`  | 注册用户可用的入口和命令 | 一个页面、两张首页卡片和两条命令                                    |
| `permissions`  | 申请调用宿主 API         | 用 `storage.self` 保存问候次数，用 `commands.execute` 执行命令      |
| `capabilities` | 声明对外提供的业务能力   | 本例为 `[]`，页面和卡片仍可调用已注册的命令                         |

### 界面与运行方式

Web 插件的业务逻辑在 **Worker** 中运行。宿主根据 **Remote UI** 描述绘制界面，把点击等事件传回 Worker。Hello Plugin 的首页「快捷问候」卡片和[插件页面](examples/hello-plugin/src/ui/App.vue) 复用[同一条问候命令](examples/hello-plugin/src/worker.ts)。

第三方 Worker 默认在 QuickJS 受限环境中运行。用户选择运行方式后，仍需单独批准插件请求的 API 权限。需要独立原生窗口的 Rust 插件还需获得 `ui.native-window` 授权。

## 插件开发文档

**[桌面端插件开发完整指南](docs/desktop/plugin-development/FULL_GUIDE.md)** 覆盖项目结构、清单、界面、权限、调试和发布。应用内也可以通过「插件平台 → 插件开发文档 → 完整指南」阅读同一份文档。

| 开发任务             | 文档与示例                                                                                                                          |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 运行第一个插件       | [入门指南](docs/desktop/plugin-development/GETTING_STARTED.md) · [Hello Plugin 示例](examples/hello-plugin/README.md)               |
| 编写页面、卡片和命令 | [开发流程](docs/desktop/plugin-development/DEVELOPMENT.md) · [SDK、UI 与权限参考](docs/desktop/plugin-development/API_REFERENCE.md) |
| 本地测试和调试       | [工具链与试验场](docs/desktop/plugin-development/TOOLING.md) · [调试指南](docs/desktop/plugin-development/devtools.md)              |
| 接入音源或桌面组件   | [音源插件契约](docs/desktop/music/MUSIC_SOURCE_PLUGIN_CONTRACT.md) · [桌面组件 API](docs/desktop/DesktopComponents/plugin-api.md)   |
| 开发 Rust 原生窗口   | [Rust 原生插件开发指南](docs/desktop/plugin-development/RUST.md)                                                                    |
| 打包、签名并发布插件 | [插件市场发布与安装](docs/desktop/plugin-development/MARKETPLACE.md)                                                                |

[项目许可（MIT）](LICENSE) · [Folia 源码许可（AGPL-3.0）](desktop/src/windows/main/music/visualizers/folia/LICENSE.AGPL-3.0.txt)
