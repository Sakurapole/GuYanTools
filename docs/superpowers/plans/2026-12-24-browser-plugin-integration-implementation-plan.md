# GuYanTools 插件系统浏览器集成实施计划

日期为 2026-12-24。对应[浏览器集成规格](../specs/2026-12-24-browser-plugin-integration-design.md)。执行状态表记录当前已完成的本地切片，以及仍待完成的系统集成和浏览器验收。

## 工作分解与交付顺序

| 阶段 | 交付物                                       | 依赖                                 | 对应验收            |
| ---- | -------------------------------------------- | ------------------------------------ | ------------------- |
| 0    | 当前分支基线、Chrome 和 Edge 原型与风险记录  | 当前仓库和两款浏览器的独立测试配置   | AC-01、AC-05、AC-06 |
| 1    | 共享浏览器契约、命令来源、插件入口目录与授权 | 阶段 0 的接口结论                    | AC-02、AC-04、AC-08 |
| 2    | 主应用 loopback 服务、身份配对、会话与授权   | 阶段 1 的共享协议                    | AC-01、AC-08        |
| 3    | 官方扩展、动态目录、点击投递、选区和链接样例 | 阶段 1、2                            | AC-02、AC-03        |
| 4    | 受限订阅、独占交接与页面分享反向请求         | 阶段 3 的端到端链路                  | AC-04、AC-06、AC-07 |
| 5    | 并发下载器接入、浏览器接管和任务恢复         | 阶段 0 的下载原型、阶段 4 的交接流程 | AC-05、AC-06        |
| 6    | 两款浏览器发布验收、开发者文档和发布配置     | 阶段 1 至 5 的验证记录               | AC-01 至 AC-08      |

每一阶段记录代码实现、自动化验证和实际浏览器验收的状态。阶段 3 结束时先证明通用通道和动态发现，再在同一条通道上加下载接管。发布验收包括自动接管路径与可恢复状态。

## 阶段 0 · 基线与原型

### 实施

- [ ] 从仓库根目录检查 `git status --short`、`packageManager`、相关 `package.json` 和目录内约定。基线只读检查使用现有工作树，分支上的既有修改保留。
- [ ] 确认当前的 manifest 验证、命令注册、浏览器集成拟接入的权限管理、贡献变更和单实例唤起路径。记录与规格涉及的现有组件的差异。
- [ ] 使用独立测试配置，在 Chrome 和 Edge 实测 MV3 扩展通过 `127.0.0.1:32145` 建立会话，读取右键选区，在弹窗取得活动页面 URL 与标题。记录浏览器版本及测试扩展 ID。
- [ ] 用受控文件端点记录下载事件、最终 URL、文件名、方法观察、暂停、恢复、取消结果和安全状态的时序。分别覆盖普通 GET、重定向、同时请求相同 URL、POST、Blob、快速完成和阻止执行的下载场景。
- [ ] 验证在已授权站点上，`webRequest` 的被动观察可以为哪些实际下载提供可靠的 GET 证据。记录无法关联的情形及浏览器回退。按实测确定生效范围，再调整候选规则和测试矩阵。
- [ ] 测量已有实例、托盘、应用关闭与工作区未就绪时的连接时间，为连接、用户确认和交接设置有限的期限。

### 完成条件

两款浏览器均有可重现的本地消息与选区事件记录，以及至少一个受控站点的正常 GET 下载轨迹。原型记录应明确可接管样例、浏览器继续处理的样例，以及哪些观察需要在阶段 5 进一步验证。记录基线已有的测试异常和影响范围。

## 阶段 1 · 浏览器贡献与授权目录

### 实施

