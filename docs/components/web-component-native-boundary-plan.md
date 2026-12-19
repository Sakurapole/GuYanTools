# Web Component 到 Rust UI 的能力边界实施方案

> 状态：Phase 0–5 门禁已实现；当前 39 个 native-required 为 native-candidate，production promotion 保持 0
>
> 基线：2026-12-18 当前工作区
>
> 相关现状：[从 Web Components 生成 Slint、GPUI 和 wgpu 控件](web-component-native-port.md)、[Rust Component Gallery](rust-component-gallery.md)

## 1. 目标与结论

当前已完成 P3 的共享 reducer contract、P4 的三端 native readiness 登记和 P5 的 promotion gate。三个 kit 的现有手写组件都已纳入 readiness 报告；39 个复杂组件可作为 native candidate，但 production promotion 仍为 0，因为生产宿主切换和回退策略尚未实际接入。

本方案不追求把任意 Web Component、CSS、DOM 和浏览器行为直接编译成 Rust UI。目标是让 60 个 Web Component 都进入同一套可审计的能力边界，同时保留三种实现路径：

```text
全量组件       -> 统一契约、接口清单、依赖和缺口报告
受限组件       -> 构建期采样 + 受限 IR + 自动生成 Slint / GPUI / wgpu
复杂组件       -> 共享状态 reducer / 事件契约 + 三端 Rust 原生实现
当前不可承诺   -> 明确 blocked 原因，不生成假实现
```

当前已有 9 个组件进入受限自动生成：

```text
gt-switch       gt-radio          gt-checkbox
gt-button       gt-icon-button    gt-setting-row
gt-card         gt-toolbar        gt-panel-header
```

本方案要补齐的不是继续扩大通用布局树，而是：

1. 为全部 60 个组件建立能力矩阵。
2. 把 Props、Events、Methods、Slots、依赖和缺口变成统一产物。
3. 为 `native-required` 组件生成可编译的 Rust 契约和实现骨架。
4. 把共享 reducer 与 Slint、GPUI、wgpu 的视图实现彻底分离。
5. 用自动门禁保证矩阵、生成器、Gallery 和文档不会互相漂移。

## 2. 不变的边界

### 2.1 不做的事情

以下能力不进入通用 Web 到 Rust 转换器：

- 任意 CSS Grid、完整 Flexbox intrinsic sizing 和浏览器布局算法。
- 任意 TypeScript 表达式、函数调用、动态 JSX 或 JSX spread。
- 任意运行时 SVG、外部 CSS、远程资源和不可信图标路径。
- 浏览器 DOM、WebView、JavaScript 或采样 JSON 进入 Rust runtime。
- 试图统一 IME、平台无障碍、系统焦点链、拖拽捕获和跨窗口服务。
- 用自动生成代码替换尚未通过原生行为和视觉门禁的生产组件。

### 2.2 必须保持的原则

- Web Component 是视觉和公开接口的参考来源，不是 Rust runtime 依赖。
- 生成器只接受已注册、可验证、有限的能力子集。
- 复杂组件的业务状态和事件语义共享，视图和平台输入由三个 kit 自己实现。
- Gallery 中 `manual` 默认优先，`generated` 只对矩阵中允许的组件开放。
- 生成文件带有生成标记，`--check` 必须能发现源码和生成物漂移。
- 所有新增能力先进入契约和测试，再进入具体框架实现。

## 3. 目标能力矩阵

新增正式文件：

```text
packages/ui-core/native-components/capability-matrix.json
```

该文件是组件迁移状态的唯一声明来源。现有：

```text
packages/ui-core/scripts/native-port/matrix.mjs
```

继续保留，但职责收窄为受限生成器的视觉和采样矩阵，不再承担全量组件分类。

### 3.1 顶层结构

