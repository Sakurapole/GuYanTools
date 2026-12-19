# 从 Web Components 生成 Slint、GPUI 和 wgpu 控件

2026-12-18，Windows 工作区验证。**结论：以组件族为单位做构建期转换。** 不把浏览器带进 Rust 应用，也不把 Stencil 的任意 TypeScript 翻译成 Rust。先让浏览器求出实际布局和样式，再用小型、可校验的中间表示（IR）生成各自的原生源码。一个组件族第一次需要编写适配器；其覆盖的尺寸、配色和有限交互规则，之后只改 Web 一处。

目前是 **Gallery 可选实验**。自动生成仍只对四个组件族、九个标签开放：Switch、Radio、Checkbox 的受控选择标记，Button、IconButton 的操作行，SettingRow 组合布局，以及 Card、Toolbar、PanelHeader 的通用布局树。全量 60 个标签现在都进入能力矩阵和 canonical contract；当前状态为 9 个 `constrained-generated`、39 个 `native-required`、10 个 `contract-only`、2 个 `blocked`。复杂组件的三端骨架只表达共享契约和 gap，不替代尚未完成的原生视图。

## 复现

使用本仓库的 pnpm 依赖、桌面端 Electron 二进制和 Rust 工具链（含 `rustfmt`），在仓库根目录执行：

```powershell
pnpm run native-components:port
pnpm run native-components:port:test
pnpm run native-components:capabilities
pnpm run native-components:contracts
pnpm run native-components:readiness
pnpm run native-components:promotion
pnpm run native-components:check
```

- `native-components:capabilities` 从 60 个组件源码生成能力报告、Gallery 能力模块、Rust 状态表和三端 `native-required` 骨架入口；`native-components:contracts` 生成全量 TypeScript canonical contract。`native-components:readiness` 汇总三个 kit 的 backend 状态，`native-components:promotion` 检查 production promotion gate。上述命令都不启动 Web 采样浏览器。
- `native-components:port` 同步能力产物和当前 9 个生成组件的三端源码；`native-components:check` 检查能力产物、契约产物和三端生成输出是否一致。
- 第一条从当前 TSX 和 CSS 生成三套源码，不用先构建 `dist`。输出清单、采样和 IR 到 `output/native-port/report.json`（已忽略）。不改变未变化的生成文件，不覆盖缺少生成标记的文件。
- 第二条重新采样并检查生成物、模拟 Web CSS 修改、测试拒绝路径，随后在三个独立 kit 中分别执行 `cargo test --locked --test web_port`。初次运行需准备 Cargo 依赖和系统字体。
- `pnpm run native-components:port --check` 只检查是否需要重新生成，不改仓库文件，不编译 Rust。`pnpm --silent run native-components:port --inventory` 只向标准输出打印接口 JSON，不启动 Electron。

脚本位于 `packages/ui-core/scripts/native-port/`。三个 kit 的 `gallery/web_port/` 下，`selection`、`action`、`layout`、`foundation` 和 `vectors` 是生成文件（Slint 为 `.slint`，其余为 `.rs`），`row` 是两个按钮共用的手写行布局，`tests/web_port.rs` 是手写测试。生成代码使用现有 kit 提供的 `UiTheme` / `GeneratedPressable`、`GpuiTheme` 和 `Canvas` / `ThemePalette`，不是可脱离本仓库直接编译的独立 crate。

## 为什么从选择标记开始

工作区扫描到 60 个 `gt-*`，共 284 个组件属性、62 个事件和 13 个方法（按声明计，不去重）。其中 213 个属性的类型直接是 `string`、`boolean` 或 `number`。29 个组件的模板包含 `slot`，11 个包含表单输入元素，11 个包含 SVG；这些集合有重叠。**属性能提取不代表组件能转换。** 例如直接从类型声明看不出选中后再点击 Radio 是否会再次派发事件。