- [ ] 在 `packages/plugin-sdk` 新增共享浏览器契约，定义能力、字段、触发器、模式、命令来源、消息类型、失败状态和版本协商。通过适合浏览器打包的导出共享类型与校验规则。
- [ ] 扩展 `packages/plugin-sdk/src/commands.ts` 和 `contributions.ts`。令 `visibility: "browser"` 只接受宿主的浏览器调用来源。验证命令同属该插件，权限与字段相符，入口 ID 唯一，自动或接管只用于对应浏览器能力。
- [ ] 对齐 `packages/plugin-vite` 的生产清单校验、`packages/plugin-cli` 的验证/schema 命令和桌面安装期解析。新增带浏览器贡献的正例，补未声明权限、跨插件命令、错误的 `visibility`、过期宿主版本及未知字段的反例。
- [ ] 更新 `desktop/src/contracts/plugin_host.ts`、插件宿主的 `manifest_resolver.ts`、`permission_matrix.ts` 与 `contribution_assembler.ts`。浏览器读取和浏览器接管分别授权，自动模式默认关闭。安装时验证声明，执行时验证当前授权。
- [ ] 新建主进程浏览器集成模块承接会话、配对授权、目录与派发。用现有贡献变更监听生成 `actions.changed`，输出最小条目和版本，目录按配对工作区隔离。保持菜单显示与调用时的鉴权相互独立。
- [ ] 以当前应用配置和受保护存储保存配对、入口授权与默认处理规则。按已认证的会话解析目标身份。桌面端复用插件启停、更新、撤权和工作区切换的生命周期清理入口及待执行操作。
- [ ] 增加浏览器命令调用入口，使用现有 `PluginCommandRouter` 与运行时激活路径。检查来源、上下文、字段和权限，返回结构化状态。保留原有 `public`、`tray`、`event` 等来源的判断语义。

### 完成条件

在主进程测试中安装模拟插件并授予浏览器权限后，目录只出现有效贡献。撤权、停用和 workspace 切换立刻改变可用集合，过期或篡改的入口无法执行。已有的命令、托盘和快捷入口用例通过对应回归。

## 阶段 2 · 主应用 loopback 服务与配对

### 实施

- [ ] 在 `desktop/src/main/browser-integration/loopback_server.ts` 提供只绑定 `127.0.0.1` 的 HTTP 服务。实现有限请求体、CORS、协议版本、hello/session、目录、动作、poll/result 和 handoff.status。
- [ ] 复用主应用的 `BrowserIntegrationService` 和 `BrowserIntegrationStore`，在插件宿主初始化后启动服务，在 `will-quit` 路径关闭服务。主应用始终在线，不启动独立桥接进程，不使用命名管道和浏览器注册表。
- [ ] 对 origin、session、配对、workspace、binding、grant、字段白名单、重复请求、会话过期、撤权和断线建立测试。下载接管动作必须在 `browser.action` 成功创建任务后绑定 handoff requestId 与 taskId。
- [ ] 目录首次读取时为已启用且已批准浏览器权限的 action 创建初始 pairing grant。已有禁用 grant 不自动恢复。设置页补齐后由用户设置覆盖初始 grant。
- [ ] 在桌面设置增加配对确认、工作区选择、断开和解除配对。将有界管理能力通过主进程 IPC、共享 contract 和 preload 暴露给桌面 UI。认证凭据由宿主和已配对的扩展保存。
- [ ] 在扩展弹窗增加 pending pairing 状态和用户确认按钮。用户确认后通过 loopback 绑定当前 workspace，刷新 session 和动态目录。桌面设置继续提供撤销和高级授权管理。
- [ ] 从 `desktop/electron-builder.config.cjs`、NSIS include 和构建脚本移除 Native Messaging 制品、注册表和独立 bridge 任务。安装包只携带主应用，扩展固定访问 loopback endpoint。

### 完成条件

两个浏览器配置可以分别连接同一桌面实例，配对与工作区保持隔离。测试覆盖主应用不可达、拒绝未知扩展来源、无效配对、超限请求、重复连接、会话过期、撤权、更新与卸载。阶段 2 使用开发扩展 ID，阶段 6 用正式发布的 ID 复验。

## 阶段 3 · 官方扩展、动态目录和点击发送

### 实施

