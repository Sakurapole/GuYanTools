# GuYanTools 统一 UI 组件库

> 适用版本：UI API `1.0.0`。组件实现基于 Stencil，插件与桌面主应用共用同一套 Custom Elements；桌面端保留 `Ui*.vue` 兼容入口。

## 包与职责

| 包 | 消费者 | 责任 |
| --- | --- | --- |
| `@guyantools/ui-core` | 插件前端运行时 | Stencil source、`gt-*` Custom Elements、tokens、DOM 事件、无障碍与 overlay 行为 |
| `@guyantools/ui-vue` | Vue 插件与桌面适配 | 生成 Vue proxy 和兼容 `Ui*` wrappers，保留 `v-model`、slots、`focus/select`，不维护独立视觉或浮层实现 |
| `@guyantools/plugin-ui` | 插件 | 稳定 facade，发布 Custom Element loader、tokens、Vue 入口和 React proxies |

桌面主应用继续从 `desktop/src/windows/main/components/ui/Ui*.vue` 导入。已迁移控件的这些文件是 Stencil 兼容适配器，保留原有 props、事件和导入路径；页面级样式只通过公开 CSS variables、`::part()` 和全局 overlay layer 定制，不依赖 Shadow DOM 内部 class。

## 注册与使用

任意前端框架：

```ts
import '@guyantools/plugin-ui/tokens.css';
import { registerGuYanElements } from '@guyantools/plugin-ui';

registerGuYanElements();
```

Vue：

```ts
import { GtButton, GtInput, registerGuYanVueElements } from '@guyantools/plugin-ui/vue';

registerGuYanVueElements();
```

React：

```tsx
import { GtButton, GtInput, registerGuYanReactElements } from '@guyantools/plugin-ui/react';

registerGuYanReactElements();
```

注册函数幂等，所有入口最终注册同一套 Stencil Custom Elements。插件 UI 仍需自行导入 `@guyantools/plugin-ui/tokens.css`。

## 组件范围

- Action and feedback: `gt-button`、`gt-icon-button`、`gt-card`、`gt-field`、`gt-empty-state`、`gt-state-card`。
- Forms: `gt-input`、`gt-textarea`、`gt-checkbox`、`gt-radio`、`gt-switch`、`gt-tabs`。
- Selection and menus: `gt-select`、`gt-menu`、`gt-menu-item`、`gt-menu-divider`、`gt-disclosure`、`gt-popup-surface`。
- Date and time: `gt-date-picker`、`gt-time-picker`、`gt-date-time-picker`。
- Overlays: `gt-tooltip`、`gt-dialog`、`gt-drawer`；选择器和日期/时间面板也使用 body-level portal。
- Layout: `gt-panel-header`、`gt-toolbar`、`gt-setting-row`、`gt-scrollbar`。
- Additional forms: `gt-range`、`gt-slider-field`、`gt-file-input`、`gt-color-picker`、`gt-suggest-input`、`gt-font-picker`。
- Structured content: `gt-tree`、`gt-tree-node-item`、`gt-transfer-box`、`gt-file-icon`、`gt-tag-chip`、`gt-link`。

共 40 个 Stencil 元素。每个元素的 props、事件 detail 类型、methods、slots、parts 和 variables 见 [UI_COMPONENT_API.md](UI_COMPONENT_API.md)，由源码生成并可用 `pnpm --dir packages/ui-core exec node scripts/component-reference.mjs --check` 检查是否同步。复杂类型定义位于 `packages/ui-core/src/components.d.ts` 及对应组件源文件。

输入类元素通过 `gt-input` / `gt-change` 发出 `{ value }`，选择控件通过 `gt-change` 发出 `{ checked }` 或 `{ value }`。Dialog 和 Drawer 通过 `gt-open-change` 发出 `{ open, reason }`，其中 reason 为 `escape`、`mask` 或 `programmatic`。`gt-input` 和 `gt-textarea` 支持宿主 `focus()` 与 `select()`。

### 多级菜单

在 `gt-menu-item` 内放入一个 `<gt-menu slot="submenu">` 即可继续嵌套。只需要控制根菜单的 `visible`、`x` 和 `y`。子菜单默认贴着父项向右展开，空间不足时自动翻转。禁用的父项保留箭头，但不会展开。

