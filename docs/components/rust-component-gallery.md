# Rust Component Gallery

Gallery 在浏览器中提供组件目录、参数编辑、事件记录和 Web Components 参考画布。Slint、GPUI、wgpu 各自创建一个可操作的本机窗口。三个窗口可以同时打开，共用当前示例和主题。验证环境为 Windows 桌面。

## 使用

在仓库根目录执行以下命令。首次运行需要 pnpm 工作区依赖、Rust 工具链和可用的图形桌面。

```powershell
pnpm run gallery
```

打开 `http://127.0.0.1:6010`。开发时若 `packages/ui-core/dist` 已是当前版本，可以直接使用 `pnpm run gallery:dev`。端口由 `GALLERY_PORT` 设置。默认每套组件库使用各自的 `target/`。设置 `CARGO_TARGET_DIR` 后，Gallery 会为每个框架追加独立子目录，避免同名的 gallery 可执行文件互相覆盖。

1. 按 `/` 聚焦搜索框。输入组件中文名、标签或英文名称，按 Enter 选择第一项。可以直接打开 `/#date-picker` 等地址。
2. 点击窗口区的“打开”或“全部打开”。第一次编译需要一些时间。窗口状态会在进程加载当前示例后更新。错误详情在事件面板中。
3. 在“参数”中编辑属性，切换浅色和深色主题。“减少动效”初始值跟随系统，手动选择后会保存在当前浏览器。数组和对象使用 JSON，编辑后离开输入框生效。Web 画布使用 ui-core 的真实自定义元素，浮层限制在独立文档中。
4. 直接操作任意原生窗口，在事件面板中查看来源、事件名和载荷。共享值会传回其他窗口。焦点、指针悬停、滚动与编辑过程由各框架处理。动效示例可通过“播放下一步”改变数据。JSON 面板展示当前故事。
5. 切换组件时已有窗口会复用。关闭单个窗口、点击“全部关闭”或关闭 Gallery 标签页可以释放对应预览进程。Ctrl+C 停止本机服务。

## 对照手写和生成实现

目录中带「生成」标记的 Button、IconButton、Switch、Checkbox、Radio、SettingRow、Card、Toolbar 和 PanelHeader 支持切换。默认仍是「手写实现」。选择「自动生成」后三个窗口会在原处替换控件，不重置参数、主题和选中状态。切换到其他组件时自动使用手写实现，返回支持的组件时沿用本页的选择。Web 参考画布始终使用真实的 `gt-*`。

在 Windows 上点击「全部打开」，等三个窗口都报告当前实现，再点「四端对照」。左上角为同一组参数的只读 Web 参考，其余三格是本次请求时三个原生窗口的真实画面，标注各自的系统缩放。原生画面不是实时流，关闭对照框、调整参数后再次打开即可更新。建议试一下 `button` 的 `prefix`、`suffix` 和长标题，`icon-button` 清空 `label` 后切到 `circle`，以及 `checkbox` 的 `indeterminate`。

对照功能使用 Windows PowerShell、System.Drawing 和 `PrintWindow`，不抓取整个桌面。仅允许本机服务从当前会话启动的三个 Gallery 子进程读取客户区，浏览器不能指定 PID、窗口句柄或输出路径。窗口最小化、版本未同步、系统策略禁止运行脚本或截图失败时，请恢复窗口后重试；独立窗口预览不依赖截图功能。

在生成模式下可按以下方式对照：

- 以 `focused`、`hovered`、`pressed` 预览焦点环、悬停和按压，不会触发业务事件。`active` 是持久状态，不等于按压。禁用态屏蔽交互。直接在原生窗口内移动鼠标、拖到控件外释放，或按 Tab 后用 Space / Enter 验证真实输入。
- Button 的 `prefix` / `suffix`、IconButton 的 `icon` 输入框提供生成的候选键：`+`、`-`、`check`、`close`、`arrow-right`、`moon`、`folder`、`align-left`。其他内容按文本展示。选择月牙图标并按压，再切换「减少动效」比较缩放。切换 Switch 的 `checked` 可以看滑块位置过渡。
- 在 `/#setting-row` 输入长标题，清空或恢复 `hint` 与 `value`，缩窄窗口观察标题省略和提示换行。默认插槽内的开关才是点击目标；`checked` 和交互参数传给该开关，不属于设置行本身的公开属性。

生成层位于各 kit 的 `gallery/web_port/`。更新 Web 源码后先执行 `pnpm run native-components:port`，再重启 `pnpm run gallery`，关闭、重开原生窗口以重新编译。详见[生成方案与验证范围](web-component-native-port.md)。

## 组件与契约

目录位于 `packages/ui-storybook/gallery/catalog.mjs`，按现有 Storybook 分组，另有原生文本示例。组件 ID 省略 `gt-`，属性沿用 Web 组件的 camelCase 命名。示例将具名插槽的常用文本内容表示为 `heading`、`label`、`description` 等字段。控件示例采用受控数据，文件选择只返回用于展示的文件信息。