```json
{
  "version": "1.0.0",
  "components": {
    "gt-button": {
      "status": "constrained-generated",
      "family": "action",
      "priority": "p0",
      "contract": {
        "props": true,
        "events": true,
        "methods": true,
        "slots": true,
        "dependencies": [],
        "gaps": []
      },
      "backends": {
        "slint": "generated",
        "gpui": "generated",
        "wgpu": "generated"
      },
      "unsupported": [],
      "tests": ["contract", "generator", "native-input", "visual"]
    },
    "gt-input": {
      "status": "native-required",
      "family": "form",
      "priority": "p0",
      "contract": {
        "props": true,
        "events": true,
        "methods": true,
        "slots": true,
        "dependencies": [],
        "gaps": ["ime", "platform-focus", "validation"]
      },
      "backends": {
        "slint": "skeleton",
        "gpui": "skeleton",
        "wgpu": "skeleton"
      },
      "unsupported": ["generic-css-layout"],
      "tests": ["contract", "reducer", "native-input", "visual"]
    }
  }
}
```

### 3.2 状态定义

#### `contract-only`

已生成统一接口和缺口清单，但暂不承诺 Rust 视觉或行为实现。适用于低优先级、尚未进入 native 交付计划的组件。

#### `constrained-generated`

满足受限转换器的全部条件，可以由 Web 采样生成三端输出。必须同时具备：

- 静态且可解析的模板。
- 已注册的 CSS、颜色、尺寸、字体和 SVG 能力。
- 不依赖 IME、浏览器原生输入、复杂焦点链或平台服务。
- 交互状态能够由有限状态和已知事件表达。
- 三端通过相同样本和视觉区域门禁。

#### `native-required`

需要 Rust 框架原生实现，但仍必须共用 Props、Events、Slots、reducer 和测试契约。典型原因包括：

- 文本输入、IME、光标、选择范围或原生焦点。
- 菜单、弹窗、Dialog、Drawer 等浮层生命周期。
- Tree、Reorder、Transfer 等拖拽、层级或多选状态。
- 复杂键盘导航、平台无障碍桥接或系统服务。
- 异步加载、跨窗口或平台资源访问。

#### `blocked`

当前不能对其语义或平台行为做可靠承诺。不会生成可被误认为完成的 Rust 实现。必须记录阻塞原因、解除条件和复核时间。

### 3.3 状态判定优先级

自动推导和人工覆盖采用以下顺序：

```text
blocked > native-required > constrained-generated > contract-only
```

自动推导只能提出候选状态；最终状态由 `capability-matrix.json` 中的显式策略确认。这样可以避免“因为解析成功就错误地进入自动生成”。

## 4. 统一契约流水线

### 4.1 新增 canonical inventory

新增：

```text
packages/ui-core/scripts/native-port/contract.mjs
packages/ui-core/scripts/native-port/capability.mjs
packages/ui-core/scripts/native-port/contract.test.mjs
```

`source.mjs` 继续负责从当前工作树读取 Stencil 源码和 metadata；`contract.mjs` 负责把结果规范化成全量组件契约；`capability.mjs` 负责能力检测和状态判定。

每个组件的 canonical contract 至少包含：

```json
{
  "tag": "gt-menu",
  "props": [],
  "events": [],
  "methods": [],
  "slots": [],
  "parts": [],
  "dependencies": [],
  "domElements": [],
  "capabilities": [],
  "unsupported": [],
  "adapter": null,
  "status": "native-required"
}
```

### 4.2 Props

从 Stencil metadata 提取：

- 属性名和 HTML attribute。
- 原始 TypeScript 类型和规范化类型。
- 默认值。
- 是否反射、是否可变。
- 字符串 union、布尔、数字、数组、对象和 nullable 信息。
- 当前无法结构化的复杂类型及其 gap。

复杂类型不强行猜测。第一阶段允许保存：

```json
{
  "kind": "opaque",
  "typescript": "MenuItem[]",
  "reason": "requires-manual-schema"
}
```

### 4.3 Events