即使三端已共享 token，组件局部 CSS 仍会漂移。试验前 `gt-switch` 默认轨道宽度在 Web 为 42px，而 `ui/forms.slint`、`src/component/forms.rs` 和 `src/widgets/controls.rs` 的手写值分别为 44、40、40。开关和单选都能表示为圆角底轨、圆点和一次点击决策，但点击行为不同，适合检验能否共用同一个转换器。

| 控件        | Web 实测 `sm` / `md`            | 归纳出的行为                               |
| ----------- | ------------------------------- | ------------------------------------------ |
| `gt-switch` | 34×20 / 42×24；圆点直径 16 / 20 | 点击取反；圆点移动，不隐藏                 |
| `gt-radio`  | 14×14 / 18×18；圆点直径 6 / 8   | 只允许从未选中变为选中；已选中再点击无事件 |

两者禁用透明度均为 0.58，禁用点击不产生变更。测试在内存中只给小号开关加一条宽度覆盖（34 → 41），重测后同一份输入让三个后端都输出新宽度，没有手改 Rust 或 `.slint`。这证明了已建模属性的迭代路径，不是对 60 个组件给出一个猜测的自动化比例。

## 第二轮：复选框和按钮

本轮实际执行了 **1,504 组 Web 采样**，不是 1,504 组原生窗口截图。每个样本都在真实 Web Component 上测量并调用内部控件的 `click()`。三端在各自的测试中编译生成物，抽取代表性场景验证布局、绘制或点击。

| 组件           |    样本 | 验证内容                                                                                                |
| -------------- | ------: | ------------------------------------------------------------------------------------------------------- |
| Switch / Radio | 16 + 16 | 两主题 × 两尺寸 × checked × disabled，保留第一轮覆盖                                                    |
| Checkbox       |      32 | 额外遍历 `indeterminate`，验证方框圆角、勾和横线的 SVG、点击后取反且清除半选、禁用时不改变状态          |
| Button         |     768 | 两主题 × 三尺寸 × 四变体 × active × disabled × 八种内容（空、图标、短文、长文、前缀、后缀、双侧、铺满） |
| IconButton     |     672 | 相同状态维度 × 七种内容，含圆形和带文字的胶囊形                                                         |

**复用结果**：按钮只需一套行布局适配器。两种标签的插槽来源和布局能力在 `matrix.mjs` 声明；各端的 `row` 不判断具体标签，使用生成的尺寸、颜色、圆角和内容策略。原生端根据当前文字重新测量宽度，不使用 Web 样本文字的宽度。Checkbox 则不是直接套用 Radio：首次需要补齐三端的路径绘制，以及 `checked` / `indeterminate` 两个独立的状态。能省掉的是同类控件和已支持样式的重复开发，而不是所有原生代码。

**增量试验**：在内存里分别修改小号开关宽度（34 → 41）、复选框 SVG 线宽（2 → 3）、按钮间距（8 → 11）、小号图标按钮边长（28 → 32）。每项都重新采样，单独代入正常输入后检查输出差异：恰好改变该族的三个生成文件，另一族不变。修改版比较的是 IR 和生成源码；三端 Cargo 测试运行的是工作区真实样式生成的版本。另有缺样、重复状态、未知颜色、错误槽位顺序、非支持路径和禁用事件的拒绝测试。

**实测差异**：默认主题、16px SVG 占位和当前 Windows 字体下，纯图标 IconButton 的三档边长是 28、34、40px；带文字时三档均测得字号 14.4px、左右内边距 14px，纯文字高度 36px，图文组合高度 38px。普通 Button 的图文间距为 8px，IconButton 为 6px。原型按实测结果分别建模，不修改 Web CSS。行内基线带来的 1px 垂直差异在原生端按居中处理。更换系统字体或 Electron 后应复核生成差异。

## 转换路径