- [ ] 在 `packages/browser-extension/` 建立一套 MV3 扩展源码和 Chrome、Edge 发布构建。使用共享浏览器契约完成服务 Worker、loopback `fetch`、顶层事件监听、session 刷新、断线重连与错误显示。
- [ ] 扩展弹窗打开时拉取当前目录。按插件名称分组和按内容类型筛选，支持用键盘选中操作。确保弹窗状态覆盖连接中、空目录、待授权、可发送和操作结果。
- [ ] 根据目录生成 GuYanTools 的页面、链接或选区右键操作。菜单 ID 关联当前 `bindingId`，连接、权限或目录变化时更新。浏览器扩展可缓存入口元数据。点击时使用当下站点、插件和授权进行重新确认。
- [ ] 实现 `action.page`、`contextMenu.link`、`contextMenu.selection`。只在选择目标操作后组装允许字段。对标签页切换、授权缺失、输入超限、访问受保护页面及插件启停竞态显示可验证结果。
- [ ] 桌面权限界面展示待浏览器授权的插件与所需字段。扩展在用户点击时发起权限请求，权限拒绝、撤销和恢复通过消息刷新状态。
- [ ] 新增 `examples/browser-notes/` 小型示例，用 `storage.self` 保存选区。新增链接接收测试 fixture，通过相同的扩展分发入口，验证平台独立于具体插件。一份扩展测试包覆盖新增、停用、恢复权限及第 3 个插件安装后立即可见。

### 完成条件

使用 Chrome 和 Edge，在主应用在线时分别执行右键发送。再安装链接示例或 fixture，扩展可动态发现。弹窗发送和右键发送均投递给用户选择的命令，回执可观察，页面内容只按入口字段移交。

## 阶段 4 · 事件订阅、独占交接与反向请求

### 实施

- [ ] 接入 `events.publish` 的观察型订阅，先按配对、工作区、事件类别、授权站点和字段筛选。每个观察者使用独立的接收上下文。处理过载和撤销。
- [ ] 建立通用的独占交接状态机。用户可设置站点处理者及浏览器配置默认处理者。使用带期限和版本的交接 ID，绑定操作资源与授权。插件拒绝或失效时释放浏览器操作。
- [ ] 实现 `prepared`、已核实结果、待核对和恢复查询。对请求重放、乱序、浏览器进程或插件 Worker 重启、跨工作区、撤权竞态和过期回执增加故障注入测试。
- [ ] 在 SDK 提供报告已备妥、放弃与查询交接状态所需的类型化调用。插件可返回待用户确认状态，持久任务与超时清理由相应能力和插件的生命周期承担。
- [ ] 实现 SDK 的 `api.browser.requestShare` 和协议的 `page.requestShare`。宿主通过已授权会话投递到指定浏览器配置，扩展显示待处理请求，用户在浏览器确认后返回受限字段。验证连续请求、配置断线、工作区切换与拒绝路径。

### 完成条件

两个观察插件和两个接管候选通过同一套测试。观察者收到自己的字段，用户配置的接管者唯一。模拟浏览器适配器验证服务端对账，不依赖下载器实现。页面分享在 Chrome 和 Edge 的真实弹窗中完成，授权变更和失败结果可见。

## 阶段 5 · 并发下载器接入

### 实施

- [ ] 在 `examples/download-manager/guyantools.plugin.json` 声明链接发送与自动接管入口，在 Worker 中注册浏览器命令。页面复用现有添加任务窗口，使用插件管理的短期导入记录传入表单值，支持开始、稍后和浏览器继续下载。
- [ ] 用原生核心的现有目录授权、队列和持久化流程实现暂存与提交。以交接 ID 找到同一条任务，返回实际任务 ID。升级前的队列记录保持可读取。覆盖已有 URL、同名文件、队列满、缺少目录授权和保存失败。
- [ ] 为浏览器来源任务使用独立的公网网络约束，校验初始链接与重定向。由插件判断资源可重试性，识别身份依赖和一次性链接。下载成品发布处理 Windows 附件来源与系统校验的结果。
- [ ] 在官方扩展实现 `downloads.created` 适配器。按下载项状态、URL、危险标记、扩展来源、隐身状态和公网地址筛选候选。不要依赖 `DownloadItem.method`，因为普通 Chrome/Edge 扩展下载项不保证提供该字段。使用幂等 requestId 创建暂停桌面任务，取消并核实浏览器原下载，尝试清理浏览器历史项，再提交 handoff confirmed。
- [ ] 扩展持久化浏览器侧用于对账的最小记录，覆盖副作用前后断线和扩展重载。在取消后结果丢失时，从浏览器重新查询任务状态并与宿主及插件核对。两边归属无法确认时保持桌面任务暂停并展示恢复状态，避免浏览器和桌面同时运行。
- [ ] 完成 Chrome 与 Edge 的正常、服务重启和失败路径验证。复现大文件与短小文件、支持/不支持 Range 的稳定资源、重定向、HTML 登录响应、POST、Blob、危险状态变化、正在扫描、重复接管、两个处理器和多配置。测试站点及输入使用受控数据。

