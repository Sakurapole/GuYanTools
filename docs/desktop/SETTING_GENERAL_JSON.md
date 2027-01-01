# 统一 JSON 配置与设置页重构

## Summary

- 新增主进程统一配置管理器，配置文件固定为 `app.getPath('userData')/guyantools.config.json`，不再把应用设置写入 SQLite，也不再依赖渲染层 `localStorage` 保存真实配置。
- 应用启动时先在主进程加载并缓存配置，再由渲染进程在 `bootstrap()` 早期读取配置快照，立即应用主题、语言、字体族和基础字号。
- 设置页默认显示卡片，可在顶部切换到原有的标签布局。两种布局共用分类、表单、搜索和保存逻辑。
- 卡片按分类唯一展示。宽窗口首屏采用左三、中二、右侧通高的排布，其余分类接在下方。窄窗口自动调整为两列或一列。卡片间距为 6 px。默认情况下，正常和亚克力模式的设置卡片使用直角，液态玻璃模式使用圆角。可在「基础设置 → 常规 → 卡片圆角」统一调整。

## Key Changes

- 配置模型统一为 `AppConfig`，至少包含：
  - `version`
  - `appearance.theme`: `'light' | 'dark'`
  - `appearance.surfaceMode` 可选 `normal`、`acrylic` 或 `liquid-glass`。缺省和未知值回退为 `normal`。
  - `appearance.liquidGlassBackground` 缺省或为 `null` 时使用内置图案。切换到液态玻璃后，可在「常规 → 液态玻璃背景」中选择图片、应用纯色或恢复默认。两种主题共用该设置。
    - 图片使用 `{ "type": "image", "url": "app://home-layout-assets/<摘要>.png", "fit": "cover", "opacity": 0.7 }`。由应用导入并按内容摘要保存本地 JPG、PNG、WebP 文件，单张上限 64 MB。配置只接受托管素材引用，拒绝外部 URL、原始文件路径和内联数据。图片无法加载时回退到内置图案。
    - `fit` 支持 `cover`（填满窗口）、`contain`（完整显示）和 `stretch`（拉伸铺满）。纯色使用 `{ "type": "color", "color": "#91cce8", "opacity": 0.7 }`，颜色为六位十六进制 RGB。
    - `opacity` 表示背景强度，取值 0 到 1，默认 0.7。它与玻璃浓度分别保存。恢复默认只清除背景偏好，不删除可能由其他页面共用的素材。
  - `appearance.windowOpacity` 在配置中为 0.55 至 1，界面用 55% 至 100% 表示。正常和亚克力模式调整整个主窗口的不透明度，亚克力保留系统背景材质。液态玻璃模式保持整窗不透明度为 1，使用该数值调整玻璃浓度。切换表面模式保留该数值。
  - `appearance.cardRadius` 是全局卡片圆角，取值为 0 至 32 的整数，单位为 CSS 像素。0 表示直角。点击「恢复默认」只清除全局值，保留单页圆角和布局。
  - `pageManagement.pages[路由路径].cardRadius` 记录「基础设置 → 常规 → 固定页面入口」中的单页圆角，范围与全局相同。例如 `pageManagement.pages["/home"].cardRadius` 设为 0 时，首页始终显示直角。勾选「跟随全局」会提交 `null` 并移除该字段，保留图标和保活设置。页面没有单独设置时使用全局值，全局值也为空时沿用卡片的默认样式。
  - `appearance.language`: `'zh' | 'en'`
  - `appearance.fontFamily`: `string`，支持保留值 `system-default`
  - `appearance.baseFontSize`: `number`
  - `features.settings.layout` 记录 `cards`（默认）或 `tabs`
  - `features.settings.cardOrder` 记录卡片的分类 ID 顺序，忽略重复或未知 ID，在末尾补齐缺失分类
  - `features.settings.cardPlacements` 按分类 ID 存储自定义画布位置 `position` 和尺寸 `size`，两项均可单独恢复为自适应。距离以 CSS 像素计，坐标允许为负数，平移视图不会重写位置
  - `features.settings.tabs` 独立保留各分类的背景配置
  - `plugins.unloadAfterMinutes`: `number`，`0` 表示关闭自动 unload
  - `plugins.items`: `Record<string, Record<string, unknown>>`
- 主进程新增配置服务与 IPC：
  - `getConfig()`
  - `updateConfig(patch)`
  - `listLocalFonts()`
  - `listLocalFonts()` 采用本地字体枚举能力优先；不可用时返回仅含 `system-default` 的回退列表。
- preload 暴露统一 `appConfigApi`，渲染层只通过该 API 读写配置。
- 渲染层新增配置 store，职责仅为：
  - 持有配置快照
  - 调用 IPC 更新配置
  - 把配置同步到运行时 UI
- 主题与字体应用方式固定：
  - `theme` 继续控制根节点 `light/dark` class
  - `fontFamily` 和 `baseFontSize` 写入根节点 CSS 变量或 `html` 样式
  - 全局字号基线采用 `html { font-size: <baseSize>px; }`
  - 共享 UI 组件和设置页文本统一使用 `rem` 比例，不再新增与 `baseSize` 脱钩的固定字号
- `vue-i18n` 初始化改为读取配置中的 `language`，不再写死 `zh`。
- `useTheme()` 改为基于配置 store，而不是 `useLocalStorage('theme')`。
- `settings_store.ts` 仅保留页面内部 UI 状态：
  - `activeSettingsTab`
  - `settingsCardOpen` 和 `settingsSearchQuery`，从其他页面指定分类时退出搜索并展开目标卡片
  - `activePluginConfigId`
  - 不再持久化真实应用配置
