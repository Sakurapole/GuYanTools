# 桌面组件内置化与插件接入实施计划

2026 年 12 月 29 日的[实施计划](plan.md)补充本计划中的文件视图、分组更新、权限、资源监视示例和测试路径。

## 1. 实施结论

本计划把现有 `native_apps/apps/desktop-widgets` 从“用户可安装的原生插件”提升为“宿主默认注册的内置桌面引擎”。Rust/Slint 桌面整理实现继续作为 Windows 接管层，Electron 主进程负责内置注册、打包资源、插件贡献聚合、权限和生命周期。第三方组件沿用现有 Plugin Host 与 Native Runtime，不直接复制 Coodesker 的 Shell 逻辑。

## 2. 阶段划分

### 阶段一：契约与文档

- 新增桌面组件需求文档和本实施计划。
- 在 `packages/plugin-sdk` 增加 `desktopWidgets` 类型、尺寸、展示方式和校验函数。
- 在桌面端 `PluginManifest`、`PluginContributes`、`PluginContributionsSummary` 中增加桌面组件描述。
- 在 plugin-cli manifest schema 中加入 `contributes.desktopWidgets`。

### 阶段二：内置桌面引擎注册

- 增加内置桌面插件 ID 常量和资源根路径解析。
- 启动时解析 `resources/desktop-widgets/guyantools.plugin.json`，以 `installSource.type = "builtin"` 写入 registry。
- 允许该内置 native-ui 记录保留，其他退休的 bundled native plugin 仍按现有清理逻辑处理。
- 默认启用并设置 `runOnStartup`，但保留用户关闭显示和关闭自动启动的设置入口。
- 将桌面组件原生程序加入 electron-builder 和 Forge 的 `extraResources`，开发模式在 `desktop/resources/desktop-widgets` 使用相同目录结构。

### 阶段三：第三方桌面组件接入

- 校验 `contributes.desktopWidgets` 的组件 ID、标题、尺寸、展示方式、入口和窗口关联。
- `native` 组件必须关联 `nativeUi.windows` 中的 `role = "desktop-widget"`。
- `card` 复用 Slint 卡片容器。数据和按钮命令可由受限 Worker 或 Rust 插件处理。宿主负责声明校验、实例隔离、按需刷新及授权变更。
- `remote` 复用 Remote UI v1，`declarative` 通过命令和受限视图呈现。由宿主创建独立沙箱窗口并验证每个实例的拥有者。Worker 打包索引分开记录首页和桌面组件。
- 工作区切换、隐藏、停用或卸载时回收会话和窗口。再次显示时只恢复已固定且仍获授权的组件。所有者可通过 `api.desktop` 读取或更新自己的位置，文件拖放仍由内置引擎处理。

### 阶段四：验证与迁移

- 增加 SDK、manifest resolver、contribution assembler 和 builtin registration 单元测试。
- 运行 Rust 桌面组件测试，验证 Explorer 相关测试只在 Windows 条件下启用。
- 运行桌面端聚焦 Vitest、plugin-sdk 测试、plugin-cli 测试和 desktop build。
- 在 Windows 上做真实启动、收纳盒、图标刷新、隐藏恢复和第三方原生桌面组件冒烟验证。
- 记录当前工作树中与本需求无关的既有失败，不把它们归因到本次改动。

## 3. 代码落点

| 区域 | 文件或目录 | 目的 |
| --- | --- | --- |
| 契约 | `packages/plugin-sdk/src/desktop_widgets.ts` | SDK 类型、校验和展示方式 |
| SDK 导出 | `packages/plugin-sdk/src/index.ts` | 对外导出桌面组件 API |
| 宿主契约 | `desktop/src/contracts/plugin_host.ts` | manifest、贡献摘要和 runtime 类型 |
| manifest 校验 | `desktop/src/main/plugin-host/manifest_resolver.ts` | 解析和拒绝非法桌面组件声明 |
| 贡献聚合 | `desktop/src/main/plugin-host/contribution_assembler.ts` | 返回已启用且已批准的组件 |
| 内置注册 | `desktop/src/main/plugin-host/index.ts` | 注册和启动内置桌面引擎 |
| 打包 | `desktop/electron-builder.config.cjs`、`desktop/forge.config.ts` | 携带内置原生资源 |
| schema | `packages/plugin-cli/src/commands/schema.ts` | 插件开发工具提示和校验 |
| 双端设置 | `desktop/src/contracts/desktop_widgets.ts`、`desktop/src/main/plugin-host/desktop_control.ts`、`src/controller/bridge.rs` | 白名单操作、版本检查、认证管道 |
| 主应用页面 | `desktop/src/windows/main/pages/DesktopWidgets/` | 管理、整理、样式、文件、偏好与扩展 |
| Web 窗口 | `desktop_windows.ts`、`remote_widget_sessions.ts`、`windows/desktop-widget/` | 工作区固定、隔离展示、回收 |
| 示例 | `examples/desktop-focus`、`native_apps/apps/desktop-lyrics` | Web 和 Rust 插件 |
| 测试 | SDK、宿主和原生目录，`desktop/test/plugin-platform/desktop-widgets-electron.cjs` | 契约、持久化、交互与性能 |