### 完成条件

两款浏览器各至少有一个稳定公网 GET 的自动接管成功样例。用户确认后只产生对应的桌面任务。浏览器已经完成、权限撤销、插件拒绝和明确的失败路径可以安全回退。取消后结果待核对的任务可被找回。观察插件、选区插件和链接手动发送在下载器停用时可独立验收。

## 阶段 6 · 发布与文档

### 实施

- [ ] 更新插件系统面向开发者的正式文档，补充浏览器贡献清单、能力与权限、开发调试、错误状态和接入样例。更新两个示例的 README，说明浏览器入口的启用与验证方式。浏览器与下载细节分别落到已有主题文档。
- [ ] 运行扩展生产构建，核对清单、可选权限、构建包使用的能力与正式扩展 ID。按 Chrome Web Store 与 Edge Add-ons 流程准备发布配置，实际商店审核与开发包验收分别记录。
- [ ] 在干净 Windows 用户配置中验证正式安装、升级和卸载。检查 loopback endpoint 可达性、权限提示、配对存储、工作区切换和向前兼容。卸载后扩展显示连接不可用，普通浏览器操作继续工作。
- [ ] 验证关闭自动接管和关闭整个浏览器集成的回退路径。关闭时停止接收相应的新请求，已开始的交接按浏览器结果释放或保留待核对记录。扩展和桌面端版本不同步时，用协商结果限制到可用能力。
- [ ] 执行规格的验收矩阵，逐项提供版本、命令或复现步骤与实际结果。保留未通过、未执行以及环境阻断的准确记录。

### 完成条件

Chrome 和 Edge 的正式连接、动态插件发现、定向点击发送、安全回退和浏览器下载接管按规格验收。新插件接入验证仅涉及该插件自身的声明与实现。应用侧和浏览器侧的发布制品版本、配对状态及撤权效果都可追溯。

## 文件落点

| 范围                 | 现有或计划位置                                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 契约与验证           | `packages/plugin-sdk/src/`、`packages/plugin-vite/src/`、`packages/plugin-cli/src/commands/`、`desktop/src/contracts/plugin_host.ts` |
| 宿主服务             | `desktop/src/main/browser-integration/`、`desktop/src/main/plugin-host/`、`desktop/src/main/index.ts`                                |
| 管理界面             | 桌面主窗口设置、插件权限界面、`desktop/src/preload.ts` 和对应共享 contract                                                           |
| 官方扩展和主应用通道 | `packages/browser-extension/`、`desktop/src/main/browser-integration/loopback_server.ts`、`desktop/electron-builder.config.cjs`      |
| 插件示例             | `examples/browser-notes/`、`examples/download-manager/`                                                                              |
| 正式文档             | `docs/desktop/PLUGIN_SYSTEM_CAPABILITIES.md`、两个插件的 README、浏览器集成验证记录                                                  |

生成的插件清单、原生制品、扩展发布包和安装包均通过对应构建流程产生。现有开发插件包或用户浏览器资料只用作基线检查。测试配置、打包制品和临时记录放入测试目录。

## 验证命令与实测矩阵

命令由对应阶段执行。当前文档交付仅检查规格与计划的可读性、引用和覆盖关系。运行前在仓库根确认脚本、工具版本和工作树状态。根目录当前指定 `pnpm@10.33.0`。

```sh
pnpm --dir packages/plugin-sdk run test
pnpm --dir packages/plugin-vite run test
pnpm --dir packages/plugin-cli run test
pnpm run typecheck
pnpm run verify:plugin-platform
pnpm --dir examples/download-manager run test
pnpm --dir examples/download-manager run validate
```

