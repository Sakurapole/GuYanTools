# GuYanTools 首页插件卡片 Remote UI 实施计划

2026-12-17 · [目标规格](../specs/2026-12-17-plugin-home-remote-ui-spec.md) · [原型采样](../benchmarks/2026-12-17-plugin-home-remote-ui/samples.json) · [菜单截图](../benchmarks/2026-12-17-plugin-home-remote-ui/menu-comparison.png)

**当前状态**　Remote UI v1 已在本地工作树实现并完成自动化验证。[正式实现及验收记录](../verification/2026-12-17-plugin-home-remote-ui.md)列出功能、真实窗口、终端回归和资源采样。复选框表示该任务已交付，不代表已发布。T11 仍需补异构 DPI 实机检查，T18 保留为发布决策。

## 1. 交付顺序与并行边界

先在现有插件平台内建立从沙箱 Worker 到首页 DOM 的最小显示和事件往返，再接入 Vue 和音乐插件，最后验证高频交互、多插件负载与升级回退。所有路径均相对仓库根目录。新增模块名为建议名称，落地时沿用所在目录约定。

| 阶段 | 交付物 | 可并行工作 | 阶段完成条件 |
| --- | --- | --- | --- |
| P0 运行基础 | 契约、会话、宿主绘制、最小双卡示例 | T01 与 T02 可同步开始。T02 后 T03、T04、T05 分别开发，T06 集成 | 同一 Worker 的两张卡片独立显示、交互，菜单和网格移动不卸载 |
| P1 首个完整插件 | Vue 适配、样式与资源、控件、潮汐音乐 | T07、T08、T09 按契约并行，T10 迁移后执行 T11 | 全部音乐控件可操作，原实例和播放偏好可恢复 |
| P2 通用能力 | 增量优化、资源治理、复杂组件、开发工具 | T12–T15 分模块推进，共用消息变更先更新契约 | 生产路径取消全树轮询，过载与单实例故障可控，有第二个非音乐示例 |
| P3 发布验证 | 容量报告、真实回归、灰度与回退 | T16、T17 分别准备脚本和迁移用例，桌面实测分时执行，T18 汇总 | A01–A09 逐项有证据，明确支持范围、性能阈值与回退版本 |

**并行约定**　SDK 维护公开类型、校验器和测试样例。主进程任务维护 `desktop/src/contracts/plugin_host.ts`、两侧 preload、IPC 与会话入口。渲染端任务维护首页组件与网格。构建任务维护 Vite、CLI 和模块表。示例任务只修改示例及其测试夹具。共同使用的导出文件、测试入口和包配置由对应模块负责人合并。各阶段用共享的合法和非法消息样例对齐，避免两端各写一套规则。

## 2. P0　运行基础与连续显示

- [x] **T01　固定行为和性能基线**　对应 A03、A04、A09。
  - 根据 `desktop/test/plugin-platform/music-electron.cjs` 和 `widget-viewport-electron.cjs` 建立隔离夹具。保留旧 `custom` 的独立包和原有断言，供迁移后的对照与回退测试使用。
  - 记录相同包、窗口尺寸、缩放、音乐状态下的单卡和双卡进程、内存、视图 ID 与截图。将真实卡片右键菜单、应用浮层、直接平移窗口、改变网格 CSS transform 分成四条独立用例。记录触发原因、会话和销毁次数。
- [x] **T02　冻结首版契约与样例**　对应 A01、A02、A05。
  - 扩展 `packages/plugin-sdk/src/widgets.ts`，新增独立的远程 UI 协议模块并从 `src/index.ts` 导出。定义三种模式的互斥字段、版本、树、操作、事件、资源句柄、会话代次、错误与配额模型。确认最低宿主版本与 SDK 导出方式。
  - 在 `desktop/src/contracts/plugin_host.ts` 复用 SDK 类型。冻结首帧、删除和移动子树、乱序、旧事件、跨工作区、缺失模块及撤权样例。确认旧 1.0/1.1 清单、无 `render` 和既有 `custom` 仍按原语义解析。
- [x] **T03　清单与构建链**　依赖 T02，对应 A01、A07。
  - 更新 `packages/plugin-vite/src/{manifest,config,build}.ts`、`packages/plugin-cli/src/commands/` 中的 schema、doctor、validate、pack、publish，以及主进程 `manifest_resolver.ts`、`contribution_assembler.ts` 和市场摘要校验。
  - 区分 `entry.worker` 的 HTML 和 `widgets[].entry` 的模块。构建时生成包内模块表和资源映射，校验相对路径、解析后的真实文件范围、协议版本、引用、入口完整性和依赖分块。目录安装、压缩包、市场更新以及本地开发使用一致规则。
  - 对同一组正反样例执行 SDK、CLI、打包产物和安装验证。补充一个插件同时含三种卡片的兼容夹具。
