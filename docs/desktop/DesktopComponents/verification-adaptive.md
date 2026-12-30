# 桌面组件自适应版验收

2026 年 12 月 29 日，Windows x64。对应[规格](spec.md)、[计划](plan.md)、[内置化需求](requirements.md)和[插件文档](plugin-api.md)。[V2](verification.md)保留 Coodesker 参考记录、图标源与原生引擎的首次对照。[V3](verification-v3.md)记录主屏 3440 × 1440 的上一轮结果。主屏分辨率变化后，本次重新校验了 Explorer 的实际顺序和坐标，并在新的双屏工作区重新采样。

## 使用和交付

发行目录为 `desktop/out/desktop-components-adaptive-20261229/`。在主应用打开“桌面组件”，也可从“设置 → 基础设置 → 管理桌面组件”进入。右上角可打开独立设置，宽度不足时按钮显示“独立窗口”。页面和独立窗口共用一份原生状态。关闭页面会释放订阅，组件继续运行。

| 产物 | 说明 |
| --- | --- |
| `GuYanTools-0.1.0-setup-x64.exe` | NSIS 安装包，217691497 字节 |
| `win-unpacked/GuYanTools.exe` | 免安装入口，须保留同目录的资源和依赖 |
| `win-unpacked/resources/desktop-widgets/bin/desktop-widgets.exe` | 宿主自动启动的 Rust/Slint 引擎。独立离线预览可使用 `--preview` |
| `plugins/desktop-focus.zip` | 今日专注和目标进度，分别使用交互式 Remote UI 和声明式命令 |
| `plugins/desktop-resources.zip` | 系统用量，需明确批准 `system.metrics.read` |
| `plugins/desktop-lyrics.zip` | Rust 原生歌词窗口，运行前核对可执行文件来源 |
| `verification/` | 原始测试、屏幕校准、耗时、资源样本、截图和构建文件摘要 |
| `SHA256SUMS.txt` | 安装包、引擎、示例等 11 个文件的 SHA-256 |

安装包 SHA-256 为 `707eda3684e7d78e0452b2127c62611cf2b8047a273c9631a6c276517c2ad52e`，SHA-512 与 `latest.yml` 相符。原生 EXE 的 SHA-256 为 `e49d9ce7aa9f0d8a3b15fa51ac41adc58fc4ff29629aa874a6308d3e888a34b1`，Cargo release、开发资源、Forge、免安装目录和安装包提取文件一致。安装包和免安装目录的 `app.asar` 一致。另行核验了 Forge 的主进程、页面、Web 组件 HTML、专用 preload 与原生管道命令。插件 ZIP 独立交付，已解压、校验并用解压目录注册。

## 逐项验收

| 场景 | 覆盖与结果 |
| --- | --- |
| AC-1 启动与升级 | 宿主验证内置来源、同名来源拒绝覆盖、保留启动设置、旧布局兼容和单进程恢复。安装包资源在全新隔离配置下启动，进入空布局并打开独立窗口，原生进程代次不变。 |
| AC-2 盒内显示 | 两个盒子和一个映射目录各自选择视图和排序，按名称、修改时间、分类、后缀或大小切换后可回到跟随全局。验证另一盒的内容、规则、位置和归属不变。临时目录真实写入后两个映射按各自规则重排，重启保留结果。测试了导入导出、越界枚举、非文件卡片和过期请求。 |
| AC-3 图标与文件 | 覆盖个人和公共桌面同名、虚拟项目、多选反向框选与跨盒拖放、菜单与打开事件的路径校验、解散、重命名、撤销冲突、损坏快照恢复。目录通知静默 200 ms 合并，连续写入最长 900 ms 交付。模拟文件和临时目录承担写操作。真正磁盘移动需预览、勾选和确认。 |
| AC-4 大目录 | 一万项隔离模型首批只请求 32 个图标。分组 3.353 ms，首次准备显示行 57.2 µs。40 次跨段滚动的准备工作 P95 为 42.9 µs，25 次排序切换 P95 为 4.504 ms。样本按名称有序，不包含实际一万次 Shell 提取或物理呈现。过期图像工单被拒绝。 |
| AC-5 扩展授权 | 受限 Worker 逐次核验声明、授权和运行时。缺少、撤销权限或过期实例均拒绝读取。只返回时间和整机 CPU、内存百分比。首次及长间隔后的 CPU 值为空。同一秒复用采样，服务本身不常驻计时器。 |
| AC-6 端到端 | 实际加载 NSIS 提取的主进程、主页面、preload、原生 EXE 和桌面 Web 页面。两个独立 Web 窗口共享 Worker 状态，点击后从 0 到 2，隐藏、恢复和停用后按预期释放或保留。受限资源插件显示真实数据并增量刷新。原生歌词另由宿主测试验证注册、打开、显隐和停用。 |