事件契约包含：

- 事件名称。
- detail 原始类型。
- 可推导的 JSON 形状。
- 触发条件。
- 是否属于用户交互事件、状态同步事件或生命周期事件。

Rust 侧先统一为稳定的序列化事件模型，不把三个 UI 框架的事件类型泄漏到共享契约中。

### 4.4 Methods

方法契约包含：

- 方法名称。
- 参数列表和返回类型。
- 是否同步。
- 是否依赖 DOM、焦点、测量或平台服务。
- 在 Rust 侧对应的 command/action 名称。

无法在 Rust 侧等价实现的方法必须进入 `unsupported` 或 `gaps`，不能只保留名称。

### 4.5 Slots、Parts 和依赖

复用现有 TSX AST 解析器，但将作用从组合组件扩展到全量扫描：

- 提取默认 slot 和 named slot。
- 提取 slot 是否可选、是否有 hidden 条件。
- 提取 `part`、`exportparts` 和公共样式边界。
- 提取模板中的 `gt-*` 子组件依赖。
- 检测动态 slot、递归组合、重复 slot 和未注册子组件。
- 记录依赖组件的能力状态。

依赖规则：

```text
native-required 组件可以依赖 contract-only 组件
constrained-generated 组件只能依赖 constrained-generated 或受支持 foundation
blocked 依赖不得进入生成输出
```

### 4.6 缺口报告

每个组件都必须有稳定的 gap code，例如：

```text
IME_REQUIRED
PLATFORM_FOCUS_REQUIRED
POPUP_LIFECYCLE_REQUIRED
DRAG_CAPTURE_REQUIRED
ASYNC_LAYOUT_REQUIRED
UNREGISTERED_SVG
DYNAMIC_JSX
UNSUPPORTED_CSS_LAYOUT
UNSUPPORTED_METHOD
```

不要只输出自然语言错误。自然语言用于展示，稳定 code 用于测试、统计和 CI。

## 5. 生成产物

同一个 canonical inventory 生成四类产物。

### 5.1 JSON 报告

```text
output/native-port/contract-report.json
output/native-port/capability-report.json
```

只作为构建产物，不提交仓库。

### 5.2 TypeScript 契约

新增：

```text
packages/ui-core/src/generated/native-component-contracts.ts
```

用途：

- Gallery catalog 校验。
- Web 侧 schema 和事件 detail 校验。
- plugin-ui / ui-vue 适配器生成或测试。
- 防止组件 id、Props 和 Events 在不同入口漂移。

### 5.3 Rust 共享契约

新增：

```text
native_apps/crates/native-ui-contract/src/generated/component_contracts.rs
native_apps/crates/native-ui-contract/src/generated/component_events.rs
```

初期使用稳定的 serde 数据结构，不直接生成 Slint、GPUI 或 wgpu 类型：

```rust
pub struct ComponentProps {
    pub component: ComponentId,
    pub values: serde_json::Value,
}

pub struct ComponentEvent {
    pub component: ComponentId,
    pub name: String,
    pub detail: serde_json::Value,
}
```

对于已经稳定的 primitive 和 enum，再逐步生成强类型 wrapper。这样不会因为复杂组件的某个 Props 类型尚未结构化而阻塞全部组件。

### 5.4 Rust 原生实现骨架

对于 `native-required` 组件，生成的是契约和骨架，不是假装完成的控件：

```text
native_apps/crates/native-ui-contract/src/native_required/<component>.rs
native_apps/crates/native-ui-kit-slint/src/native_required/<component>.rs
native_apps/crates/native-ui-kit-gpui/src/native_required/<component>.rs
native_apps/crates/native-ui-kit-wgpu/src/native_required/<component>.rs
```

骨架必须包含：

- Props 入口。
- State 类型或 reducer 接口。
- Action / Event 类型。
- 三端 render/update/input 的明确 TODO 或 `Unsupported` 返回。
- 当前完成度标记。
- 至少一个契约测试和一个缺口测试。