- [x] **T04　可信会话与 Worker 复用**　依赖 T02，对应 A05、A08。
  - 沿 `desktop/src/contracts/plugin_host.ts → desktop/src/preload.ts → desktop/src/main/plugin-host/ipc.ts` 打通宿主操作。插件侧经 `desktop/src/core/plugin_core/{preload.plugin.ts,sdk/}` 暴露受限接收与提交接口。
  - 在 `plugin-host/` 增加会话管理，接入 `index.ts`、`activation_manager.ts`、`runtime_router.ts`、`runtime_extensions.ts`。复用工作区实例归属校验、权限与 Worker 启动并发控制，按实例分配会话，按插件复用 Worker。卡片分支不调用 `PluginWidgetRuntime.mount`。
  - 测试并发挂载只启动一次、挂载中撤权、重复释放、同 ID 跨工作区、迟到的 Worker 回包、注册失败回滚和崩溃重启。确认插件内命令的 `internal` 与宿主来源 `widget` 校验保持有效。
- [x] **T05　首页 DOM 绘制与可见性**　依赖 T02，对应 A02–A06。
  - 从 `desktop/src/windows/main/widgets/home/renderers/PluginWidget.vue` 独立分发 `remote`。增加通用内容根、受控节点映射、稳定节点标识、输入回传和事务式补丁提交。先支持文本、容器、图片、按钮、进度、列表和错误占位，使用 T02 的模拟消息测试。
  - 检查 `CompArea.vue`、`GridItem.vue`、`plugin_widget_viewport.ts` 和 `CustomPluginWidget.vue`。将网格交互禁用、离屏和真正卸载分开。原生视图的遮挡检测只服务需要它的路径。Remote UI 不因菜单、遮罩、样式动画或单帧空边界释放会话。
  - 接入 `plugin_widgets.ts`、`WidgetSizePicker.vue`、`WidgetEditor.vue` 的尺寸约束、静态预览与实例设置。验证预览不发业务命令，重复添加不覆盖已有布局。
- [x] **T06　最小闭环**　依赖 T01、T03–T05，对应 A01–A05。
  - 使用无框架的受控节点示例实现快照、局部变更、按钮事件、确认、丢包重同步与释放。通过真实 SDK、IPC、Worker 和首页创建流程运行，不在宿主注入测试业务代码。
  - 增加 `desktop/test/plugin-platform/remote-widget-electron.cjs`。确认第二个实例不增加 WebContents，独立计数器互不覆盖，菜单可点击且下层不穿透，过渡期间根节点身份稳定，停用后剩余会话为零。

## 3. P1　开发体验与潮汐音乐迁移

- [x] **T07　Vue 适配器**　依赖 T06，对应 A05、A06。
  - 基于 `createRenderer` 实现受控宿主节点、文本、属性、事件、插入、移动和删除。Worker 内缓存模块，逐实例创建响应式作用域，卸载时停止副作用。只在 Vue 适配入口依赖 Vue，通用 SDK 协议不引用框架类型。
  - 验证 SFC、列表重排、条件分支、子组件、`v-model` 和异步错误。渲染触发时只发送变更，确保同一事件不会注册多次。
- [x] **T08　样式、主题与资源**　依赖 T06，对应 A02、A06、A08。
  - 在构建阶段提取受支持的样式规则和资产索引。宿主只接受允许的样式、变量、图标及资源引用，限制到实例内容根。验证内容区容器查询、明暗主题、系统缩放及尺寸变化。为原样例中依赖文档视口的 `vw/vh` 和媒体查询提供迁移说明。
  - 限制解码尺寸与缓存，测试多实例共享封面、最后引用释放、越权引用拒绝和跨工作区清除。不可复用原型中预置音乐封面、硬编码样式或业务类名的做法。
- [x] **T09　交互与浮层**　依赖 T06，对应 A03、A04、A06。
  - 映射 `gt-*` 和基础控件，实现受控输入、滚动、按键、焦点、滑杆与进度。宿主先绘制本地手势，再按绑定回传输入和最终值。处理指针取消、回包乱序、初始禁用、交互打断及输入法组合。
  - 复用宿主浮层管理和现有 Portal。覆盖右键、更多菜单、下拉、Dialog、Esc、点击外部关闭、窗口边缘翻转、缩放重算和关闭后焦点恢复。