- 设置页交互
  - 拖动空白处或使用滚轮平移无限画布，按住 Shift 滚动可横移。拖动卡片至视口任一边缘会继续平移，松手将卡片放到画布上的落点。工具栏提供「回到原点」和「定位卡片」。
  - 将卡片拖到另一张卡片上可排序，按住 Shift 拖动可强制自由摆放。键盘聚焦卡片后可用 Alt 加方向键调整顺序。自定义布局中相邻卡片会自动避让，避免被覆盖。
  - 右键分类卡片可选常用尺寸或输入自定义宽高，也可只重置该卡片的位置或大小。「恢复默认布局」同时重置分类顺序、位置和尺寸。
  - 点击分类卡片后，分组以标题和摘要显示。点击分组或聚焦后按 Enter、空格可展开和收起，多个分组可同时展开。分类面板随内容增高，超出可用高度后在内部滚动。点击「返回全部设置」或面板外围可收起分类。文件传输页的设置入口直接展开对应分类。
  - 分组展开和收起时内容高度、摘要和箭头一起过渡，跟随「应用动画」偏好。分组的展开状态只保留到设置页卸载。标签模式与搜索结果直接显示表单，清空搜索后恢复之前展开的分组。
  - 搜索跨所有分类生效，清空搜索后回到此前的视图。平移、搜索和展开状态保留在页面内。
- `插件配置` 页具体表现固定为：
  - 顶部显示全局插件策略字段：`unloadAfterMinutes`
  - 下方按插件 tab 展示插件元信息
  - 每个插件面板提供一个宿主管理的通用 JSON 配置编辑区，绑定 `config.plugins.items[pluginId]`
  - 不引入插件 schema 协议；没有配置时显示空对象 `{}` 作为初始值
- 插件闲置 unload 的语义固定为“仅卸载运行时实例”：
  - 不修改插件注册状态，不改 `enabled/disabled`
  - 仅对已挂载的 UI 插件页面生效
  - 由主进程记录插件最近使用时间，在超时后调用现有 runtime unmount 逻辑
  - 再次进入插件页面时重新 mount
- 空闲使用判定固定为：
  - 插件页面 mount 时记一次使用
  - 插件页面 bounds 更新或再次导航进入该插件页时刷新使用时间
  - `unloadAfterMinutes <= 0` 时不启动自动卸载
- 配置文件读取策略固定为：
  - 文件不存在时写入默认配置
  - 文件存在但字段缺失时按默认值补齐并回写
  - 文件 JSON 非法时保留损坏文件副本并重建默认配置

## Public Interfaces / Types

- 新增共享类型：
  - `AppConfig`
  - `AppAppearanceConfig`
  - `AppPluginsConfig`
  - `LocalFontOption`
- 扩展 `window` 暴露：
  - `window.appConfigApi.getConfig`
  - `window.appConfigApi.updateConfig`
  - `window.appConfigApi.listLocalFonts`
- 顶层分类 ID 由 `AppSettingsTabId` 定义，卡片和标签共用。布局更新通过 `appConfigApi.updateConfig` 提交局部补丁。

## Test Plan

- 配置服务：
  - 首次启动自动生成默认 `guyantools.config.json`
  - 缺失字段时能补齐默认值
  - 非法 JSON 时能回退并恢复默认配置
- 启动链路：
  - 启动后主题、语言、字体、基础字号按配置立即生效
  - 刷新/重启后配置保持一致
- 设置页：
  - 旧配置首次打开显示全部分类的唯一卡片，平移、缩放窗口不产生副本
  - 将卡片拖出初始视口，右键调整尺寸并重新打开窗口，确认卡片顺序、位置、尺寸和手动选择的布局均保留
  - 确认展开、收起、搜索、从 FTP 跳转以及切换标签布局均可访问相同设置项
  - 检查浅色、深色和窄窗口中的表单、长路径、快捷键及弹层
  - 将全局圆角设为 16 px、首页设为 0 px、终端设为 24 px。切换页面并重启后检查首页和终端仍使用各自的值，设置页使用 16 px。将终端改为「跟随全局」，检查独立工作区也变为 16 px。
  - 修改基础设置后配置文件同步更新
- 字体与字号：
  - 可选 `system-default` 和本地字体列表
  - 修改 `baseFontSize` 后共享控件文本按 `rem` 缩放
- 插件配置：
  - 插件 tab 能加载已安装插件
  - 每个插件的 JSON 配置可读可写并持久化到统一配置文件
  - `unloadAfterMinutes` 可配置并持久化
- 自动 unload：
  - 开启超时后，闲置插件页会被 unmount
  - 插件仍保持 enabled
  - 再次访问插件页时可重新 mount

## Assumptions

- 本期主题只支持 `light` 和 `dark`，不加入 `system`。
- 本期语言只支持 `zh` 和 `en`。
- 字体选择默认值为 `system-default`，基础字号默认值为 `16`。
- 活跃 tab 这类纯页面 UI 状态不写入统一配置 JSON。
- 插件配置先使用宿主管理的通用 JSON 容器，不定义插件设置 schema 协议。
- 自动 unload 只处理 UI 运行时页面，不处理 worker/background 任务。
