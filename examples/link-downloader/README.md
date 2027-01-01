# 链接解析下载器

GuYanTools 桌面插件 `guyantools.link-downloader`，适用于 Windows x64。使用 [MoyerZhang-Claude/link-downloader](https://github.com/MoyerZhang-Claude/link-downloader) 的 Windows 源码和引擎。版本和构建来源由 `upstream.lock.json` 记录。

## 安装与使用

1. 在「插件 → 添加插件 → ZIP」选择 `link-downloader.zip`。也可选择构建输出中包含 `guyantools.plugin.json` 的目录。核对来源后选择「完整运行」，并在已安装列表启用插件。
2. 仅在信任来源时授权「运行插件原生核心」「允许所有网络连接」和文件写入。原生进程拥有当前 Windows 用户权限，直接访问网站、网络、文件和本机浏览器。浏览器右键发送链接和宿主目录选择分别需要读取链接和系统对话框权限。插件不会自动接管浏览器下载。
3. 在插件页粘贴分享文本，点「解析链接」。可以一次提交多个链接或 BV 号。超过输入框容量时用「文本文件」。下拉选择实际可用的画质或格式，点「下载」。任务页支持暂停、继续、重试、取消和定位文件。
4. 在「详情」或「完整窗口」处理登录、验证码、提取码、选集、图集筛选、片段、直播、弹幕、字幕、封面、评论、合集、小说、网盘文件树、磁力、种子和 Telegram。窗口和插件页共用一份结果与任务。关闭完整窗口会隐藏，下载继续。退出 GuYanTools 或停用插件会结束引擎。重新打开后点「载入上次任务」。
5. 默认文件保存在用户下载目录的「链接解析下载器」中。在页底可切换新任务目录，网盘等可在完整窗口中单独选择。插件设置、历史、会话和任务位于 `%APPDATA%\GuYanTools\plugin-data\guyantools.link-downloader\VideoDownloader`。插件不导入独立版账号。

内置 Python、Qt、yt-dlp、FFmpeg 和 Go 引擎。需要登录的网站请使用自己的账号，部分网页需要 Edge 或 Chrome，部分解析器按上游逻辑按需下载 Deno。首次运行默认关闭全局快捷键、剪贴板扫描、快手第三方实况自动补全和后台检查更新。若在完整窗口中开启快手第三方补全，服务可见作品链接和 IP。仅下载有权保存的资源。站点策略、账号权益、代理与网络状况仍会影响结果。

## 构建和更新

从 GuYanTools 根目录执行。准备 Git、Node.js 24、pnpm 10.33.0、Rust MSVC、Python 3.13 和 uv。当前上游打包检查使用 Python 3.13.16 和 Go 1.27.0。`tools:prepare` 从 NuGet 和 Go 发布站下载校验过的便携工具，在访问 Go 发布站失败时尝试同摘要的阿里云镜像。工具仅存放在本插件的 `.cache` 内。已有对应工具时可以跳过。若已按上游 `constraints.txt` 准备虚拟环境，可将 `LINK_DOWNLOADER_PYTHON` 指向其 python.exe，此时无需 uv。

```sh
pnpm install --frozen-lockfile
pnpm run build:guyantools-plugin
pnpm --dir examples/link-downloader run tools:prepare
pnpm --dir examples/link-downloader run upstream:prepare
pnpm --dir examples/link-downloader run pack
pnpm --dir examples/link-downloader run validate
```

第一次需要联网，后续构建从本地缓存读取固定版本。每次生成独立目录，`build/current.json` 指向最近成功构建，`pack` 输出可安装 ZIP 和 SHA-256。

### 一次完成迁移

先看差异，再用一条命令生成经过验证的新包。这一步会运行所选上游版本的打包脚本，请先审查来源。以下命令不会安装或发布插件。

```sh
pnpm --dir examples/link-downloader run upstream:check
pnpm --dir examples/link-downloader run upstream:update
```

`upstream:update` 在独立临时目录准备候选锁。通过接口校验、类型检查、插件测试、真实引擎测试、打包和 ZIP 测试后，才更新 `upstream.lock.json` 和 `build/current.json`。未通过时仍可使用原包。只跟最新正式版时在命令后加 `--ref release`。锁文件固定整个上游提交，插件逻辑留在本目录，常规站点更新不用逐个移植。

### 分步调试

```sh
pnpm --dir examples/link-downloader run upstream:sync
pnpm --dir examples/link-downloader run typecheck
pnpm --dir examples/link-downloader run test
pnpm --dir examples/link-downloader run test:engine
pnpm --dir examples/link-downloader run pack
pnpm --dir examples/link-downloader run test:package
```

默认跟踪 main，可在同步命令后加 `--ref release`、版本标签或完整提交号。`check` 只报告变化，`sync` 获取源码和发行包，核对 SHA-256、FFmpeg 和适配接口，再原子更新锁文件。查看锁文件与上游差异后再构建。若 `pan/` 与正式版不同，会从锁定源码编译新的 Go 引擎，Telegram 需在登录窗口填写自己的 API 凭据。若 FFmpeg 清单超前，需先选择匹配的发行版或补充经验证的制品。已知可用的历史锁文件可以直接还原并重打包，旧插件包仍可用。

构建脚本从独立 Git 缓存导出源码，在临时目录接入 `bridge/` 和管道入口。上游源文件不在本仓库内维护。适配接口变化时先检查 `scripts/upstream.py` 和 `bridge/gt_actions.py`，更新行为测试后再同步。发布新版本还需更新插件版本号，复核许可证、适配层和上游来源。运行时不会自动拉取 Git HEAD。