```html
<gt-menu visible x="24" y="48" aria-label="文件操作">
  <gt-menu-item>打开</gt-menu-item>
  <gt-menu-item>
    复制为
    <gt-menu slot="submenu">
      <gt-menu-item>完整路径</gt-menu-item>
      <gt-menu-item>文件名</gt-menu-item>
    </gt-menu>
  </gt-menu-item>
</gt-menu>
```

悬停、点击或按 → 打开子菜单。↑ 和 ↓ 跳过禁用项，← 或 Esc 逐层返回。点击外部会关闭所有层。父项只展开，叶子项发出 `gt-click`。多级菜单选中叶子项后，根菜单发出 `gt-close`，原因是 `select`。单层菜单仍由调用方处理选择后的关闭。

## Tokens 和浮层

只使用公开的 `--gt-*` CSS Custom Properties。组件通过 Shadow DOM 隔离内部样式并继承 tokens，不依赖 Electron、Node.js、Pinia、Router、preload 或插件 SDK。

Tooltip、Dialog、Drawer、Select、菜单和日期/时间选择器的 DOM 级定位、body portal、Esc、mask、焦点恢复与 teardown 由 core 负责。Vue compatibility wrapper 只为旧调用方保留 slot 传递和 `v-model` 事件映射，不接管浮层行为。

Select、Menu、DatePicker、TimePicker、DateTimePicker 和 floating PopupSurface 默认在点击浮层面板外部时关闭。需要在面板外点击后保持打开时，在 Vue 中使用 `:close-on-outside="false"`，或将 custom element 的 `closeOnOutside` 属性设为 `false`；该判定只把 `[part="panel"]` 视为浮层内部，portal 的全屏空白层仍属于外部区域。

## 迁移与边界

桌面 41 个 `Ui*.vue` 入口中，40 个是 Stencil 适配器；`UiPersonalizationConfig` 是宿主业务组合，包含 Pinia 配置、preload 媒体持久化、FFmpeg、图片/视频裁剪和预览编排，不作为框架无关组件发布。其文件选择、范围滑块、颜色、输入、Tabs、Dialog 等通用视觉已复用共享元素。受版本控制的边界清单为 `desktop/src/windows/main/components/ui/migration-status.json`；新增 Ui 组件没有分类会使迁移门禁失败。

`IconPicker` 的 Iconify 查询/编码、`IconRenderer` 的项目图标格式、`ImageCropper`/`VideoCropper` 的媒体处理，以及 Confirm/TextPrompt/ImagePreview、快捷键录制和全局上下文菜单等业务组合继续留在 desktop。它们复用通用元素，但不通过把 store/preload/项目格式移进 core 来伪装成通用组件。Flutter 与独立托盘/通知/旧终端窗口的专用原生按钮也不在主窗口通用 Ui 组件的迁移范围。独立 workspace 窗口使用相同主页面和适配器。

页面不得覆盖 `.ui-button__label` 等旧 DOM 类，改用 host、公开 part 或 variable。例如 `.save-action::part(label)`；Dialog/Drawer 的实际面板位于 body，`host::part(panel)` 无法跨 portal，需在 host 设置 `--gt-dialog-background`、`--gt-dialog-header-background` 等变量。`v-tooltip` 也委托同一 `gt-tooltip`，不再产生另一套 tooltip DOM/CSS。

原生输入测量/选区流程使用 `desktop/.../ui/ui_control.ts` 查找公开 `control` part，不能把 `gt-input`/`gt-textarea` host 断言为原生输入元素。Vue 旧 `spellcheck`/`autocorrect` props 保持兼容；原生 Custom Elements 使用 `spellCheck`/`autoCorrect` JS 属性（HTML 属性仍是小写），避免与浏览器 boolean 属性发生类型及值转换冲突。

树保持受控 `expandedIds/selectedId`，原节点与 DragEvent 的 detail 不序列化。Vue 层对深层节点变化请求 `refresh()`；原生消费者在原地修改节点后也应调用 `refresh()`，或替换数组。Transfer 使用 `key` 标识，保持 locked/disabled 与选中顺序。字体只接受 options 中的值，不将任意输入保存为字体；建议和字体面板挂到 body 并在关闭/卸载时释放。