禁止生成空白的“看起来完成”的组件。未完成的骨架必须在 Gallery 和 CI 中显示为 `skeleton`，不能显示为 `generated` 或 `ready`。

## 6. 复杂组件的共享行为层

新增或整理以下共享模块：

```text
native_apps/crates/native-ui-contract/src/components/form.rs
native_apps/crates/native-ui-contract/src/components/popup.rs
native_apps/crates/native-ui-contract/src/components/menu.rs
native_apps/crates/native-ui-contract/src/components/tree.rs
native_apps/crates/native-ui-contract/src/components/reorder.rs
native_apps/crates/native-ui-contract/src/components/validation.rs
```

已有 `gallery/input.rs`、`gallery/interaction.rs`、`menu.rs` 的逻辑不直接复制；应逐步抽出可复用的 domain reducer，Gallery 只保留演示协议。

每个 reducer 遵循：

```rust
pub struct State { ... }
pub enum Action { ... }
pub enum Event { ... }
pub fn reduce(state: &mut State, action: Action) -> Vec<Event>
```

框架层只负责：

1. 把平台输入转成 Action。
2. 调用共享 reducer。
3. 根据 State 绘制。
4. 把 Event 发送回 Gallery、宿主或插件。

框架层不得重新实现第二套业务规则。

## 7. 三端适配边界

### 7.1 Slint

- 负责组件树、原生焦点、键盘和可访问性桥接。
- 共享 reducer 不依赖 Slint。
- 复杂文本输入优先使用 Slint 原生输入能力。
- 生成控件继续只消费受限 Scene 或 generated foundation。

### 7.2 GPUI

- 负责窗口事件、focus handle、文本输入、命中测试和 overlay 生命周期。
- 共享状态通过 typed contract 更新。
- 不把 GPUI 的 element tree 反向暴露到共享 contract。

### 7.3 wgpu

- 负责绘制、命中测试、输入路由和必要的文本测量。
- 复杂文本输入、IME 和无障碍如果没有可靠平台桥接，必须留在 `gaps` 或 `blocked`。
- 不能为了视觉截图而伪造完整输入能力。

## 8. Gallery 和运行时门禁

### 8.1 Gallery 状态来源

Gallery 不再只依赖 `generatedStories` 数组，而是从能力矩阵生成：

```text
generatedStories = status == constrained-generated
nativeStories    = status == native-required && backend != blocked
blockedStories   = status == blocked
```

显示状态至少区分：

```text
手写实现
自动生成
原生骨架
原生实现
暂不支持
```

### 8.2 运行时规则

- `constrained-generated` 才允许 `implementation: generated`。
- `native-required` 必须走 native adapter，不得误走自动生成路径。
- `contract-only` 只能用于契约和接口展示。
- `blocked` 拒绝加载，并返回稳定的 gap code。
- 未知组件、过期 revision、错误 backend 和不匹配的矩阵版本必须拒绝。

### 8.3 生成器规则

`native-components:port` 增加：

```text
--capabilities      输出完整能力矩阵
--contracts         输出全量契约
--check             检查生成物和矩阵一致性
--explain <tag>     输出某组件进入当前状态的原因
```

默认生成行为仍只处理 `constrained-generated`，不能因为某组件出现在 inventory 中就自动生成 Rust 视图。

## 9. 分阶段实施计划

### Phase 0：冻结现状和矩阵骨架

目标：不改变现有 9 个组件行为，先建立全量状态管理。

工作项：

- 新增 `capability-matrix.json` schema。
- 将 60 个组件全部列入矩阵。
- 为当前 9 个组件标记 `constrained-generated`。
- 为现有 P0 复杂组件标记 `native-required` 或 `contract-only`。
- 为暂时无法承诺的视觉实验组件标记 `blocked`，写明原因。
- 增加矩阵完整性测试：不得漏组件、重复组件或出现未知状态。

