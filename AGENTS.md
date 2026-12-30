# GuYanTools 仓库协作规则

本文件适用于仓库内全部工作。执行任务时按以下规则处理，不自行扩大范围或假设未写明的产品行为。

## 1. 工作流程

1. 开始前运行 `git status --short`，确认已有改动。不得覆盖、重置或清理用户已有改动。
2. 先检查目标目录、直接相关实现、调用方、测试和脚本，再修改。修改范围限定在完成请求所需的文件。
3. 先复用现有模块、依赖、类型、组件和约定。新增依赖、公共抽象、IPC 通道、数据库结构或跨端接口，必须确有需求，并同步所有受影响层。
4. 代码完成后运行与改动直接相关的最小验证集合。验证失败时先判断是否由本次修改引起，能修复则修复并重跑。
5. 最终答复说明改动、实际执行的验证及未验证部分。不得把未执行的检查写成已通过。
6. 未收到明确提交或推送要求时，不创建提交、不推送。

## 2. 工具与命令

- Windows 仓库操作优先使用 `fastsh` MCP 执行搜索、文件检查、Git、构建和测试。独立检查合并到一次 `run_batch`，设置仓库 `cwd`。
- `fastsh` 明确报告解析错误或不支持的参数时，立即改用原生 shell 或其他可用工具，不重复尝试同一失败形式。
- 包管理器固定使用根目录 `packageManager` 指定的 pnpm 版本。运行 pnpm 命令前确认位于仓库根目录，或使用 `pnpm --dir <目录>`。
- 不运行会写入全仓库的大范围格式化命令，除非任务明确要求格式化全仓库。只格式化本次改动文件。
- 不在验证中删除、覆盖或重建用户数据、未跟踪文件或既有构建状态。

## 3. 仓库边界

- `desktop/` 是 Electron 主进程、preload、renderer 和各窗口实现。
- `packages/` 包含插件工具链及共享 UI 包。每个包的 `package.json`、README 和测试定义该包的命令及边界。
- `multi_platform_core/` 是 Rust 核心及 N-API 绑定。
- `native_apps/` 是独立原生应用和运行时。
- `mobile/` 是 Flutter 客户端，不属于 pnpm workspace 包。
- `examples/` 是插件和集成示例。只在任务涉及示例时修改。
- `docs/` 是正式文档。行为、接口或验证流程变化影响现有文档时同步更新对应文档。
- `multi_platform_core/vendor/` 是第三方 vendored 源码。仅当任务明确要求修改该依赖时可改动。

以当前文件和配置为准。目录说明与实际代码不一致时，不按过期说明推断实现。

## 4. TypeScript、Electron 与 Vue

- 遵循目标包的 TypeScript、ESLint/Oxlint、Vue 和 Prettier 配置。新增代码提供明确类型，只有边界类型无法表达时才使用 `any`。
- renderer 不直接访问 Node.js、Electron 主进程能力或数据库。调用主进程功能必须经过 preload 白名单 API。
- 新增或修改跨进程能力时，保持契约、preload 暴露、主进程 handler、renderer 调用和测试一致。通道按现有 `domain:action` 命名。
- IPC payload 在共享 contract 中定义。不得由 renderer 猜测或重复声明主进程数据形状。
- Vue 组件沿用项目 Composition API、`<script lang="ts" setup>`、既有状态管理和 scoped SCSS 习惯。优先使用现有 UI 组件和主题变量。
- 浮层菜单、选择器和日期/时间面板使用项目现有浮层方案。没有既有方案时，采用 body Teleport、fixed 定位、触发器矩形定位、边缘翻转、滚动和尺寸变化重算、点击外部关闭及明确层级。
- Shadow DOM 样式只通过组件公开的 `::part(...)` 或公开属性调整。插槽按组件定义的语义使用，不依赖内部 DOM。
- Remote UI 的 `gt-dialog` 会把插槽移入独立浮层，标题、正文和底栏应各自使用带内边距的插槽容器，尺寸通过组件公开变量配置，并在实际宿主中验证弹出后的主题、滚动和交互。
- 窗口专属代码保持在对应窗口入口和目录。不得让主窗口 store 或 composable 被其他窗口隐式依赖。
- 终端、SSH、FTP、插件运行时等长生命周期功能必须处理取消、订阅释放和窗口关闭路径。

## 5. Rust 与数据库

- 遵循 Rust 2021、仓库现有错误类型和模块结构。数据库/业务服务沿用项目 `DbResult<T>` 等既有返回约定。
- SQL 使用参数绑定，不拼接用户输入。多步写入需要原子性时使用事务。
- 数据库结构变更必须同时提供连续编号 migration，并同步受影响的 Rust model、service、N-API/Flutter binding、TypeScript declaration 和测试。
- 不把 N-API 专属逻辑放入 Flutter binding，或把平台绑定细节泄漏到核心业务层。
- 为新增核心业务规则添加 Rust 单元测试。沿用所在模块既有测试位置和数据库测试设施。

## 6. Flutter

- 遵循 `mobile/analysis_options.yaml` 和 Flutter 项目现有 Provider、Material、状态及主题约定。
- 状态放在现有 state 层，公共模型和主题放在现有 core 层。一次性布局不抽成全局组件。
- 只在修改 Flutter 代码时运行 Flutter 验证，不把 `mobile/` 当成 pnpm workspace 包。

## 7. 文档、资源与生成文件

- 正式长期文档放入 `docs/` 对应主题目录。临时说明不散落在仓库根目录。
- 修改 API、架构或用户可见行为时，搜索并更新描述该行为的正式文档和示例。
- 遵守目录内 README、生成器和资源清单的约定。生成文件应通过仓库生成脚本更新，不手工编辑生成结果，除非该文件明确要求手工维护。
- 不提交 `node_modules/`、Rust `target/`、构建输出、临时日志、密钥或本机配置。不得删除这些内容来“清理”工作区。

## 8. 验证命令

根据改动选择以下命令，不要求每次运行全部检查：

- 桌面端 lint：`pnpm --dir desktop run lint`
- 桌面端构建：`pnpm --dir desktop run build:app`
- 根目录快速 lint：`pnpm run lint:fast`
- 根目录 TypeScript 检查：`pnpm run typecheck`
- 插件和 UI 包测试：`pnpm run test:packages`
- Node 单元测试：`pnpm run test:node:unit`
- Rust 测试：`cargo test --manifest-path multi_platform_core/Cargo.toml`
- Flutter 静态分析：在 `mobile/` 执行 `flutter analyze`
- Flutter 测试：在 `mobile/` 执行 `flutter test`
- 提交消息检查：`pnpm run commitlint -- --from HEAD~1 --to HEAD`，或使用项目 commitlint 配置检查具体消息

运行某命令前检查其脚本定义和工作目录。若脚本不存在、依赖缺失或环境阻断，记录准确原因并执行仍可完成的其他相关验证。

## 9. Git 与变更安全

- 修改前后检查 `git status --short`，并审阅本次 diff。只包含任务相关改动。
- 不执行 `git reset --hard`、`git clean`、强制 checkout、强制覆盖或其他会丢弃工作区内容的操作。
- 不回滚用户改动。若必须在已有改动的文件中工作，先读 diff，再基于当前内容做最小修改。
- 只有用户明确要求提交时才提交。提交格式遵循 `commitlint.config.js`，优先使用 `pnpm run commit`。