1. **接口**：`source.mjs` 用当前 Stencil 编译器的 `transpileSync` 读取每个组件的属性、默认值、事件、方法和元素。它是单文件信息，不等同于跨模块类型检查。仅编译并运行白名单内的试验控件及本地样式；目前不处理依赖图、CSS `@import`、外部资源。Stencil 升级时需复核元数据、内部模块和 CSS 导入格式。
2. **观测**：`probe.cjs` 在临时目录启动无桌面 preload、禁止网络的离屏 Electron 窗口。`browser.mjs` 分批挂载 `matrix.mjs` 定义的状态，加载 `tokens/tokens.json` 的两套主题，关掉动画，等待插槽更新，测量 Shadow DOM，记录 `gt-change`、`gt-click` 和点击后的状态。
3. **校验**：`selection.mjs` 校验圆点或单条描边轮廓；`action.mjs` 校验居中单行布局、内容顺序和各组测量值能否由同一规则解释；`layout.mjs` 校验组合结构和子控件占位。用两种主题的颜色交集区分 token，避免白色与浅色 surface 混淆。超出支持范围的尺寸域、槽位、路径或状态会阻止生成。未采样的 CSS 不在 `--check` 的覆盖内。
4. **生成**：`compile.mjs` 调用 `emit.mjs`、`emit-action.mjs` 和 `emit-layout.mjs`，分别输出 Slint 的声明式组件、GPUI 和 wgpu 的原生代码。调用方控制选中、激活、禁用等状态；Checkbox 返回下一组 `(checked, indeterminate)`，Radio 的 `value` 仍由调用方绑定。Rust 运行时不加载 JS、HTML、浏览器或采样 JSON。

Slint 测试检查软件渲染和指针事件，GPUI 使用测试窗口测量布局并模拟点击，wgpu 使用 kit 的离屏 Canvas 检查像素和逻辑坐标命中，并非 GPU 窗口验收。表单语义、完整 ARIA、宿主 CSS 覆盖及极窄容器的溢出行为没有自动迁移。没有验证跨平台或逐像素一致性。

## 第三轮：四端窗口实测

通过 [Rust Component Gallery](rust-component-gallery.md) 在同一窗口切换「手写实现」与「自动生成」，窗口回传 `implementation` 确认实际选择。`pnpm run gallery:compare` 使用当前 Web 画布和三个真实原生窗口生成对照图。测试覆盖带双侧图标的长按钮、圆形图标按钮、半选框、开关、单选和禁用按钮。每个框架还通过 `gallery:verify` 的 142 次示例加载、58 次事件及退出检查；这些协议检查不等同于鼠标点击。

在系统缩放 **125%** 下首次对照发现 wgpu 的 `Enable notifications`、`Standard` 和长按钮末尾被截断：布局用编辑器的字体度量，绘制却使用 Canvas 的另一套字体。现在直接用 `Canvas::label_width` 与绘制共享字形前进宽度，并修正了圆角曲线。复测三个样本均能显示完整文字。另有 wgpu 的 100%、125%、150%、200% 离屏度量与命中回归测试，这不代表四个系统缩放都做过原生窗口验收。

Slint、GPUI 的 Gallery 测试检查了原生点击、空格激活和切回手写实现；尚未覆盖所有平台的焦点可见性、屏幕阅读器、拖拽与动画。

## 第四轮：复用字体、效果、图标和过渡

本轮不增加组件，沿用 1,504 组 Web 状态。每个 kit 从 2 个生成文件增加到 4 个，公共 token 和图标与组件族代码分离。

- **字体**：在 Shadow DOM 内读取实际标签的字号、字重，用 Canvas 文本度量判断 CSS 字体栈中第一个可用的字体。Radio 和 Checkbox 的字号、间距和禁用透明度不再由三个框架分别写死。wgpu 复用 `fontdb` 与字形缓存，按字体、字重选面，缺字按字符回退；测量与绘制共用同一组字形。生成环境的字体会影响结果，不等同于完整的复杂文字排版。
- **视觉效果**：`foundation.mjs` 解析浅深主题的焦点环和滑块阴影。Slint 和 GPUI 用独立描边显示焦点，wgpu 画外环，命中区域保持原大小。wgpu 在不透明画布上对局部绘制结果做一次透明度合成，避免禁用态逐层叠加；滑块阴影采用径向近似，不承诺逐像素一致。
- **矢量**：`vectors.mjs` 是 Web 画布和生成器共用的注册表。支持 `+`、`-`、`check`、`close`、`arrow-right` 五个图标键，支持多段绝对坐标折线。未知键保留原先的文本回退，不接受外部 SVG 标记或任意路径脚本。
- **动效**：生成层现在同步有限且可验证的 motion contract：Switch/SettingRow 的滑块使用 `SwitchMotion`，Button/IconButton 的 hover lift 与 press scale、Checkbox/Radio 的 hover scale 和 indicator 变化由 Slint 属性动画或 GPUI/wgpu 的 `ScalarMotion` 插值驱动。按压动画不改变命中框，`reducedMotion` 或 disabled 会立即收敛到终态。仍不承诺任意 CSS transition、keyframes 或复杂组件时间线。

