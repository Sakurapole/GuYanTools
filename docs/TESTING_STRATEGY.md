# GuYanTools 测试策略与执行分层

> 基线日期：2026-12-19。本文按当前工作区源码、各 runner 的实际输出和现有脚本整理；测试数量会随参数化用例、平台和 Cargo feature 变化。

## 1. 结论

1. **不是每次开发都需要执行全部测试**。全部测试都应保留在回归资产中，但应按改动风险分层执行，而不是把所有测试都塞进一次开发反馈循环。
2. 当前仓库约有 **359 个项目维护的测试文件、约 2,088 个测试用例/测试目标**。这个数字包含未被同一个聚合命令覆盖的 standalone Cargo 工程，也包含需要先构建插件产物才能运行的 Node 合约测试。
3. 当前 CI 现在增加了 portable unit tier；但仍**没有执行 renderer 全量 Vitest、Flutter 测试、CMake UHID 测试和 standalone native app/kit 测试**。
4. 本轮先做低风险的流程修复：收窄 Vitest 发现范围、修复 Android 工具测试的 Vite 配置、补齐缺失的 package test script，并提供 portable test 聚合命令。Renderer 全量测试仍有既有失败，暂不把它伪装成绿色 CI。

## 2. 当前测试库存

### 2.1 统计口径

- 原始 tracked test-like 文件：365 个。
- 排除 plugin.test.mjs.tpl 测试模板、worker-environment.ts 和三个 remote.mjs helper、以及 vendored russh 测试后：**359 个项目测试文件**。
- Vitest 数量取各 suite 的实际 vitest run 汇总；Node/Rust/Dart/C++ 同时保留 runner 能直接枚举的数量和平台说明。
- 参数化测试（it.each / test.each）按 runner 展开后的用例计算；Rust/C++ 的数量受 feature、平台和独立 Cargo manifest 影响。

### 2.2 基线数量

| 区域 / runner             |     当前数量 | 说明                                                                                                       |
| ------------------------- | -----------: | ---------------------------------------------------------------------------------------------------------- |
| Desktop Vitest            |        1,241 | main/contracts 812（含 3 skipped）+ renderer/config 429                                                    |
| Packages Vitest           |          467 | plugin-sdk 243、plugin-ui 10、plugin-cli 30、plugin-vite 8、ui-core 148、ui-vue 28                         |
| Example TypeScript Vitest |            7 | knowledge 三个 format suite 7                                                                             |
| Node test() 声明          |           69 | 17 个 .test.cjs/.test.mjs 文件；其中一部分依赖先构建插件或运行时产物                                       |
| multi_platform_core Cargo |           82 | cargo test --features desktop-native -- --list：lib 77 + broker 2 + doctest 3                              |
| native Cargo 工程         |          200 | 当前 workspace 命令只能看到 25；其余来自 4 个 standalone app、3 个 UI kit 和 standalone contract/sdk crate |
| Flutter tests             |           11 | mobile/test，当前 CI 未执行                                                                                |
| Android UHID CMake target |            1 | 一个 protocol_tests executable，内部有多条 assert                                                          |
| **合计**                  | **约 2,088** | 按当前 feature/platform 组合的基线，不应理解为单次命令一定会跑完的数量                                     |

### 2.3 目前已经验证的局部结果

- Desktop main：114 passed + 1 skipped 文件，809 passed + 3 skipped 用例。
- Packages 聚合：plugin-sdk 243、plugin-cli 30、plugin-vite 8、ui-core 148、plugin-ui 10、ui-vue 28，均通过。
- Example TypeScript：17 个用例通过。
- Portable Node suite：纯 Node 合约 18 个用例通过；native-port 测试单独作为 T2 领域回归，并会调用三个 kit 的 Rust web_port 测试。
- Desktop renderer：427 通过、2 失败。失败集中在 desktop/src/windows/main/pages/UiMigrationComparison.test.ts，不是本轮测试脚本改动引入的；在修复前不应把 renderer 全量 suite 加成强制绿色门禁。

## 3. 每个测试是否都需要执行

**需要保留，但不需要每次都执行。** 建议按下面的四层执行：

| 层级           | 触发时机                      | 执行内容                                                                           | 目标                                                                 |
| -------------- | ----------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| T0 定向反馈    | 每次改代码后                  | 受影响文件/模块的单测，例如 vitest ... src/main/plugin-host                        | 秒级反馈，尽快发现回归                                               |
| T1 Portable PR | 提交或 PR                     | pnpm run test:portable                                                             | 覆盖 desktop main、核心 packages、example format、portable Node 合约 |
| T2 领域回归    | 领域改动或合并前              | renderer、plugin runtime、Android、knowledge、sync、UI native kit 对应 suite       | 验证跨模块契约                                                       |
| T3 发布/夜间   | release、nightly、平台 runner | 全量 renderer、所有 standalone Cargo app/kit、Flutter、CMake、打包后 runtime/smoke | 平台和产物级风险                                                     |

