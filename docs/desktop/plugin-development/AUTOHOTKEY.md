# Windows 插件中的 AutoHotkey v2

已有的 pooled Worker 可以通过 `api.autoHotkey` 按 ID 启停随插件发布的脚本。脚本逻辑归插件所有，解释器由用户在 Windows 上安装或选择。安装插件、打开示例页和查询状态都不会运行脚本。

## 集成边界与验收

1. SDK、Vite、CLI 和桌面端共用清单校验。脚本声明与 `autohotkey.execute` 配对，打包时只复制已声明的脚本，安装和启动都要校验摘要。
2. 主进程负责查找解释器和管理子进程。插件只能传脚本 ID 和字符串参数。权限默认关闭，受限 Worker 无法使用，选择解释器还要有 `system.dialog`。
3. 脚本归启动它的 Worker 所有。重复启动、越权停止、启动中取消、权限撤回、工作区切换、Worker 被回收和宿主退出均要验证。持续运行沿用平台的常驻策略。
4. 示例插件应能手动启动和停止一个无破坏性的热键。验收覆盖打包产物、权限提示、真实解释器和进程退出。

> AutoHotkey 在 JavaScript 沙箱外以当前 Windows 用户的权限运行，可以操作键鼠、访问文件和网络、调用其他程序。摘要用于核对入口脚本内容，无法限制脚本行为。只给可信插件授权。

## 插件接入

从 [热键时钟示例](../../../examples/autohotkey/README.md) 和 [API 参考](API_REFERENCE.md) 开始。现有插件使用 `runtime: "worker"`、`workerRuntime: "pooled"` 和 `executionApiVersion: 1`。保留 `entry.worker`，在清单顶层增加 `autoHotkey.scripts` 并声明 `autohotkey.execute`。无需申请通用进程、文件读写或常驻权限即可在打开的插件页面中运行脚本。

- 每个插件最多声明 8 个脚本。ID 由小写英文字母、数字、点和短横线组成，首字符为字母或数字，最长 64 个字符。
- 路径从 `scripts/` 开始，用正斜线分隔，最长 200 个字符。入口是非空 UTF-8 文本，最多 1 MiB，使用小写 `.ahk` 后缀。禁止路径穿越、符号链接、Windows 保留名和重复路径。
- `sha256` 为原始文件字节的 64 位十六进制摘要。命令行工具会核对它并将清单中的脚本逐个放入 ZIP。建议用 `.gitattributes` 固定换行符。CLI 不会递归收集 `#Include` 依赖，推荐使用自包含脚本。
- `args` 最多 32 个字符串，含分隔空格合计最多 8192 个 UTF-16 码元，不接受 NUL。脚本通过 `A_Args[1]` 等读取它们。不要通过命令行传递密钥，也不要把参数当作命令或代码执行。

## 解释器和进程

Windows 宿主优先使用用户为此插件选定的解释器，其次在系统 Program Files 和用户目录 `%LOCALAPPDATA%/Programs` 下查找 `AutoHotkey/v2/AutoHotkey64.exe` 或 `AutoHotkey/v2/AutoHotkey32.exe`。宿主不查找工作目录里的 EXE。查询状态只检查文件是否可用。手选时会校验解释器，实际启动前还会用 `/Validate` 检查版本和脚本语法。取消选择不会丢失原配置。

主进程将核验后的文件内容通过标准输入交给解释器，脚本目录作为工作目录。`A_ScriptDir` 指向该目录，`A_ScriptName` 和 `A_ScriptFullPath` 都为 `*`。脚本应保留标准输入模式默认的多实例设置，避免用 `#SingleInstance Force` 影响其他脚本。建议声明 `#Requires AutoHotkey v2.0`。

每个脚本 ID 在插件内同时只能有一个实例。启动成功表示宿主已启动解释器并提交脚本，脚本仍可能自行退出。需要持续展示状态时查询 `(await api.autoHotkey.getStatus()).running`。前台脚本由页面在卸载时调用 `stop`。常驻需求遵循现有 `keepAlive` 和 `background.resident` 规则。宿主管理的是直接启动的解释器，脚本自行启动的其他程序需要自行管理。

## 常见错误

| 错误 | 处理方式 |
| --- | --- |
| `PERMISSION_DENIED` | 检查完整运行模式和脚本执行授权。选择解释器还需要 `system.dialog`。入口文件被篡改时也会拒绝启动。 |
| `TOOL_UNAVAILABLE` | 确认使用 Windows 并安装或选择 v2 解释器。 |
| `INVALID_INPUT` | 使用清单中的 ID，检查参数和选中的解释器文件名。 |
| `RUNTIME_BUSY` | 等当前启动或停止操作完成再试，避免重复启动。 |
| `TOOL_FAILED` | 查看插件进程日志，检查语法、版本和进程状态。 |
| `JOB_CANCELLED` | 启动过程中已收到停止请求。 |

## 验证

在仓库根目录执行下列命令。桌面端真实验证还需按示例说明在 Windows 宿主中安装 ZIP 和选择解释器。

```sh
pnpm run build:guyantools-plugin
pnpm --dir packages/plugin-sdk exec vitest run tests/autohotkey.test.ts
pnpm --dir packages/plugin-cli exec vitest run tests/pack.test.ts
pnpm --dir desktop exec vitest run --config vite.main.config.mts src/main/plugin-host/services/autohotkey_service.test.ts src/main/plugin-host/manifest_resolver.test.ts
pnpm --dir examples/autohotkey run test
pnpm --dir examples/autohotkey run pack
```