- [x] **T10　迁移音乐示例**　依赖 T07–T09，对应 A03、A06、A07。
  - 更新 `examples/music-player/guyantools.plugin.json`、`vite.config.ts`、`src/widget/`、`src/protocol.ts`、`src/playback.ts`、`src/ui/usePlayer.ts` 和 `localPlayer.ts`。保留插件、卡片、页面、内部命令 ID 和偏好键。旧版独立 UI 页面继续兼容。
  - 将播放控制与响应式状态从页面装配中分离，确保只有一个播放引擎。Worker 按需广播曲目、播放、暂停、定位和音量等变化。通用进度控件负责本地插值，按需校准。播放时不逐卡轮询状态或写入进度。
  - 验证最小、默认、最大和窄高尺寸，确保封面与时间布局合理，所有音量、进度、收藏等交互可用。禁止在宿主中出现 `music-player` 专属渲染分支。
- [ ] **T11　真实用户路径验收**　依赖 T10，对应 A01–A08。
  - 更新 `music-electron.cjs`，拆分旧 HTML 兼容与新版 Remote UI 用例。新版以活跃会话、宿主 DOM 和后台 Worker 为观察对象。保留旧包的独立回归，避免把旧视图销毁断言套用到新模式。
  - 从旧包升级、从首页创建两张卡片并与完整页面交叉操作。覆盖指针与键盘调节进度和音量、拖动结束的音频状态、滚动、菜单、切换分类、关闭页面、删除一张卡片、停用、重新启用、偏好恢复和卸载。

## 4. P2　通用能力、性能与治理

- [x] **T12　增量调度与背压**　依赖 T06，结合 T11 负载校准。对应 A05、A09。按帧批处理，合并连续属性更新，限制待确认批次。丢包重同步与离屏恢复只取最新有效状态。记录接收、提交、丢弃、合并和同步次数。验证无空闲全树更新，拖动结束值和点击不丢失。
- [x] **T13　配额与诊断**　依赖 T04、T05，对应 A05、A08、A09。接入 `quota.ts`、`runtime_metrics.ts`、审计与崩溃策略。区分逻辑会话和原生进程。测试节点、消息、图片和事件超限，确保其他卡片可操作，撤权、热重载、切换工作区、崩溃和退出后无残留引用。
- [x] **T14　复杂 UI 与第二示例**　依赖 T07–T09，对应 A06、A09。选取无需联网的行情曲线或多任务列表示例，验证列表、表格、图表和可选的受控绘图指令。按组件分别记录键盘可达性、流量、绘制预算和不支持项。框架扩展通过相同协议验证，不向宿主暴露任意代码执行入口。
- [x] **T15　开发者工具与文档**　依赖 T03、T07–T09，对应 A01、A02、A06。更新创建模板、schema、doctor、预览、模拟宿主、调试面板和错误定位。同步 `docs/desktop/plugin-development/` 中的开发指南、API、工具、音乐迁移手册和架构图。公开包名、版本、限制、示例、三种模式选型及旧包回退方法。

## 5. P3　容量、发布与回退

- [x] **T16　容量与持续运行**　依赖 T11–T14，对应 A04、A08、A09。新增 `remote-widget-benchmark.cjs`，按第 6 节执行同机对照。输出机器环境、构建版本、原始分布、截图、资源曲线和异常记录。明确正式配额与降级策略。
- [x] **T17　兼容与回退演练**　依赖 T11、T13、T15，对应 A01、A02、A07、A08。覆盖旧宿主安装新包、新宿主读旧包、本地重新注册、市场更新、协议不匹配、撤销授权和工作区恢复。保留一份上个已验证的兼容包。默认复用当前布局，若实际需要改变持久字段，单独补齐模型、迁移、服务、绑定和往返测试。
- [ ] **T18　分批启用**　依赖 T16、T17，对应 A01–A09。先开放开发示例和主动声明的插件，通过回归后再将新交互卡片模板切到 `remote`。若出现跨作用域数据、重复业务操作、菜单下丢帧重挂、持续增长或权限回退，停止扩大范围，失效相关会话并恢复上个兼容版本。无旧包时保留可恢复占位。不得改写用户布局或将模块强制切成 HTML。

## 6. 测试方法与执行命令

### 6.1 真实窗口与内存对照