## 4. 生命周期设计

1. `PluginHost.initialize` 先初始化 registry，再注册内置桌面引擎。
2. 内置记录通过现有 permission manager 和 manifest resolver 校验。
3. `restoreEnabledPlugins` 恢复贡献和命令，`runStartupPlugins` 按 `runOnStartup` 启动 native runtime。
4. 内置桌面引擎保存布局和 Explorer 覆盖位置，宿主不复制桌面文件。
5. `PluginHost.dispose` 先关闭 Web 桌面窗口，释放其订阅，再停止原生运行时与其他服务。
6. 第三方组件停用时终止对应运行时，撤销贡献，释放订阅。原生窗口的持久化位置由第三方管理。

## 5. 性能策略

- 目录以一代映射共用一个 IOCP。每个目录持有一个 8 KiB 异步请求，收到通知先续订，再合并同一路径变化。静默 200 ms 或持续写入 900 ms 后交付，溢出、异常记录和归档层变更触发重新扫描。
- 独立 COM 线程读取 Explorer 的 `IFolderView2`。只采用 Explorer 自有的 `FolderView`，用辅助功能接口校准单元格。另有四个工作线程处理图标、标题和背景，不在鼠标移动期间调用 Shell。
- 快捷方式优先提取本地 256 像素资源，其他对象使用 Shell 图像列表或仅限图标的图像工厂。按物理尺寸、文件和快捷方式目标版本缓存，失败重试与过期结果分开处理。磁盘最多 24 MiB、2048 项，时效 24 小时。
- 框选时仅提交选择层，由 DirectComposition 合成填充、边框和选中项。不可用时使用透明 GDI 窗口。选择底色为 RGB (96, 177, 255)，不透明度为 39/255。Windows 合成现有的半透明窗口，等尺寸拖动只提交位置，松手无截图和延迟模糊。
- 网格按工作区、设备标识、实测间距与局部槽位恢复。跨屏拖放先为全部项目预留槽位，成功后再应用位置与收纳归属。

## 6. 风险与缓解

| 风险 | 缓解 |
| --- | --- |
| 内置插件与用户已有同 ID 本地插件冲突 | 内置注册检测来源冲突并拒绝覆盖用户路径，提供明确错误 |
| 打包产物缺少原生程序 | 在构建和 afterPack 中检查 manifest 与 Windows 可执行文件 |
| Explorer 句柄或多显示器坐标变化 | 保持工作区标识和重试挂载，真实 Windows 冒烟测试覆盖 |
| 第三方组件越权 | manifest 入口校验、权限审批、窗口角色校验和插件 ID 隔离 |
| 现有脏工作树包含无关改动 | 只修改本计划列出的文件，验证时按归因报告结果 |

## 7. 完成定义

- spec 和 plan 文档已落地并与实现边界一致。
- `guyantools.desktop-widgets` 在开发和打包路径都能作为 builtin 解析。
- `contributes.desktopWidgets` 能被 SDK、CLI schema、宿主 resolver 和 assembler 一致识别。
- 关键单元测试和聚焦构建通过，Windows 专项验证结果被单独记录。

## 8. 本次实现状态

Windows 内置引擎和图标重构见[原生验收](verification.md)。主应用专页、共用的原生设置窗口、实时背景、动态壁纸、时钟、Remote UI、声明式和 Rust 原生扩展见[V3 验收](verification-v3.md)。原生窗口仍以插件进程为控制单位。

