# Windows 桌面组件验证记录（V2）

> 本文保留 2026 年 12 月 28 日的实现和测量条件。当前入口、实时合成、Web 扩展、复测与发行包见 [V3 验证记录](verification-v3.md)。

验证日期为 2026 年 12 月 28 日。范围见[需求](requirements.md)、[实施计划](development-plan.md)和[第三方接入接口](plugin-api.md)。

## 使用与共存

应用入口为“设置 → 基础设置 → 桌面组件”。新配置随应用启动，初始布局为空。进入“打开桌面组件设置 → 我的桌面”，新建收纳盒或按类型整理。只有可见的桌面收纳盒会触发图标接管。文件夹映射、系统资源卡和便签可单独使用。

当另一程序维护可见的桌面列表时，设置页提示“其他程序管理图标”，保留收纳盒，暂停图标接管。另一程序退出后引擎会重新检测。隐藏或停止组件会撤下覆盖层，按接管前的状态恢复 Explorer。停止不修改随应用启动偏好。当前运行中的旧版进程需要下次启动才会加载新版。

## 性能对照

Windows x64，Rust 1.100.0 的 release 构建。两块 2560 × 1440 显示器均为 125% 缩放，副屏工作区原点为 (101, -1440)。同一份 Explorer 视图有 323 项，测试物理图标尺寸为 60 像素。旧版取自本轮修改前留存的源码副本，增加了相同路径的测量入口。交替运行旧版和新版三轮，每轮新版先使用独立的空应用缓存，再读取这一轮写入的缓存。没有清空 Windows Shell 或系统文件缓存。

| 指标，三轮中位数 | 旧版 | 新版空缓存 | 新版热缓存 |
| --- | ---: | ---: | ---: |
| 读取 Shell 布局 | 204 ms | 167 ms | 238 ms |
| 第一个图标像素就绪 | 283 ms | 176 ms | 241 ms |
| 半数图标就绪 | 775 ms | 355 ms | 267 ms |
| 全部图标和标题就绪并提交 | 1352 ms | 520 ms | 323 ms |
| 框选单次更新 P95 | 20.530 ms | 0.173 ms | 0.170 ms |

各轮从开始读取布局计时，含图标、标题及最后一次图层提交。新版总耗时分别缩短约 62% 和 76%。本机热缓存的 Shell 枚举阶段波动较大，所以首个图标到达时间仍可能晚于空缓存。它不等于用户看到接管层的时刻。首次挂载在图标和标题就绪前保留原桌面，最长等待两秒。新版六次均完成 323 项，应用通用占位图计数均为零。这项计数无法判定 Windows 自身返回的文件类型图标是否属于通用图标。

| 轮次 | 旧版总耗时 / 框选 P95 | 新版空缓存总耗时 / 框选 P95 | 新版热缓存总耗时 / 框选 P95 |
| --- | ---: | ---: | ---: |
| 1 | 1522 ms / 19.914 ms | 520 ms / 0.170 ms | 323 ms / 0.170 ms |
| 2 | 1345 ms / 20.530 ms | 526 ms / 0.173 ms | 333 ms / 0.168 ms |
| 3 | 1352 ms / 21.515 ms | 518 ms / 0.181 ms | 320 ms / 0.173 ms |

框选使用屏幕外原生窗口，沿同一路径扩展 120 步。每轮单独计算更新选择状态和提交渲染的 CPU 耗时 P95，然后取三轮中位数。新版六次均使用 DirectComposition。测试未计入鼠标采样、Slint 定时器等待、DWM 排队和物理显示延迟，不能换算成实机帧率。另在屏幕内可控的原生窗口检查了硬件和强制 GDI 两条路径的像素、点击穿透、框外不变与清除效果。

## 图标清晰度

用临时 ICO 构造彼此独立的红色 16 像素帧和蓝白条纹 256 像素帧，再创建指向该资源的真实 Windows 快捷方式。48、60、96、128 像素输出在高度三分之一处均测得 31 次条纹边缘切换，超过测试阈值 29。替换目标文件后，即使快捷方式自身不变，旧图也不会命中。源文件本身只提供低清图时无法恢复不存在的细节。

磁盘缓存只写散列键、时间、尺寸和图标像素，不写标题、原始路径、文档预览或壁纸。Shell 的首次 PIDL 请求失败时，工作线程在队尾用解析名再试一次。失败占位图不会写入磁盘缓存。手动刷新会丢弃当前图标请求并重新提取。

## 分层验证