### 窗口、缩放与屏幕变化

- 主应用实际 Electron 窗口按 480 × 440、820 × 430、1200 × 821 往返，配置区分别为 480 × 402、820 × 391、1200 × 782。标题栏保持单行，当前便签不变，受测容器无横向溢出。模拟内容另覆盖六个页面、356 至 1432 逻辑像素宽、深浅色、分组和下拉菜单。下拉框根据完整列表高度选择展开方向，实点“大文件优先”和“按文件类型”均成功。
- 独立设置在宽度小于 900 或高度小于 590 逻辑像素时切换紧凑导航，最小为 540 × 360。Slint 软件渲染检查全部八个页面和名称草稿，实点保存。真实 Windows 测试将独立设置缩到 680 × 430、820 × 510 再恢复，核对原生卡片创建、折叠、隐藏、重新显示、重启和展开。早期脚本模拟鼠标移动时偶发折叠超时。改为限定测试 PID 直接投递按下与释放，连续八轮通过，另有 Windows 消息测试覆盖移动、按下、释放及鼠标命中。
- 原生卡片通过 Windows 显示器、工作区和 DPI 通知触发重算，保留已有的屏幕巡检。切换时取消旧拖动和框选，按工作区重算可见列、预取行和物理图标大小。临时缩小、拔屏和重连使用测试控制器的负坐标工作区及 100%/150% 缩放输入，原始逻辑尺寸、目标槽位和文件归属保持不变。临时避让只在空间足够时进行，手动摆放会更新偏好。
- Web 窗口只在有固定实例时订阅显示器变化。事件合并 100 ms，手动移动合并 350 ms 保存。对实际 BrowserWindow 注入 560 × 482、780 × 530、560 × 482 三次临时工作区，检查两个窗口不重叠、内容不丢失、还原后尺寸与坐标一致。原有两张卡还原时均未出现像素漂移。未更改用户系统的真实显示模式。
- 仅按批次索引关联 MSAA 时，新的显示布局出现了 320 个不同顺序的项目，322 项共用 312 个不同坐标。修复后用实测偏移和物理位置匹配，重叠时再查 Shell 的 PIDL。遇到不完整结果回退为逐项读取。四次独立交替核对名称、路径、身份和单元格均一致，另与可访问性接口核对 322 项，保持 1 像素的位置容差。
- 选中背景为 RGB (96, 177, 255)，不透明度从 88/255 降至 39/255。DirectComposition 与 GDI 在松开框选后得到相同像素，浅色背景最大通道变化 23。收纳盒移动保留半透明分层窗口，不截图或执行延迟壁纸模糊。受控背景先红、移动到蓝、原地换回红，采样依次为 (237,123,126)、(113,129,247)、(237,123,126)，无前景重绘。自定义图片模糊仍保留。

## 性能

Windows x64，两块 2560 × 1440 显示器均为 125% 缩放，副屏原点 (101, -1440)，322 个桌面项目，物理图标 60 像素。对照组为此次实时背景改造前保留的版本，两边均为 release 测试程序。交替运行八轮，每轮每版移动 600 步、框选 120 步。数据为各轮指标排序后第 4 和第 5 项的平均值。原始日志和最小、最大值见 `verification/comparison.json`。

| 指标 | 对照版 | 自适应版 |
| --- | ---: | ---: |
| 每步移动提交中位数 | 0.534 ms | 0.493 ms |
| 每轮移动提交 P95 的中位数 | 0.910 ms | 0.851 ms |
| 稳定后再次提交 | 15.814 ms | 0.0025 ms |
| 每轮等尺寸移动重绘 | 0 次 | 0 次 |
| 图标和标题就绪，冷缓存 | 564 ms | 453.5 ms |
| 图标和标题就绪，热缓存 | 224 ms | 168.5 ms |
| 框选提交 P95，冷缓存 | 0.332 ms | 0.320 ms |
| 框选提交 P95，热缓存 | 0.313 ms | 0.331 ms |

冷缓存仅清空隔离的应用缓存，保留系统缓存。16 组冷、热配对均完成 322/322 图标，通用占位图为 0。对照版与新版热缓存框选 P95 范围分别为 304–407 µs 和 304–343 µs，此次中位数增加 18 µs。单次耗时受并发负载影响，另一次 Windows 专项的首次冷读为 1101 ms。移动对照统计原生分层卡片的位置提交，框选统计选择逻辑及图层提交，不含鼠标采样、DWM 排队或屏幕显示延迟，不能折算为 FPS。

## 开销和限制