新增包之后，在阶段 2、3 和 5 分别补足以下验证。浏览器扩展构建脚本采用与现有 workspace 一致的 `build` 和 `test` 入口。

```sh
pnpm --dir packages/browser-extension run test
pnpm --dir packages/browser-extension run build
cargo test --manifest-path examples/download-manager/native/Cargo.toml
```

平台验证包含主进程、SDK、CLI 和生产包校验。真实配对、MV3 可选权限请求、操作系统启动、下载时间窗口及商店包 ID 以 Chrome、Edge 真机和安装包记录为准。相关工作完成后再运行桌面打包，使用隔离的测试安装和浏览器配置。

| 组别       | Chrome | Edge   | 验证要点                                                               |
| ---------- | ------ | ------ | ---------------------------------------------------------------------- |
| 安装与配对 | 待执行 | 待执行 | 安装、升级、卸载、版本回退、配置隔离、关闭应用后唤起                   |
| 动态目录   | 待执行 | 待执行 | 安装新插件、覆盖同名动作、权限撤销、切工作区、扩展重启、旧菜单点击     |
| 用户发送   | 待执行 | 待执行 | 活动页面到选中插件、右键选区与链接，空状态和超限，两个插件之间定向发送 |
| 反向请求   | 待执行 | 待执行 | 桌面发起、浏览器真实操作确认、标签页变化、撤权和超时                   |
| 下载接管   | 待执行 | 待执行 | 普通公开 GET，安全判定、重复触发、快下载、超时与独占默认选择           |
| 下载恢复   | 待执行 | 待执行 | 暂存失败、取消前后掉线、扩展和应用重启、已完成与待核对结果             |

每项记录浏览器与应用版本、用例编号和实际状态。验证记录使用测试数据，网页正文、配对凭据和带敏感参数的 URL 留在受控测试环境。

## 执行状态

| 阶段                | 代码实现                                                                                                                                                                 | 自动化验证                                                                                                                                                                                  | 真机或安装包验收                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 0 · 基线与原型      | 待执行                                                                                                                                                                   | 待执行                                                                                                                                                                                      | 待执行                                                           |
| 1 · 契约与目录      | 已实现本地垂直切片                                                                                                                                                       | `pnpm --dir packages/plugin-sdk run test`, `pnpm --dir packages/plugin-vite run test`, desktop focused Vitest                                                                               | 真机配对与完整授权 UI 待执行                                     |
| 2 · loopback 与配对 | 已实现主应用 loopback HTTP、hello/session、持久化配对、授权 IPC、origin 校验、目录/动作/poll/result/handoff 路由，并移除独立 bridge、注册表和 NSIS Native Messaging 路径 | `pnpm --dir desktop exec vitest run --config vite.main.config.mts src/main/browser-integration --reporter=dot`、`pnpm --dir desktop run typecheck`（已知 `runtime_log_archive.ts:41` 错误） | Chrome/Edge loopback 真实发送与正式安装包 smoke 待执行           |
| 3 · 扩展与发送      | 已实现 MV3 loopback `fetch`、动态目录、session 刷新、选区入口与下载接管适配器                                                                                            | `pnpm --dir packages/browser-extension run test`, `pnpm --dir packages/browser-extension run build`, `pnpm --dir examples/browser-notes run test`                                           | Chrome/Edge 真实发送待执行                                       |
| 4 · 订阅与交接      | 已实现类型化 handoff 持久化、requestShare poll/result、扩展确认 UI、SDK browser API 和恢复边界                                                                           | desktop browser/service/handoff Vitest passed, browser extension 7 tests passed                                                                                                             | 真实 Chrome/Edge 页面确认和跨进程 runtime smoke 仍待执行         |
| 5 · 下载器接入      | 已实现 Worker browser command、暂停任务 payload、handoff 状态通知、浏览器下载项候选筛选、任务创建后取消原下载、历史项清理尝试和失败回退                                  | `pnpm --dir examples/download-manager run validate` passed, browser-extension tests/build passed                                                                                            | Chrome/Edge 真实下载轨迹、快速完成、取消失败和历史项清理仍待执行 |
| 6 · 发布与文档      | 待执行                                                                                                                                                                   | 待执行                                                                                                                                                                                      | 待执行                                                           |