验收：

```text
60 个组件各有且只有一个状态
9 个现有生成组件保持 generated
现有 port --check 和 gallery:test 不回归
```

### Phase 1：完成全量 canonical contract

目标：把“扫描接口”升级为“完整契约报告”。

工作项：

- 提取全量 Props、Events、Methods。
- 扩展 Slots、Parts、Dependencies 和 DOM capability。
- 记录稳定 gap code。
- 生成 JSON、TypeScript 和 Rust 契约。
- 生成 `contract-report.json` 并支持 `--check`。
- 对无法结构化的复杂类型使用 opaque contract，不阻塞全量扫描。

验收：

```text
60 个组件都存在 canonical contract
每个组件都有 slots / dependencies / gaps 字段
契约输出可重复生成
Web、Gallery 和 Rust 读取同一版本号
```

### Phase 2：生成 native-required 骨架

目标：降低复杂组件三端实现的重复样板成本，但不假装自动完成视觉实现。

优先覆盖 P0：

```text
input
select
tabs
menu
menu-item
tooltip
dialog
```

工作项：

- 生成共享 Props / Event / State 接口。
- 生成 reducer 和 action 测试骨架。
- 生成 Slint / GPUI / wgpu adapter skeleton。
- Gallery 展示 `native skeleton` 状态。
- 每个组件输出待补能力列表。

验收：

```text
三个 kit 都能编译骨架
未实现能力返回稳定 Unsupported/gap code
不会被误标为 generated
```

### Phase 3：按组件族实现共享 reducer

当前已将 Gallery 的统一交互路径提升为 `native-ui-contract::components` reducer contract。Slint、GPUI、wgpu 通过同一份 Action/Event 语义进入现有手写视图；后续新增组件族 reducer 必须沿用该入口。

顺序建议：

1. Form：Input、Textarea、Select、Validation。
2. Popup：Tooltip、Menu、Dialog、Drawer。
3. Navigation：Tabs、CommandPalette。
4. Hierarchy：Tree、TreeNodeItem、ReorderList。
5. Platform：FileInput、FontPicker、ColorPicker。
6. Time：DatePicker、TimePicker、DateTimePicker。

每个族先完成：

```text
Props -> Action -> reducer -> Event
```

再分别接三端视图。

验收：

```text
同一组 reducer 测试在三个 kit 之前先通过
Web 事件语义与 Rust event contract 一致
焦点、关闭、禁用、取消和提交边界有测试
```

### Phase 4：逐个完成三端 native implementation

当前三个 kit 已有全量 Gallery 手写视图覆盖，并通过 `gallery:verify` 对每个 kit 执行 158 次 story loads 和 74 次事件协议检查。能力矩阵将 39 个 native-required 组件的三端 backend 标为 `ready`；这表示原生视图和协议入口可用，不表示复杂组件已经通过完整生产无障碍、IME 或平台服务验收。

每个组件必须分别满足：

```text
contract test
reducer test
Slint behavior test
GPUI behavior test
wgpu behavior test
visual regression
manual fallback test
```

不要求三个框架同时达到完成，但矩阵必须分别记录：

```json
{
  "backends": {
    "slint": "ready",
    "gpui": "skeleton",
    "wgpu": "manual-only"
  }
}
```

### Phase 5：稳定组件晋级

当前已实现 promotion gate：`gallery-only`、`native-candidate`、`production` 三种状态，以及 `native-components:promotion` 检查命令。任何组件只有在契约、reducer、所有 backend 和回退条件满足时才允许写入 `production`；当前 production 数量保持为 0，避免把 Gallery 验证误当成生产替换。

只有满足以下条件，组件才能从 Gallery 实验晋级：

- 三端契约版本一致。
- 所有声明的 P0/P1 行为测试通过。
- 视觉区域门禁通过。
- 缺口清单为空或已明确降级为产品接受项。
- 手写实现和新实现的回退策略已经定义。
- 生产页面不依赖浏览器采样或 Gallery 服务。