验证入口：

```powershell
pnpm --dir packages/ui-core run test
pnpm --dir packages/ui-core run verify:style-contract
pnpm --dir packages/ui-vue run test
pnpm --dir packages/ui-vue run build
pnpm --dir packages/plugin-ui run test
pnpm --dir packages/plugin-ui run build
pnpm --dir desktop run verify:ui-migration
pnpm --dir desktop run verify:ui-components
pnpm --dir desktop run verify:ui-app
pnpm --dir desktop run lint
pnpm --dir desktop run typecheck
pnpm --dir desktop run build:app
pnpm run verify:plugin-framework
```

`verify:ui-components` 在独立 sandbox Electron renderer 中通过本地 CDP 检查 file:// 发布入口、全部元素注册/Shadow DOM、表单原生属性、键盘、body portal、树与穿梭框、Tooltip 释放和滚动条 500ms 隐藏，并输出明暗主题截图与 JSON 到系统临时目录。它不读取用户应用数据，不替代完整业务工作流的人工验收。开发对比页 `/devtools/ui-migration` 左侧为 Vue 兼容适配器、右侧为原生 Custom Element，并非已删除的 Legacy Vue 快照。

`verify:ui-app` 使用生产 main/preload/renderer 与原生核心，在隔离临时 profile 中检查 9 个主页面的实际可见节点、全部可见/缓存的 gt 元素、横向溢出和 Vue 警告，并经设置页主题选择器切换明暗主题截图；窗口只改变为 offscreen，不替换业务服务或 IPC。完整构建之后执行此项，避免与构建清理 dist 并发。

当前生产主窗口冒烟使用隔离临时 `appData` profile；页面检查只断言当前验收矩阵的默认离线/本地页面加载，不模拟生产账号登录或远程服务授权态。

## Storybook 工作台

`packages/ui-storybook` 是组件库的隔离开发和演示入口，直接展示 40 个 `gt-*` Custom Elements。它消费 `@guyantools/ui-core` 的构建产物，不替代 Stencil 编译，也不承载 Electron preload、IPC、Pinia 或插件权限流程。

```powershell
pnpm run storybook
pnpm run verify:storybook
```

Storybook preview 会注册同一份 ui-core loader，导入 `tokens.css` 和 `overlay.css`，并用 toolbar 切换 `.light`/`.dark`。Select、Tree、TransferBox、FontPicker 等复杂数据必须作为 JavaScript property 传递；故事不从网络、文件选择器或本机字体枚举读取数据。Stencil 4.26+ 的 `enableImportInjection` 保证静态 Storybook build 包含 lazy custom-element imports。

Storybook 适合查看默认/禁用/错误/空状态、公开 parts、tokens、键盘和 portal；现有 Vitest、插件框架测试、Electron/CDP smoke 继续负责行为回归和真实桌面集成。Vue `Ui*` 兼容入口暂不复制成第二套 Storybook 组件目录；桌面适配器行为由现有 Vue tests 和迁移对比页覆盖。

### 插件页交互约束

- Drawer 入场和退场均为 220ms。关闭请求先同步 `gt-open-change`，退场完成后 core 发出 `gt-after-close`，Vue 包装转发为 `afterClose`。业务使用独立的显示状态，在 `afterClose` 后再清空详情数据，防止退场时内容闪空。快速重新打开会取消待执行的销毁；组件卸载立即释放 portal、事件与计时器。减少动效偏好下直接关闭。
- 分段 Tabs 的底色和选中底色以 `#66CCFF` 混合主题面板色。内层圆角等于外层圆角减去 padding 和边框宽度，indicator 与 tab 共用该圆角。
- `gt-input` 聚焦使用 1px 内描边，颜色变化默认过渡 180ms；减少动效偏好下取消过渡。
- `gt-checkbox` 的隐藏原生 input 必须相对自身 label 定位，防止焦点自动滚动外层 `gt-scrollbar`，裁掉权限列表可视区。
- 插件页操作按钮使用 `UiButton` 的 `prefix` 图标插槽并保留文字；本地图标复用 SVG 组件，不依赖运行时网络图标请求。
