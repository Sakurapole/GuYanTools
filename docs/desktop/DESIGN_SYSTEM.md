# 桌面端设计系统契约

本文档约束 `desktop/src/windows/main/` 主窗口设计系统。视觉实现应优先复用主题 token、基础 SCSS 和 `components/ui/` 通用组件；业务页面不再新增独立颜色、字体、阴影、圆角和层级体系。

## 适用范围

- 主题入口：`desktop/src/windows/main/assets/theme.scss`
- 基础 token：`desktop/src/windows/main/assets/foundation.scss`
- 全局字体别名：`desktop/src/windows/main/global.css`
- 通用组件：`desktop/src/windows/main/components/ui/`
- 迁移检查：`desktop/scripts/check-design-system.mjs`

## Token 分层

### Foundation

`foundation.scss` 只放跨主题稳定的结构 token，例如字体族、字号阶梯、圆角、阴影、间距和 z-index 层级。新增基础 token 时必须满足至少一个条件：

- 被两个以上页面或组件复用。
- 是设计系统基础能力，例如通用字号、浮层层级、焦点环。
- 是旧变量迁移所需的短期兼容别名。

当前关键层级 token：

- `--ui-z-base`
- `--ui-z-raised`
- `--ui-z-sticky`
- `--ui-z-sidebar`
- `--ui-z-floating`
- `--ui-z-overlay`
- `--ui-z-overlay-strong`
- `--ui-z-docked`
- `--ui-z-toolbar`
- `--ui-z-popover`
- `--ui-z-dialog`
- `--ui-z-modal`
- `--ui-z-topbar`
- `--ui-z-secure-modal`
- `--ui-z-toast`
- `--ui-z-picker`
- `--ui-z-critical`

### Theme

`theme.scss` 负责 light/dark 两套语义 token 的真实取值。业务页面应使用 `--ui-*` 语义变量，不直接硬编码主题色。

常用语义族：

- 文本：`--ui-text-primary`、`--ui-text-secondary`、`--ui-text-muted`、`--ui-text-subtle`
- 表面：`--ui-surface-base`、`--ui-surface-panel`、`--ui-surface-elevated`、`--ui-surface-dialog`
- 边框：`--ui-border-subtle`、`--ui-border-accent`、`--ui-border-accent-soft`
- 状态：`--ui-state-error`、`--ui-state-success`、`--ui-state-warning`
- 控件：`--ui-button-*`、`--ui-input-*`、`--ui-select-*`、`--ui-checkbox-*`

### 卡片布局

「设置 → 基础设置 → 常规 → 卡片圆角」设置应用的全局圆角。在同组的「固定页面入口」中拖动某一页的圆角滑块，可以单独调整该页。两处均支持 0 至 32 px，步长为 1 px，0 表示直角。页面单独设置的值优先。勾选「跟随全局」后，该页使用全局值。两处均未设置时，卡片沿用各自的默认样式。

主窗口和独立工作区按同一页面标识读取配置。页面内容区同时设置 `--ui-layout-card-radius` 和 `--ui-card-board-radius`。布局卡片通过 `var(--ui-layout-card-radius, 原有圆角)` 读取覆盖值，画布卡片使用 `var(--ui-card-board-radius)`。卡片的背景、封面、底栏和翻转面应贴合卡片轮廓。

适用范围包括首页组件、设置分类及分组、终端卡片、插件卡片、音乐墙、AI 工作台、Android 工具卡片、脚本编辑卡片、传输状态卡片和知识库外观面板内的样式卡片。按钮、表单控件、列表行、弹窗外框和已展开的终端会话保留原有形状。任务切换器的缩略卡片使用全局圆角。独立的原生桌面组件继续使用组件外观中的圆角设置。

### 安卓工具箱的表面模式

正常模式使用主题实色。亚克力模式只在安卓工具箱处于当前路由时减弱主窗口染色，去掉页面容器的装饰渐变，保留 Windows 系统亚克力。工具栏和设备栏使用较轻的内层底色，投屏面板只绘制一次半透明背景，示意图仅叠加网格。文字和图标不使用整层透明度。系统要求减少透明度或强制颜色时，工具箱恢复实色底。

液态玻璃模式的工具栏、侧栏和卡片分别使用横栏、侧栏和面板的折射滤镜。滤镜只作用于实际表面，页面滚动视口和定位容器保持透明。切换页面后恢复原路由的画布与染色。

### 液态玻璃

在「设置 → 基础设置 → 常规 → 表面模式」选择「液态玻璃」。材质独立于浅色和深色主题。已有用户的选择及新配置的正常模式默认值保持不变。