`pnpm run gallery:compare` 在 Windows 125% 实机环境复测。按四格截图中按钮主色填充的横向跨度统计，英文长按钮由 Web / Slint / GPUI / wgpu 的 282 / 282 / 306 / 294 变为 282 / 282 / 282 / 282。中英混排按钮这次为 196 / 196 / 198 / 198。测量的是对照图逻辑像素，不是原生设备像素。`metrics.json` 记录 Web DOM 宽度、四格填充宽度、差值和焦点环样本；长按钮偏差超过 3px 或焦点示例在任一格缺少可辨识描边时验证失败。该检查不验证完整图标轮廓或动画逐帧相等。

## 第五轮（基础控件）：布局、交互、矢量并行验证

`pnpm run native-components:port` 从工作区一次生成 17 个 Web/Slint/GPUI/wgpu 生成文件，并同步能力矩阵衍生产物。报告的 `summary` 区分 **3,004 个 Web 样本**、80 个布局样本、1,420 个组合布局样本和 **6,016 次交互视觉读取**。`--check` 同时检查能力产物、全量 canonical contract、native-required skeleton registry、白名单生成物和共享 tree/templates.rs。

### Layout：横向伸缩和纵向文本列

- `gt-setting-row` 的真实结构是横向 Flex、一个 `flex: 1 1 auto` 的文本列、可选值和不可缩小的子控件。`control` 是 **part**，其中的开关放在默认插槽，不是 `slot="control"`。采样挂载真实 `gt-switch`，验证内部按钮覆盖插槽、尺寸与独立生成的开关匹配、一次点击只冒泡一个 `gt-change`。
- 两主题 × checked × bordered × 240/440px × 五组内容，包含数字 0、长标题、缺少提示或值。`layout-browser.mjs` 采集可见节点、样式和相对几何；`layout.mjs` 检查间距、内边距、对齐、主列伸缩、行高、底边和省略。只把规则编入后端，不写入采样文案或测得的字宽。测试在内存中同时改变根行内边距、间距、对齐和列间距，验证仅三份布局代码发生变化。
- Slint 通过约束和原生 Text 排版；GPUI 使用 Flex 和单行省略，避免首次零宽测量被缓存；wgpu 的 `flow.rs` 复用实际字形宽度，按剩余空间省略标题、换行提示并返回子控件位置。Gallery 约束为窗口左右各留 24px、最大宽度 440px。只让子开关响应输入，不让整行点击切换。
- 目前只接受上述布局结构，不是任意层级的 Flexbox / Grid 引擎。没有覆盖多行 flex-wrap、任意子树替换、极端超长尾值、复杂字素簇或所有浏览器断行规则。

### Interaction：视觉采样与真实输入分离

`interaction-browser.mjs` 在隔离的 Shadow DOM 样式中临时将 `:hover`、`:active` 变成受控标记，分别测量静止、悬停、按压、悬停且按压。持久属性 `[active]` 是独立维度。对照画布保留原生指针选择器，禁用状态不预览焦点或按压。`interaction.mjs` 从双主题归纳颜色和变换，检查尺寸/插槽组合不改变规则，遇到无法表达的样式差异时停止生成。