1. 在隔离用户目录使用本地打包页面、静音和离线夹具。记录工作树版本、Electron 版本、操作系统、缩放、卡片尺寸、实际可见数量、是否打开完整页面与采样时间。保持主窗口、Worker 和卡片的 PID 归属可查。
2. 复测单卡和双卡时沿用规格第 1.2 节的窗口、操作顺序与三轮中位数方法。首页和 Worker 均计入，按 PID 去重。另报主进程、GPU 与整应用的变化。用本地 CDP 核对 JS 堆、DOM 数和事件监听。不能将工作集差额直接当成独占内存节省。
3. 在相同布局下依次创建 1、2、10、20、50 张卡片。分开测同一插件与多个插件、静止与连续更新、全部可见与滚动离屏。在视口放不下时报告实际可见数，另建全可见实验。旧版达到原生视图上限时记录拒绝和成功数，不把未渲染卡片算入对照。
4. 重复打开和关闭菜单、拖动、缩放、切换工作区、启动与停用至少 20 轮作为建议压力样本。比较预热后与最后一轮的活跃实例、堆、监听、句柄、IPC 消息、平均 CPU 和输入延迟 P95。检查是否有未释放对象或按实例增长的无效查询。
5. 保存遮挡前、遮挡中、关闭后的截图和会话轨迹。用相同节点引用、更新后的可见值、点击落点和挂载计数共同验收。真实标题栏拖动与跨显示器 DPI 需要独立记录，不能用程序平移替代。

### 6.2 可复用的仓库命令

下列命令供实现阶段在仓库根目录执行。先构建公共包，再构建示例和桌面端。Electron 用例串行运行，避免桌面资源争用。

```powershell
pnpm --dir packages/plugin-sdk run build
pnpm --dir packages/plugin-vite run build
pnpm --dir packages/plugin-cli run build
pnpm --dir packages/plugin-sdk run test
pnpm --dir packages/plugin-cli run test
pnpm --dir packages/plugin-vite exec vitest run
pnpm --dir examples/music-player exec vitest run
pnpm --dir examples/music-player exec vue-tsc --noEmit
pnpm --dir desktop run test:plugin-platform
pnpm --dir desktop run verify:plugin-platform
pnpm --dir desktop exec vitest run --config vite.renderer.config.ts src/windows/main/widgets/home src/windows/main/components/CompArea src/windows/main/pages/Plugins
pnpm --dir desktop run typecheck
pnpm --dir desktop exec vue-tsc --noEmit
pnpm --dir examples/music-player run build
pnpm --dir examples/music-player run validate
pnpm --dir desktop run build:app
node desktop/test/plugin-platform/widget-viewport-electron.cjs
node desktop/test/plugin-platform/music-electron.cjs
node desktop/test/plugin-platform/remote-widget-electron.cjs
node desktop/test/plugin-platform/remote-widget-benchmark.cjs --stress
node desktop/test/plugin-platform/remote-widget-benchmark.cjs --all-visible
git diff --check
```

T06 和 T16 的脚本已纳入下列命令。Vue 适配器随 SDK 的独立子路径 `@guyantools/plugin-sdk/vue` 构建和测试。新环境先按仓库指导准备依赖、组件库和原生绑定。原有失败与本次新增失败分别记录。

## 7. 实现和验收记录

| 验收组 | 任务 | 应保留的证据 | 实现 | 验证 |
| --- | --- | --- | --- | --- |
| A01、A02 | T02–T06、T15、T17 | 三模式安装矩阵、旧布局往返、三断点和预览 | 已实现 | 混合清单、安装、权限、版本、尺寸、持久化与静态预览回归通过 |
| A03、A04 | T01、T05、T06、T09、T11、T16 | 菜单截图、节点身份、可见进度、焦点、窗口及网格位移 | 已实现 | 菜单、长按、网格位移、双屏移动及缩放通过。待不同 DPI 屏幕人工拖窗 |
| A05、A08 | T02、T04–T06、T12、T13、T17 | 协议异常、资源配额、失效会话、撤权与清理计数 | 已实现 | 身份、原子补丁、重同步、撤权、限额与释放回归通过 |
| A06、A07 | T07–T11、T14、T15、T17 | Vue 示例、双卡与页面、真实滑杆输入及升级回退 | 已实现 | Vue 控件、离线任务示例与音乐双卡、切歌、滑杆、偏好和回退通过 |
| A09 | T01、T12–T14、T16、T18 | 新旧版本对照、负载曲线、结论与发布范围 | 已实现 | 两组 1–50 张、全可见 50 张及两组额外 20 轮启停通过。未对外放量 |

详细数据、截图和执行范围见[正式实现及验收记录](../verification/2026-12-17-plugin-home-remote-ui.md)。代码交付以当前工作树为准，历史原型采样未混入本次结果。