## 10. 测试与 CI 门禁

新增或扩展以下命令：

```text
pnpm run native-components:capabilities
pnpm run native-components:contracts
pnpm run native-components:check
pnpm run native-components:port --check
pnpm run native-components:port:test
pnpm run gallery:test
```

建议最终由一个聚合命令执行：

```text
pnpm run native-components:verify
```

门禁内容：

1. 全量组件是否都在 capability matrix。
2. canonical contract 是否可重复生成。
3. 生成器是否只处理 `constrained-generated`。
4. `native-required` 是否存在对应骨架或明确的 backlog 状态。
5. `blocked` 是否包含稳定 gap code。
6. Rust 生成物是否带生成标记并且未被手改。
7. 三个 kit 的 contract / reducer / web_port 测试是否通过。
8. Gallery 是否只能切换允许的实现模式。
9. 文档中的组件数量和实际报告是否一致。

## 11. 建议的首批状态落位

首批不应直接承诺 60 个组件全部可用，建议先这样落位：

```text
constrained-generated:
  当前 9 个已验证组件

native-required:
  input
  textarea
  select
  tabs
  menu
  menu-item
  tooltip
  dialog
  drawer
  command-palette
  tree
  tree-node-item
  reorder-list
  transfer-box
  date-picker
  time-picker
  date-time-picker
  color-picker
  file-input
  font-picker

contract-only:
  尚未进入 P0/P1 原生实现排期、但契约可以稳定提取的组件

blocked:
  依赖复杂动画、平台服务、任意运行时 SVG、跨窗口能力或尚无可靠 Rust 等价语义的组件
```

这只是首批策略草案，最终状态必须由 Phase 0 生成的报告和评审结果确认，不能把组件名称列表当成自动转换规则。

## 12. 风险和控制

### 风险一：能力矩阵变成第二套手工文档

控制：矩阵只保留策略和人工覆盖；Props、Events、Slots、依赖和 gap 由源码扫描生成。CI 检查矩阵中的组件仍存在且字段与扫描结果一致。

### 风险二：生成骨架被误认为完整实现

控制：所有骨架具有独立状态 `skeleton`，Gallery、报告和 CI 都不能把它显示为 `generated` 或 `ready`。

### 风险三：三个框架重复实现 reducer

控制：先写 `native-ui-contract` 的 reducer 和行为测试，再允许 kit 适配。禁止在 kit 中加入未经过共享 contract 的业务事件。

### 风险四：继续扩大自动转换器导致边界失控

控制：新增 `constrained-generated` 组件必须同时提供：能力证明、样本矩阵、三个 kit 输出、交互测试和视觉门禁。缺一项只能保持 `native-required` 或 `contract-only`。

### 风险五：历史数字和文档漂移

控制：报告统一输出当前数量；正式文档只描述基线和命令，不硬编码容易过期的中间样本数字；需要展示历史验证时注明轮次。

## 13. 最终验收标准

本方案完成时，项目应能够回答下面所有问题：

1. 60 个组件分别属于哪一种能力状态？
2. 某个组件为什么不能自动生成？
3. 它有哪些 Props、Events、Methods、Slots 和子组件依赖？
4. 哪些能力由共享 contract/reducer 提供？
5. Slint、GPUI、wgpu 各自完成到什么程度？
6. 哪些代码是生成的，哪些代码必须由框架原生维护？
7. 变更 Web 组件后，哪些生成物和测试会受影响？
8. 一个新组件进入自动生成需要满足哪些门槛？
9. 不支持的能力会不会被静默降级？
10. 生产运行时是否仍然完全不依赖 WebView、JavaScript 和浏览器采样？

达到这些标准后，才能认为“统一转换边界”已经完整实现。否则只能说完成了当前 9 个组件的自动转换验证。