| 控件            | 悬停                          | 按压               |
| --------------- | ----------------------------- | ------------------ |
| Button          | 变体色、上移 1px（非 active） | 内容缩放到 0.97    |
| IconButton      | 变体色、上移 1px（非 active） | 图标缩放到 0.9     |
| Checkbox、Radio | 描边变化、标记放大到 1.04     | 无独立按压样式     |
| Switch          | 无独立悬停样式                | 滑块纵向缩放到 0.9 |

GPUI 与 wgpu 共用 `native-ui-contract/src/gallery/input.rs` 的单控件输入状态。Slint 的 `GeneratedPressable` 以原生焦点与指针事件实现相同决策，不改变原有手写控件。Tab 定位可用控件；Space / Enter 以匹配的按下和释放激活一次；控件外释放、失焦、禁用或切换示例会取消待激活状态。视觉变换不扩大命中框。减少动效时保留状态配色、去除位移与缩放。这里实现的是单控件 Gallery 导航与视觉端点，不是完整键盘焦点链或 CSS 过渡时间线。

### Vector：构建期解析白名单图标

`vector-assets.mjs` 读取显式登记的本地文件：`vector-icons/` 中的月牙和文件夹、Storybook favicon 的前景轮廓。加上原先五个键共八个。`vector-path.mjs` 支持绝对和相对 `M/L/H/V/C/Q/A/Z`、重复参数、多子路径、单色填充及描边，构建期按误差界细分为受限顶点。Checkbox 的单条描边也走同一解析器；测试用真实 TSX 编译结果替换为二次曲线，验证三端输出一起变化。

只接受已审查的 SVG 外壳，不支持运行时传入文件名、XML、变换、脚本或外链。单条路径最多 4,096 字符、128 个命令、16 个子路径、512 个采样点；非有限坐标、越界轮廓或过于复杂的路径会被拒绝。`vectors.mjs` 现在是生成文件；加图标时修改资产与登记表，不手改生成文件。未知键仍回退到纯文本。

### 验收与已知偏差

Windows 125% 的 16 组四端对照中，带值和省略标题的设置行，开关中心相对画布中心的横向偏移为 Web / Slint / GPUI / wgpu 的 199 / 199.5 / 199.5 / 199 个逻辑像素。四端短标题可见跨度均为 100px。长标题省略位置受字体渲染影响，末端分别约在 310 / 309 / 302 / 301px。检查同时覆盖标题墨迹、开关位置、图标墨迹、悬停主色和减少动效前后按压图标的面积变化。`gallery:verify` 三端各通过 146 次加载、62 次事件和标准输入结束退出检查。协议测试与真实控件输入、视觉测试分开执行。

## 第六轮：布局树、组合插槽和视觉回归

本轮把“新增一个组合 Web 组件是否还要改三个 Rust 后端”作为验收目标，而不是继续为每个标签复制三套模板。

### 组合编译链

- tsx.mjs 使用 TypeScript AST 解析当前 Stencil render，输出受限的可序列化树：part、静态 slot、hidden 依赖、条件子树和已注册的 gt-* 子组件。拒绝动态 JSX、调用表达式、spread、重复槽位、不安全属性和未注册依赖。
- composition.mjs 是浏览器可直接复用的插槽链接器。Card 的空 heading/footer 不创建节点，PanelHeader 的空 actionLabel 不创建按钮，Toolbar 的默认位置是第一项 leading、后续 trailing；named slot 的按钮用包装节点保持 display: contents 语义。
- 当前三个组件都通过同一个 gallery::tree::Scene 进入 Slint、GPUI 和 wgpu。后端只负责文字测量、绘制和原生输入，不再为 Card、Toolbar、PanelHeader 各写一个布局模板。

### 共享布局树

native-ui-contract/src/gallery/tree.rs 支持受限的 row/column、gap、padding、grow/shrink、wrap、对齐、自动高度、文本换行、Box、Rule 和 Button。tree/templates.rs 是生成文件，由 Web 真实 Shadow DOM 样本归纳出属性规则；运行时只接受白名单组件和受控 props。

