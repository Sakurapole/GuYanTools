# 第三方可执行插件与 NCM 转换器实施计划

> 日期：2026-12-18
> 对应规格：../specs/2026-12-18-third-party-executable-plugin-and-ncm-converter.md
> 状态：文档已更新，开始实施

## 阶段 0：文档与边界（已完成）

- [x] 明确第三方插件、内置 native plugin 和包内 EXE 的边界。
- [x] 增加用户确认的 process.execute 权限设计。
- [x] 记录 ncmdump v2.0.0 CLI 参数、源文件保留策略、上游许可和二进制不入库规则。
- [x] 同步桌面插件开发指南中的安全限制。

## 阶段 1：平台契约

- [x] 在 desktop/plugin-sdk 共享契约中加入 PluginBundledProcessDeclaration、PluginProcessArgument、PluginProcessResult。
- [x] 在 manifest resolver 与 plugin-vite/CLI schema 中验证 bundledProcesses 的 ID、.exe 相对路径、平台键、摘要格式和 process.execute 依赖关系。
- [x] 保持 trustLevel: sandboxed；禁止把该能力映射到 native-ui 或 ui.native-window。

## 阶段 2：主进程 broker 与权限

- [x] 新增 PluginProcessService，只按当前插件 manifest 解析包内 exe，使用 shell: false、最小环境、超时和输出上限。
- [x] 在 runtime IPC、SDK、HostServiceRegistry 中接入 process.run/stop。
- [x] 进程按 pluginId 登记，停用/卸载/更新/撤权/退出时终止并记录 observability 日志。
- [x] 在 host/renderer 权限矩阵增加 process.execute 的高风险说明；安装默认不替用户静默选择。
- [x] 增加 manifest、broker、权限和生命周期单测。

## 阶段 3：第三方 ncmdump 插件

- [x] 新增 examples/ncmdump-converter/，使用 Vue + pooled worker + plugin UI，不加入内置资源目录。
- [x] 页面实现输入目录、输出目录、递归开关、权限状态、运行结果和错误/警告展示。
- [x] Worker 仅调用 SDK，不访问 Node/Electron；使用 FileGrant 参数调用 ncmdump。
- [x] manifest 声明 process.execute、files.read、files.write、system.dialog、ui.contribute、commands.execute 和最小页面贡献。
- [x] 加入无 exe 的 mock/contract 测试；真实 exe 测试由本地可选 fixture 驱动，不提交二进制。

## 阶段 4：构建与发布脚本

- [x] 为插件增加 validate、build、pack 脚本；校验 release 包的 exe 与 SHA-256；pack 会复制 bin 目录以保留 ncmdump 的 DLL 和许可文件。
- [x] 记录上游固定 tag/ref、下载资产和许可证文件；缺少本地二进制时 pack 明确失败，不生成可发布 zip。
- [x] 生成 catalog entry 时包含权限、bundledProcesses、二进制摘要和第三方许可证说明。

## 阶段 5：验证

当前已完成：SDK 243 tests、桌面插件平台 629 tests、broker/manifest/admission tests、ncmdump GUI contract tests、CLI validate 和无二进制 pack 拒绝路径。

最小验证集：

1. pnpm --dir packages/plugin-sdk run test 或对应 SDK 测试。
2. pnpm --dir desktop run test:plugin-platform。
3. pnpm --dir examples/ncmdump-converter run validate。
4. pnpm --dir examples/ncmdump-converter run build。
5. 在独立临时插件目录注册插件：未批准 process.execute 时调用被拒绝；批准后缺少 exe、错误摘要、超时和成功路径分别可观察。
6. 运行桌面端时确认插件不出现在 desktop/resources/native-plugins/catalog.json，也不创建专属原生窗口。

当前工作树未提交 ncmdump.exe，仅完成契约、构建、SHA-256/pack 拒绝路径与 broker 的 cmd.exe 受控 fixture 验证；没有声称真实 NCM 解密转换已通过。将上游 CLI 放入 bin/win32-x64/ 并通过 pack 后，才进行真实 NCM 样本人工验收。