| 验证范围 | 结果 |
| --- | --- |
| Rust 默认套件 | debug、release 各 75 通过，10 个 Windows 专项默认忽略。格式检查和 Clippy 严格模式通过 |
| 原生 Windows 专项 | 选跑 8 项全部通过。323 个 Explorer 项按身份与辅助功能坐标匹配，覆盖真实桌面宿主窗口、双屏点击、拖动预览、两种框选绘制和延迟显隐确认 |
| 目录与布局 | 临时目录验证 IOCP 连续写入、批量增删、重命名和仅大小写变化，两个映射与完整扫描结果一致。覆盖手动归属、虚拟项、多选、满屏回滚、布局导入、异常快照和移动撤销 |
| Electron 主进程 | 4 份测试文件共 55 项通过，10 项按环境跳过。覆盖安装来源、升级保留状态、启动偏好、重名冲突、清单和授权 |
| Electron 渲染层 | 3 份测试文件共 17 项通过。新设置组件单独执行 vue-tsc 通过。另在独立 Electron 窗口加载真实 Vue 组件、样式和模拟宿主，两种宽度下六个控件均可点击并发出预期操作，没有横向溢出 |
| 原生宿主端到端 | 3 项通过。使用从最终 NSIS 解出的桌面引擎、独立编译的歌词示例和内存存储。覆盖自动恢复、设置窗口复用 PID、创建和折叠资源卡、恢复、退出、歌词窗口显隐与停用撤销贡献 |
| 插件工具链 | SDK 276 项通过。plugin-vite 清单测试 1 项通过。CLI 原生套件 9 项通过，歌词示例 doctor 返回 1 项桌面贡献、0 个错误。歌词 Rust 测试 4 项通过 |
| 构建与资源 | Node 测试 17 项通过，含锁定的 EXE 替换及失败回滚。桌面构建、Forge 和 NSIS 成功。已检查安装包、两种解包目录的主进程和设置页入口、清单与原生 EXE |
| 代码检查 | 相关文件的 oxlint 和 git diff 空白检查通过。未跟踪的引擎源码另用修改前副本作目录差异检查 |

## 复测命令

从仓库根目录使用 pnpm 10.33.0。以下 Windows 测试会创建临时窗口。建议在没有其他 GUI 自动化操作的会话中串行运行。

```powershell
$manifest = "native_apps/apps/desktop-widgets/Cargo.toml"
cargo fmt --manifest-path $manifest --check
cargo clippy --manifest-path $manifest --locked --all-targets -- -D warnings
cargo test --manifest-path $manifest --locked
cargo test --manifest-path $manifest --locked --release
cargo test --manifest-path $manifest --locked --release -- --ignored --test-threads=1 --skip native_icons_can_be_hidden_and_restored --skip native_file_menu_can_open_and_dismiss_on_a_nonactivating_owner --nocapture
cargo test --manifest-path $manifest --locked --release desktop_render_probe -- --ignored --nocapture
```

`desktop_render_probe` 输出当前实现的各阶段时间、占位图数、合成后端和 120 步统计。旧版数据来自本次改动前的隔离副本，仓库未引入第二套旧引擎。

```powershell
pnpm run build:guyantools-plugin
pnpm --dir packages/plugin-sdk run test
pnpm --dir packages/plugin-vite exec vitest run tests/manifest.test.ts
pnpm --dir packages/plugin-cli exec vitest run tests/native.test.ts
pnpm run guyantools-plugin native doctor --source --root native_apps/apps/desktop-lyrics
node --test scripts/native-app.test.cjs scripts/start-desktop-incremental.test.cjs
pnpm --dir desktop exec vitest run --config vite.main.config.mts src/main/plugin-host/contribution_assembler.test.ts src/main/plugin-host/manifest_resolver.test.ts src/main/plugin-host/native_installation.test.ts src/main/plugin-host/native_windows.test.ts
pnpm --dir desktop exec vitest run --config vite.renderer.config.mts src/windows/main/pages/Plugins/DesktopComponentsSettings.test.ts src/windows/main/pages/Plugins/native_window_actions.test.ts src/windows/main/pages/Plugins/PluginSettingsPanel.test.ts
pnpm --dir desktop run build:app
```

原生宿主测试需要 Python 3 读取指定 PID 的窗口。桌面歌词使用已构建插件目录，按需先执行 `pnpm run native-app:build desktop-lyrics`。可设置 `GUYANTOOLS_TEST_DESKTOP_APP_ROOT` 指向包含 `resources/desktop-widgets` 的解包目录，设置 `GUYANTOOLS_TEST_DESKTOP_LYRICS_ROOT` 指向已构建的示例插件根目录。

```powershell
$env:GUYANTOOLS_TEST_NATIVE_WINDOWS = '1'
$env:GUYANTOOLS_TEST_DESKTOP_CARDS = '1'
pnpm --dir desktop exec vitest run --config vite.main.config.mts src/main/plugin-host/native_windows.test.ts -t 'restores desktop-widgets|restores a desktop-widgets|contributed desktop-lyrics' --reporter=verbose
```

