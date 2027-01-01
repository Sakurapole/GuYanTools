# 插件市场发布与安装

## 在桌面端安装

1. 打开「插件 → 插件市场」。首次打开或恢复缓存后会同步目录，也可点击「检查更新」。若网络不可用，页面标明离线缓存，刷新失败不会改写上次成功同步时间。
2. 搜索插件名或 ID。打开详情，检查版本、运行平台、来源、声明的权限和包摘要。不兼容的旧 HTML 插件仍可查看来源，安装按钮禁用。
3. 本地目录或 ZIP 已安装同 ID 插件时，先勾选切换来源。仅允许切换到运行类型和信任级别一致的市场发行包。版本回退需要另外确认。内置插件、其他市场和不同仓库不能通过这一步覆盖。
4. 核对权限。安装 Worker 时还要选择运行方式。受限模式只支持部分宿主调用，批准权限不会解除运行方式的限制。运行本机服务、原生核心或原生窗口需要单独授权。来源切换会重新请求授权，同一市场同一仓库更新只预选之前批准且新版仍声明的权限。
5. 安装完成后，应用内通知会显示插件名和版本，当前页面保持不变。前往「已安装插件」手动启用。签名通过不代表已信任发布者。切换来源会保留本地工程、原 ZIP 和插件设置，已连接的开发会话会断开。切换后由市场管理版本。