## 9. 原生重构计划（2026-12-28）

1. 用 zword 复查用户提供的安装文件。保留哈希与关键调用位置，限定在桌面交互与性能。建立只读图标与框选基准。
2. 分离框选、图标数据和卡片的绘制。保持选择框和图标资源长期复用，按变更行提交，拖动期间避免同步阻塞。按屏幕建立网格，补足多选、取消与陈旧事件处理。
3. 拆分 Shell 读取与存储队列，重做按尺寸、身份、版本去重的图标服务，优先快速图和高清源。首屏与热缓存用同一组样本复验。
4. 以 ReadDirectoryChangesW 和 IOCP 重建目录监视，按作用域应用差量及重命名，加入积压上限、失效回退、关闭与回收测试。重构规则、手动归属、映射、自动排布与备份恢复。
5. 验证开发和发行产物来自新源代码。覆盖 Rust、内置启动、权限、插件兼容和打包路径，使用隔离存储测试生命周期。在本目录记录结果和未覆盖范围。

## 10. 主应用配置和实时桌面扩展计划

本节接续第 9 节。验收以需求第 18 节为准。

1. 对比旧版与新版。先记录当前 release 的框选耗时，给半透明窗口添加移动与下层变色探针。两条选区绘制路径共用透明度。移除隐藏窗口、全屏取样、等待 DWM 和软件模糊链路。
2. 桌面引擎单独拥有布局与文件操作。复用现有 Native Runtime 认证命名管道，增加仅限主窗口的配置通道。读取只返回必要字段，变更携带运行时代次、版本与稳定 ID。原生窗口和目录操作完成后合并通知，主页面只在可见时按需刷新。
3. 新增应用功能“桌面组件”和路由，保留原生设置入口。把原有多层设置拆为“我的组件、整理规则、外观、备份与文件、偏好、扩展组件”。区分虚拟整理与文件操作。每张卡就地改名、显隐、折叠和锁定。
4. 壁纸控制器和低频时钟单独制作、安装及授权。播放器命令仅在点击时由壁纸插件处理。所有桌面组件插件均不随主应用分发。对接插件宿主已批准的桌面贡献，为 Web 复用安全的 Remote UI/声明式呈现和 Worker，Rust 原生继续走已验证的原生窗口通道。实例要响应隐藏、卸载、权限撤销和工作区变化。
5. 运行 Rust、IPC、SDK、CLI、Vue 和构建测试。在独立 Electron 窗口验证宽窄布局、命令回写、错误态及后台资源释放。对最终安装包的桌面引擎、插件和配置入口复验。
6. 验证跨窗口草稿冲突、挂载中隐藏或移除、工作区变化和退出。一次配置订阅只保留一个等待请求，插件目录变化时不重新请求桌面快照。

### 页面设计

沿用主应用主题和系统中文字体，Geist 配合系统字体显示数字与短标签。浅色参考为页面 #F5F7FA、面板 #FFFFFF、正文 #162B3A、辅助文字 #567083、选择 #E4F3F7、动作 #087E93，运行时映射到现有主题变量。控件左对齐，列表与选中项共享一块工作区，窄窗口顺序排列。

```text
桌面组件                       刷新   显示   独立窗口
我的组件    整理规则    外观    备份与文件    偏好    扩展组件
我的组件     + 添加             选中组件名称   编辑
收纳盒 · 8 项                    显示   锁定   折叠
映射目录                         文件归属 / 文件夹 / 小组件操作
已安装扩展                       当前组件的外观和移除操作
```

审阅原有页面后，去掉占据操作区的固定风景示意图和重复的导航按钮。实际图标、归属、规则目标及是否写入磁盘比装饰性示意更重要。桌面组件页面与主程序共享主题，独立设置窗口仍可单独打开。

## 11. 收纳盒交互

按[收纳盒交互补充计划](plan.md#收纳盒交互补充计划)执行。复用现有 `desktop.control.v1` 通道。主应用将 `custom-color` 作为默认或单个组件的 RGB 背景色提交，将 `box-click-through` 作为指定文件盒的显式 0 或 1 提交。配置存于 `look.customColor` 和 `card.clickThrough`。标题编辑、标签捕获、分离预览与命中测试留在原生引擎。第三方插件的权限和声明不变。