## 本机产物与复核

本轮发布输出使用独立目录 `desktop/out/desktop-components-20261228`。构建 Forge 使用 `FORGE_OUT_DIR` 指定其中的 `forge` 子目录，electron-builder 使用 `--config.directories.output` 指定本轮发布目录。没有发布或执行安装程序。

| 相对路径 | 用途 |
| --- | --- |
| `GuYanTools-0.1.0-setup-x64.exe` | Windows x64 安装包，217528510 字节 |
| `win-unpacked/GuYanTools.exe` | 免安装目录的程序入口 |
| `plugins/desktop-lyrics` | 可通过本地目录注册的第三方原生示例 |
| `verification/benchmark.json` | 三轮旧版及新版空缓存、热缓存的测量输出 |
| `verification/icons` | 四种尺寸的清晰度测试输出 |
| `verification/settings-520.png`、`verification/settings-1110.png` | 隔离渲染窗口截图，含模拟的运行状态 |

- 安装包 SHA-256 为 `804f20c90fd5456c2acaf304d06d1b9f701035179b1fb6df0a933631f5416d39`。SHA-512 与 `latest.yml` 相符。
- 桌面引擎 SHA-256 为 `ab09313f374f496263abf899ee6701080b399a56b545b8b9138df900b96b0514`。Cargo release、开发资源、Forge、win-unpacked 和安装包中解出的 EXE 五者一致。安装包内的 `app.asar` 与 win-unpacked 逐字节散列一致。
- 桌面歌词示例 EXE SHA-256 为 `f738b5aeb4fc3e8f38e668f4517d3a6ff0e3eb3563b37c89e609f682871cb17a`。该示例另行分发，由用户自行决定是否注册。

## 参考依据

参考用户提供的 `E:/ReverseProjects/coodesker/COODESKER_REVERSE_ANALYSIS.md`。zword 在允许的 samples 目录分析与安装文件 SHA-256 一致的副本，未修改安装文件或工具的导入范围。仅将观察到的调用与对象关系用于架构参考。无符号反编译不能证明私有函数的全部语义。

| 参考对象 | 实际观察 |
| --- | --- |
| Native-x64.dll | SHA-256 为 `c2a61f5b6021aec1c2d475176e4b33fb3b6e9d7519c306a1fd65880b07748cc2` |
| coodesker-x64.exe | SHA-256 为 `27a4276b397c1865735783d5526f14798ecbdf4213a75497c3bf4d46af80b745` |
| `0x1801B4361`、`0x1801B4800`、`0x1801B5190` | 目录请求、完成端口、8 KiB 缓冲、续订与约 200 ms 批处理 |
| `0x1801B6DC0`、`0x1801B7960` | 虚拟桌面和显示器工作区 |
| `0x180239450`、`0x18022A710` | 按尺寸选图、Shell 文件信息与 PIDL |
| `0x18025E480`、`0x18025FF30` | 额外桌面列表与 Explorer 自身视图 |
| `0x18027E590`、`0x1801A7000` | 缓存绘制、局部更新与 Shell 拖放项目 |

## 未覆盖和已知限制

- 验证期间 Coodesker 正在运行。没有停止它、重启 Explorer、切换真实桌面图标显隐、搬动实际桌面文件或在系统菜单执行命令。两个会改变全局状态或弹出交互菜单的专项未运行。真实独占接管、其他管理器退出后的自动接管、Explorer 进程重启恢复和不同 DPI 显示器间的实机迁移仍需独立环境验证。
- 第三方桌面窗口目前使用原生协议 v1。Remote UI 和声明式贡献通过清单与目录验证，尚无桌面渲染器。原生程序以当前用户身份运行。
- 全仓库 `pnpm run typecheck` 返回 31 条错误，位于开发诊断、音乐播放与可视化、任务切换和插件市场测试等文件。另一次扩大范围的 Vue 检查包含既有页面类型错误。桌面组件独立 Vue 检查通过。
- 完整 plugin-cli 测试 38 通过、2 失败。工具链一致性检查报告浏览器、SSH、FTP、知识库和待办的权限、事件及文档差异。降级检测期望拒绝 `knowledgeEditors: []`，当前 plugin-vite 在不声明桌面组件时也接受它。
- 构建时 electron-builder 报部分传递依赖在磁盘上未找到，Vite 提示大分块。读取 NSIS 内嵌归档时 7-Zip 提示末尾还有数据，所选文件均已成功解出并复核。尚未在干净系统完整执行安装和全应用回归。