默认市场是 [Sakurapole/guyantools-plugin-marketplace](https://github.com/Sakurapole/guyantools-plugin-marketplace)，ID 为 `sakurapole`，分支为 `main`。默认目录地址为 [catalog.json](https://raw.githubusercontent.com/Sakurapole/guyantools-plugin-marketplace/main/catalog.json)。桌面端只下载所选插件的 Release ZIP。仅提供 Git 固定提交的早期目录仍用 Git 安装。

如果旧客户端尚未支持 `packageUrl`，可以从 [Releases](https://github.com/Sakurapole/guyantools-plugin-marketplace/releases) 选择对应 ID 和版本的 ZIP，使用「添加插件 → ZIP」。GitHub 自动生成的 Source code 压缩包只包含市场仓库文件。手动 ZIP 安装记录属于 ZIP 来源，受强制签名策略约束的环境应使用支持市场签名校验的客户端。

## 发布范围

`scripts/marketplace/projects.mjs` 列出公开构建工程。发布工具不遍历用户安装目录。新增工程需显式列入清单，特殊构建步骤放在 `scripts/marketplace/build.mjs`。一个工程可以输出多个独立 ID。开发示例和对应工程共享 ID 时只发布一次。

| 分类         | 工程或插件                                                                                                                                     |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 工具与示例   | 信息源聚合、并发下载器、Browser Notes、关闭屏幕、Hello Plugin、Remote Dashboard                                                                |
| Windows 工具 | [AutoHotkey 时钟](AUTOHOTKEY.md)、[蓝牙音频接收器](../../../examples/bluetooth-audio-receiver/README.md)、[链接解析下载器](LINK_DOWNLOADER.md) |
| 桌面卡片     | 桌面时钟、桌面专注、系统资源监视、桌面便签、桌面资源监视                                                                                       |
| 音源         | 网易云音乐音源、QQ 音乐音源                                                                                                                    |
| 启动动画     | 映线，以及 Pixi 的深海浮光、像素晚风、日冕初明、云水行舟、棱镜回声、霓虹疾驰                                                                   |
| 独立原生插件 | 桌面歌词、图片查看器、灵动词岛、文本编辑器、动态壁纸控制器                                                                                     |

截图、桌面组件引擎、图像增强、知识库文本编辑器、Drawio、Excalidraw 由宿主内置。构建与发布都会拒绝这些 ID。每个版本只对应一份发行物。音源打包本机 API 服务，不包含用户登录数据或音乐文件。映线市场版用程序绘制的无声雨景和湖景代替本地壁纸素材。

灵动词岛沿用同一个插件 ID。Windows ARM64 宿主推荐 `0.1.1`，Windows x64 宿主从发行历史推荐 `0.1.0`。使用 ZIP 手动安装时，请按宿主架构选择版本。在 ARM 设备上运行 x64 宿主时仍应选择 x64 版本。

蓝牙音频接收器的市场 ZIP 同时包含 x64 和 ARM64 原生核心，宿主按架构选取并校验。AutoHotkey 时钟适用于两种 Windows 宿主，需要用户安装 AutoHotkey v2 并授权运行脚本。链接解析下载器、并发下载器、关闭屏幕和其余独立 Windows 原生插件面向 `win32-x64`。

## 维护者批量发布

在仓库根目录使用 Node.js 22.18 以上和 pnpm 10.33.0。准备好工作区依赖、GitHub CLI、Git、Rust MSVC 工具链和 Windows SDK。音源需要各自 `api/` 目录的依赖，参见两个音源工程的 README。映线需要 `LINEA_ROOT` 指向现有播放器工程，另需 Python、Pillow、NumPy 和 FFmpeg。仅构建普通 Worker 无需这些额外工具。

```powershell
pnpm run marketplace:build --output output/marketplace/my-release
pnpm run marketplace:test
pnpm run marketplace:publish --input output/marketplace/my-release --dry-run
pnpm run marketplace:publish --input output/marketplace/my-release --apply
pnpm run marketplace:verify
```

- 每次构建使用新目录。仅发布部分工程可以重复传入 `--only`，例如 `pnpm run marketplace:build --only feed-aggregator --only desktop-clock --output output/marketplace/my-update`。
- 蓝牙音频接收器的市场构建需要两套 Windows MSVC 目标。链接解析下载器须先按[构建说明](../../../examples/link-downloader/README.md)准备锁定的引擎和工具缓存。发布时保留插件的 GPL 许可、第三方声明、上游源码和适配层源码。
- 灵动词岛在 `projects.mjs` 中指定了 `windowsArch: 'arm64'`。在 Windows 上按 [ARM64 构建环境](../WINDOWS_PACKAGING.md) 准备 MSVC 和 Rust 目标，再用 `--only lyric-island` 构建。该插件静态链接 C 运行库。构建和发布预演都会检查 Windows 原生入口的 PE 机器类型与目录平台是否一致。
- 构建在隔离目录完成，原有 `dist/`、本地安装文件和清单不作为输出目录。生产包只接受清单、Worker 和资源索引、已声明的程序、启动动画资源及许可说明。产物为各 ID 的 ZIP 和 `release.json`。
- 预演会读取远端主分支、重新解压检查并生成 `catalog.preview.json`，使用实际宿主安装器和临时数据库逐个安装。预演使用占位提交，不可上传预演目录文件。没有 `--apply` 不写远端。
- 正式发布先固定清单提交及标签，上传 Release 草稿，核对附件数量和摘要后公开。然后通过公开下载地址安装每一项。全部成功才以非强制更新写入 `main`。提交包含 `catalog.json`、分项索引和版本清单。二进制只放 Release。最终回读结果保存在 `published.json`。
- 重试使用原产物目录。已存在且内容一致的版本跳过，同版本内容变化、跨仓库覆盖、重复 ID 或签名密钥不一致都会中止。发布过程中远端主分支若变化，重新预演再发布。不要改动已公开的标签或覆盖附件。
- 旧版本保存在 `releases` 中，最多 100 项，达到上限需要维护者先审查归档方案。版本锁定还会记录提交和可用的包摘要。
- `pnpm run marketplace:verify --tag <标签> --count <本批数量> --signer <公钥指纹>` 从客户端默认公开地址验证指定批次。交叉验证 Windows ARM64 批次时追加 `--arch arm64`。预演会按目标架构分组，在隔离的宿主测试中模拟对应 CPU，验证签名、兼容性和安装。验证不启动插件业务程序，不访问实际安装记录。原生窗口和播放联动还需在对应设备上验证。

## 签名和密钥管理

批量发布使用 Ed25519。Windows 本机签名助手使用 Electron safeStorage，密钥与当前 Windows 账户绑定。密钥文件及其配套的 `Local State` 位于 `%LOCALAPPDATA%\GuYanTools\marketplace-publisher`。不要将其加入仓库、发布包或日志。新市场首次初始化可显式传入 `--init-key`。已签名市场必须继续使用同一密钥。不要用新建密钥代替旧密钥，无法读取时应先恢复发布环境。

受控环境也可通过 `GUYANTOOLS_CATALOG_SIGNING_KEY` 注入受保护的 Ed25519 PKCS#8 PEM。仅向可信的发布步骤注入，避免传给第三方构建脚本。目录签名基于移除 `signature` 后的原始顺序 JSON 序列化结果，包签名基于插件 ID、版本、小写 ZIP SHA-256 三行文本。已签名包的签名保存在市场条目中。

在用户独立核对并固定目录公钥之前，签名有效的目录会显示公钥尚未受信任。自动补丁只适用于启用了该策略的可信在线目录，且版本、来源、权限和能力符合限制。用户手动授权、运行时隔离和应用的签名策略继续生效。

## 独立插件投稿

独立仓库用 [插件发布配置](../PLUGIN_SYSTEM_CAPABILITIES.md) 设置 `repository`、`marketplace`、`catalogMode` 和 `releaseAsset`。Worker 与原生 CLI 都使用独立生产树创建版本标签，开发分支与 Git 暂存区保持原样。签名市场要求使用 GitHub Release 及作者的 `GUYANTOOLS_PLUGIN_SIGNING_KEY`。

投稿模式创建 `submissions/<id>-<version>.json` 的 PR。维护者从可信的 GuYanTools 检出目录检查发布者、代码、原生文件及权限，将投稿文件放到本地后运行以下命令。

```powershell
pnpm run marketplace:approve --input <投稿文件路径>
pnpm run marketplace:approve --input <投稿文件路径> --apply
```

预演读取发行提交中的清单，验证原作者签名和包摘要，然后通过宿主在临时目录安装。只有维护者明确执行 `--apply` 才会重签目录并上架。投稿 PR 本身不改变市场。作者更换密钥时需单独审核。独立插件直接写入已签名市场还需要允许直发、仓库写权限与匹配的目录私钥。