隔离原生进程各状态测两次，每次预热 1 秒、观察 20 秒。CPU 百分比以一个逻辑核心为 100%。内存为该进程的总量，未启用桌面图标接管和设置窗口，不包括 Electron、Wallpaper Engine 或 Web 组件进程。原始值见 `verification/native-idle.json`。

| 原生引擎状态 | 单核 CPU | 私有内存 | 工作集 |
| --- | ---: | ---: | ---: |
| 空布局 | 0.078–0.156% | 8.98–9.20 MiB | 26.14–26.32 MiB |
| 动态壁纸 | 0.078–0.234% | 11.58–11.74 MiB | 31.95–32.10 MiB |
| 动态壁纸与时钟 | 0.156–0.391% | 11.86–12.01 MiB | 32.62–32.75 MiB |

Web 组件另用 15 秒样本观测。资源监视窗口私有内存 36.85 MiB，同期共享池进程 65.39 MiB。专注与声明式进度同时打开时两个窗口分别为 36.80 和 25.68 MiB，同期池进程为 60.07 MiB。这些数值不能直接视为单个组件增量。短时间 CPU 的零值受计数精度影响。详细数据见 `verification/application/web-samples.json`。常驻轻量时钟与壁纸使用内置原生卡片。

- 已验证本机会话内运行的 Wallpaper Engine 发现、按钮分发、独立测试进程接收固定参数、失败与缺失程序处理。未操作当前实际播放列表。
- 没有切换用户真实 Explorer 图标显隐、重启 Explorer、改动桌面文件、执行真实文件菜单命令、改变物理屏幕模式或拔插设备。真实独占接管和异 DPI 硬件热插拔仍需专机验证。
- 没有执行系统级安装、卸载或发布。打包期间 Vite 提示大分块，electron-builder 报部分传递依赖版本未找到，7-Zip 提示 NSIS 内嵌归档末尾有数据。目标资源完整提取，哈希与隔离联调均已复核。
- 第三方 Rust 窗口由插件自行布局与控制，以本机用户权限运行。Web 组件采用受限 Worker、隔离 preload 和宿主窗口。多屏空间不足以安放全部卡片时仍可能存在重叠。

## 可复现验证

在仓库根目录使用 pnpm 10.33.0。测试读取真实 Explorer 的专项要求稳定的交互式 Windows 桌面，发现测试需要正在运行的 Wallpaper Engine。以下命令保留两项有侵入性的测试为跳过状态。

```powershell
$manifest = 'native_apps/apps/desktop-widgets/Cargo.toml'
cargo fmt --manifest-path $manifest --check
cargo clippy --manifest-path $manifest --locked --all-targets -- -D warnings
cargo test --manifest-path $manifest --locked
cargo test --manifest-path $manifest --locked --release
cargo test --manifest-path $manifest --locked --release -- --ignored --test-threads=1 --skip native_icons_can_be_hidden_and_restored --skip native_file_menu_can_open_and_dismiss_on_a_nonactivating_owner --nocapture
pnpm run build:guyantools-plugin
pnpm --dir desktop run build:app
pnpm --dir examples/desktop-resources run build
pnpm --dir examples/desktop-focus run build
node desktop/test/plugin-platform/desktop-widgets-electron.cjs
```

若要直接验证已打包的资源，把 `GUYANTOOLS_TEST_DESKTOP_APP_ROOT` 指向含完整 `resources` 的解包目录。两个 Web 插件根目录通过 `GUYANTOOLS_TEST_FOCUS_DIR`、`GUYANTOOLS_TEST_RESOURCES_DIR` 指定。设置 `GUYANTOOLS_TEST_DESKTOP_SHOTS` 为新目录即可留存截图。Python 采样可用 `GUYANTOOLS_TEST_DESKTOP_METRICS_SECONDS` 指定秒数。完整聚焦测试范围见 `verification/tests.json`。

| 检查 | 实际结果 |
| --- | --- |
| 原生引擎 | Rustfmt、严格 Clippy、Debug 与 Release 各 95 通过，另 14 个 Windows 专项通过，2 项未运行 |
| 应用宿主 | 14 份测试文件，149 通过、11 条件跳过。安装包 EXE 的 Windows 子集另外执行 4 项通过 |
| 配置页面与窗口 | 8 份测试文件，45 通过。定向 Vue 类型检查和 ESLint 通过，选择器专测 15 通过 |
| 插件和工具 | SDK 280、Vite 9、CLI 原生 9、示例 Worker 5、原生歌词 4、Node 构建计划 17 通过 |
| 全仓检查 | TypeScript 仍有 31 项，涉及诊断、音乐和可视化、任务切换和插件市场测试。完整 CLI 38 通过、2 失败，涉及浏览器、SSH、FTP、知识库、待办的元数据差异以及 `knowledgeEditors: []` 的旧拒绝预期 |