「液态玻璃背景」可选择本地 JPG、PNG、WebP 图片或纯色，浅色和深色主题共享同一选择。图片支持填满窗口、完整显示、拉伸铺满。「背景强度」控制自定义底图和主题底色的混合比例，「玻璃浓度」继续控制上层玻璃染色。点击「恢复默认」重新使用内置图案。切到正常或亚克力时移除背景层，保留已保存的偏好。

自定义底图替换完整的内置场景，保留高光和折射。主窗口及读取应用外观配置的独立工作区、终端和插件窗口共用这套规则。已有页面专属背景仍位于应用底图上方。只接收主题和表面模式的隔离窗口不取得用户的图片引用。

设计目标是让背景穿过面板时在边沿发生弯折，同时保持正文、终端字符和操作图标清晰。沿用主色 `#66CCFF`、浅色纸面 `#F7FBFF`、深色底 `#101821`、深墨 `#1E465A` 与浅墨 `#DCF0FF`。界面使用用户选定的字体与字号，代码仍用等宽字体。保留原有顶栏、左侧导航和内容区的对齐及命中范围。

材质的接入和验收遵循以下约定。

1. 在已有配置和窗口外观通道中传递材质，验证保存、重新加载、跨窗口更新及回切。
2. 在主题层统一定义底景、柔影、轻度模糊与增亮、边缘折射、染色、方向性高光和文字颜色。主面板与浮层折射背后的内容，密集控件使用共享的浅色边沿和内阴影，避免每个列表项都创建滤镜。自定义图片与视频保持原有优先级。
3. 在浅色、深色及减少透明度下检查首页、设置、各工具页、独立窗口和弹出层。用条纹背景验证边缘位移及中央可读性，检查拖动、滚动、键盘焦点和弹层定位。

`windows/app_surface.ts` 负责应用根节点的主题和材质类。`windows/liquid_glass.ts` 在每个文档首次进入液态玻璃时生成面板、侧栏和横栏三种可复用的 SVG 位移图。面板在边缘分别偏移红、绿、蓝通道，侧栏和横栏只采样一次。切换回正常或亚克力模式会移除滤镜。整个过程无需逐帧抓屏，也无需为每张卡片注册尺寸或鼠标监听器。

`assets/liquid-glass.scss` 在 `html.surface-liquid-glass` 下覆盖语义变量。已有浮层使用 `--ui-surface-dialog` 和 `--ui-liquid-overlay-filter`。新面板优先复用 `ui-glass-surface`，仅在实际表面使用 `backdrop-filter`。不要给整页路由容器、弹层定位容器或文字本身加滤镜。SVG 不可用时保留柔化和高光，系统减少透明度、强制颜色或无法使用背景滤镜时改用实色底。原生 Slint 窗口使用系统背景、透明染色与定向高光，不采集操作系统桌面做像素折射。

首页的纯色分类背景支持按合成颜色选择文字明暗。用户指定的文字颜色优先。图片和动态壁纸使用较强的面板底色，避免反复读取图像或视频帧。

## 组件规则

- 按钮、输入框、选择器、日期时间选择器、复选框等基础控件优先使用 `components/ui/`。
- 页面内确需保留原生控件时，应只作为迁移过渡，并确保样式引用 `--ui-*` token。
- 弹出菜单、日期时间选择器、下拉面板等浮层使用 `Teleport to="body"`、`position: fixed` 和 z-index token。
- 新增业务页面不允许再定义新的 `--color-*` 局部体系；历史页面迁移时可保留局部桥接变量，但必须列入迁移计划并逐步删除。

## 样式约束

- 不新增硬编码 `z-index` 数字；使用 `--ui-z-*`。
- 不新增独立字体族；使用 `--app-font-family`、`--ui-font-family` 或 monospace 别名。
- 不新增页面私有阴影、圆角和状态色，除非它们明确是业务内容数据本身。
- 不在业务页面重复造通用控件样式；优先扩展或复用 `components/ui/`。

## 检查命令

```powershell
pnpm --dir desktop run lint:design-system
```

该命令当前执行三类检查：

- 未定义 CSS 变量：失败项，必须修复。
- `--color-*` 独立别名：警告项，按迁移计划消化。
- 大数字 z-index 与页面原生控件：警告项，按迁移计划分批消化。

## 迁移原则

1. 先补 token，再迁移调用点。
2. 先迁移高频页面和新增页面，再处理低频历史页面。
3. 一次只消化一种债务类型，例如控件、z-index、颜色别名或排版。
4. 每批迁移后至少运行 `lint:design-system`；涉及 Vue/TS 的批次再运行桌面端类型检查或构建。