每套 kit 保留独立 Cargo 工作区和原生控件实现。预览入口是 `native_apps/crates/native-ui-kit-*/examples/gallery.rs`。驱动在 `native_apps/crates/native-ui-contract/src/gallery.rs`，示例交互规则在同名目录下。共享设计 fixture 仍只描述视觉样本，原有 P0 工具与测试不依赖浏览器服务。

单独运行某个窗口可以用 `cargo run --manifest-path native_apps/crates/native-ui-kit-slint/Cargo.toml --example gallery -- --stdio`。每行传入一个 UTF-8 JSON 对象。

```jsonl
{"component":"switch","props":{"checked":true},"revision":1,"dark":false}
{"type":"action","name":"activate","value":null}
{"type":"shutdown"}
```

故事顶层可选 `implementation: "manual" | "generated"`，省略等同 `manual`。服务拒绝未知实现或不支持的生成组件。进程返回 `loaded` 或 `event`，并附带组件 ID、实现和版本。控制台忽略旧示例的返回值。标准输入结束后窗口退出。服务仅监听本机回环地址，原生进程限于三个固定 Cargo example，每个页面独立管理窗口。

### 多级菜单

打开 `/#menu`，悬停或点击 **其他 → 食物**，再选 **苹果派**。关闭后点 **人物和食物** 可以重开。三套原生控件和 Web 参考画布使用同一份 `items`，每个父项的 `children` 对应 Web Component 的 `<gt-menu slot="submenu">`。分隔线写成 `{ "divider": true }`。行可以设置 `icon`、`danger` 或 `disabled`；空的 `children` 视为普通菜单项。

```json
{
  "visible": true,
  "x": 12,
  "y": 12,
  "items": [
    { "id": "open", "label": "打开" },
    { "divider": true },
    {
      "id": "copy",
      "label": "复制为",
      "children": [
        { "id": "path", "label": "完整路径" },
        { "id": "link", "label": "链接", "disabled": true }
      ]
    }
  ]
}
```

- ↑ / ↓ 跳过分隔线和禁用项，Home / End 跳到首尾，→ 或 Enter 展开，← 或 Esc 返回父项。根菜单按 Esc 或点击外部关闭整个菜单。可用 `closeOnClickOutside: false` 关闭外部点击行为。
- 原生菜单在 `guyantools_native_ui_contract::menu` 中共用 `panels` 和 `apply`。各框架负责绘制、命中测试和焦点。指针动作 `menu-hover` / `menu-pick` 的参数为 `[层级, 行索引]`（均从零开始，包含分隔线），键盘动作 `menu-key` 传入键名。`menuPath` 和 `menuFocus` 是当前窗口的导航状态，不需要配置。
- 展开父项不发出点击事件。选择叶子项后，事件面板先显示 `gt-click`（含 `id`），再显示 `gt-close`（`reason: "select"`）。关闭时清空展开路径，下一次从根菜单打开。

## 组合生成组件

Card、Toolbar、PanelHeader 使用同一个共享布局树生成器。TSX 解析器先确认 part、slot、条件渲染和 gt-button 依赖，Gallery 再从真实 Web Shadow DOM 读取布局；三个 Rust kit 只实现 Scene 绘制、文字测量和原生按钮输入。

- Card：空 heading/footer 不生成 slot，卡片空白不可点击。
- Toolbar：默认第一项放 leading，后续放 trailing；显式 slot 只允许 leading/main/trailing。
- PanelHeader：actionLabel 为空时不生成按钮，有值时通过 child index 派发 gt-click。
- 组合组件支持 Tab、Enter、Space、禁用、移出释放、失焦和 story 切换取消。

四端对照新增 17-card、18-toolbar、19-panel-header；失败会写入 visual-report.json 和按 kit 定位 diff 图。

## 验证

- `pnpm run gallery:test` 检查目录与 ui-core 的覆盖、本机服务及 Rust 行为测试。
- `pnpm run gallery:verify` 额外构建并运行三个真实窗口，按浅色、深色切换所有示例，断言事件载荷与退出流程。请在图形桌面执行。
- `pnpm run gallery:compare` 检查生成文件，在 Windows 上启动临时服务及三个真实窗口，自动操作 Gallery、检查半选状态及手写回退，将界面、19 组对照图和 `metrics.json` 写入 `output/native-port/gallery/`。需要最新的 `packages/ui-core/dist` 和桌面端 Electron。验证英文长按钮宽度、焦点描边、设置行标题与开关的占位、图标墨迹和悬停配色；系统未启用减少动效时，额外比较月牙图标的按压缩放。不是全图逐像素相等断言。
- `cargo test --locked --manifest-path native_apps/crates/native-ui-kit-gpui/Cargo.toml` 运行单套组件测试，替换为 slint 或 wgpu 可以检查另外两套。组件库测试涉及真实字体、图形适配器和 Node 目录数据。
- `pnpm --dir packages/ui-storybook run test:catalog` 与 `pnpm run native-components:test` 检查既有 Storybook 和 P0 设计 fixture。

加载与事件断言只证明进程和交互数据路径。验收新组件时还需实际检查渲染、鼠标、键盘、焦点、禁用与弹层行为。跨框架的像素、操作系统文件对话框、IME 以及平台无障碍桥接需要单独验证。