| 组件        | 组合结构                                      | 原生事件                |
| ----------- | --------------------------------------------- | ----------------------- |
| Card        | header / body / footer 三层，空 slot 自动省略 | 无；空白表面不可点击    |
| Toolbar     | leading / main / trailing，默认槽位按序映射   | child index -> gt-click |
| PanelHeader | 可伸缩文本列 + 可选 actions                   | child 0 -> gt-click     |

本轮共采样 3,004 组 Web 状态，其中 1,420 组组合布局样本，并继续保留 6,016 次 Hover/Pressed 视觉观察。生成结果为 17 个文件，其中新增共享 contract 场景模板；三端原生测试均覆盖组合按钮命中、禁用、移出释放、Tab、Enter/Space、失焦和空白区域不激活。

### 四端视觉回归

gallery:compare 保留既有 1–16 组对照，并新增 17-card、18-toolbar、19-panel-header。视觉比较读取真实 Web iframe 的 Shadow DOM、part、slot、文本 Range 和几何，再在同一张四端截图中按 surface/text/icon/rule 区域比较每个 kit。不是整图像素相等；失败会生成 visual-report.json 和按 kit 的 diff 图。Card 外框的阴影扩散不作为硬边界，仍要求颜色、像素差、文本、分隔线和子按钮区域通过。

组合组件验证已在 Windows 125% 下完成，Card、Toolbar、PanelHeader 的四端截图门禁通过；三端每个 Gallery 协议套件目前为 158 次 story loads、74 次事件。

### 运行边界

这不是完整 CSS/Flexbox 编译器：不支持任意 Grid、复杂伪元素、跨组件动态 slot、IME、拖拽或异步布局。新增组件必须先通过 TSX 安全解析、插槽依赖校验、真实 Web 采样和四端视觉回归，再加入生成白名单。

native-components:port --check 当前还会检查 capability matrix 派生产物、TypeScript canonical contract、Rust capability/skeleton registry、Web 生成的 vectors.mjs、三个 kit 生成物和共享 tree/templates.rs，避免边界状态与生成代码漂移。

## 方案取舍与后续建议（未实施）

| 路线                               | 能节省什么                       | 对本仓库的限制                                                           |
| ---------------------------------- | -------------------------------- | ------------------------------------------------------------------------ |
| WebView 直接挂载 `gt-*`            | 复用整套 DOM、脚本和 CSS         | 不是三套原生控件；只能作为允许 Web 运行时的页面备选                      |
| 通用 TSX 转译或多目标编译器        | 复用语法树、部分模板和类型信息   | 仍需适配 Shadow DOM、CSS 布局、事件和三个原生后端；不应先重写现有 Web 库 |
| 按组件族生成原生代码               | 已支持的变体改一次、三端重新生成 | 首个组件有建模成本；只适用于输入状态有界、结构可验证的部分               |
| 共享 Rust 状态规则、原生端手写视图 | 复杂交互规则只写一次             | 各端仍要承担绘制、焦点、输入法、系统服务等差异                           |

**下一步不是给剩余 54 个标签逐个写模板。** 若每加一个同类标签都要改三个后端，应该停止扩写模板，改为仅生成接口和测试。

1. **选择与操作**：补充多控件焦点链、颜色过渡和真实键盘可访问性，确认带文字 IconButton 的三档尺寸是否符合设计预期。
2. **组合与编辑**：先验证卡片和工具栏能否复用布局原语与插槽绑定；输入、日期选择器、树和多级菜单先生成属性类型、默认值、事件和缺口清单。不从有限点击样本推断 IME、拖拽、异步或跨窗口行为。参考现有 `native-ui-contract/src/menu.rs` 把菜单导航等纯规则写一次，保留各端原生绘制与焦点处理。
3. **接入门槛**：逐项审查未支持能力并完成更多 DPI 和原生交互验证后，再决定是否把生成层从 `gallery/web_port/` 提升到正式 kit，保留手写适配层。继续使用现有 `native-components:generate` 维护设计样本，不向共享 fixture 写入事件或无障碍断言。