按改动范围选择：

- 改 plugin SDK / runtime：先跑 plugin-sdk、plugin-cli、plugin-vite，再跑 desktop plugin-host；不需要先跑 Flutter、CMake 或全部 native UI gallery。
- 改 desktop main / IPC / service：跑 pnpm run test:desktop:main，必要时加对应领域脚本；不必先跑 renderer 全量。
- 改 Vue/Stencil/UI：先跑 ui-core，再跑 plugin-ui、ui-vue 和受影响 renderer tests；ui-vue 依赖 ui-core 的构建产物，聚合脚本已显式保留这个边界。
- 改 Rust 数据库/服务：跑带正确 feature 的 cargo test 和受影响的 desktop main tests；不要用只跑默认 feature 的命令代替。
- 改 native app/kit：跑对应 standalone manifest；不要认为 cargo test --manifest-path native_apps/Cargo.toml --workspace 已覆盖全部 native tests。

## 4. 本轮已经做的流程优化

### 4.1 收窄测试发现范围

- desktop/vite.main.config.mts 现在只发现 src/main/**/\*.test.ts 和 src/contracts/**/*.test.ts。
- desktop/vite.renderer.config.mts 现在只发现 src/windows/**/*.test.ts 和 vite.renderer.config.test.ts。
- 这样不会在 renderer suite 中误收集 desktop/resources 下的 Node runtime test，也不会因为 jsdom 加载 xterm 而产生无关的 Canvas 错误。

### 4.2 修复并统一 Desktop test entrypoint

新增：

- pnpm --dir desktop run test:main
- pnpm --dir desktop run test:renderer
- pnpm --dir desktop run test:unit

同时给 test:android-tools 补上 --config vite.main.config.mts。此前该脚本会因缺少 @/contracts alias 而出现 Cannot find package '@/contracts/app_config'，现在 13 个文件、64 个用例通过。

### 4.3 补齐 package 和 root 聚合脚本

- packages/plugin-vite 补上 test script；此前存在 3 个测试文件但没有标准 package 入口。
- packages/ui-core 增加 test:unit，把 Stencil 单测与需要生成 dist 的完整 test/build 流程区分开。
- 根目录增加：
  - test:desktop:main
  - test:desktop:renderer
  - test:desktop
  - test:packages
  - test:examples:unit
  - test:node:unit
  - test:portable

test:portable 已在本机通过（约 27 秒）；它不包含已知失败的 renderer 全量 suite、native-port 领域回归，也不包含需要真实构建/打包产物的插件 runtime smoke。native-port 仍可通过现有的 native-components:port:test 单独执行。

## 5. 开发过程中编写测试脚本的标准流程

1. **先写行为契约**：明确输入、状态变化、输出和错误码；不要先从实现细节出发。
2. **选择最小 runner**：纯函数用 Vitest/Node 单测；跨进程或真实产物才用 integration/smoke；不要把所有问题写成 E2E。
3. **测试文件放在可发现的位置**：与源文件邻近，并使用 .test.ts/.test.mjs；不要创建没有 package script 或 CI 入口的孤儿测试。
4. **先让测试可定向执行**：新增测试后必须给出一条最小命令，例如 vitest run path/to/file.test.ts，并确认不会误加载其他环境。
5. **控制异步和资源**：优先 fake clock、可等待的事件和明确 teardown；避免固定长 sleep、全局单例和未关闭的 watcher/server/temp directory。
6. **补充 package script 或根聚合入口**：如果测试属于 package，package 必须有 test/test:unit；如果跨 package，根脚本必须显式列出依赖顺序。
7. **把测试分层**：标明它属于 T0/T1/T2/T3，提交时只运行对应层，不把发布级 smoke 塞进每次保存。
8. **验证并记录**：至少执行定向测试、相关 lint/typecheck；PR 说明写清实际执行的命令、通过/失败/未执行范围。

## 6. 下一步建议

1. 先修复 UiMigrationComparison.test.ts 的 2 个 renderer 失败，再把 pnpm run test:desktop:renderer 接入 PR 门禁；当前 CI 只接入 portable tier。
2. 新增 Windows CI job：执行 renderer、Android UHID、standalone native app/kit 和 Flutter；Ubuntu job 不应冒充覆盖 Windows-only 行为。
3. 增加 test:native:all 聚合脚本，显式列出 4 个 app 和 3 个 UI kit manifest，消除“workspace test 已覆盖全部 native”这一误判。
4. 后续再做 changed-file test selection；在此之前，宁可保持上述稳定的领域入口，也不要用脆弱的路径正则悄悄漏测。
