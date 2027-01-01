# AutoHotkey 时钟

在 Windows 上点击「启动热键」后，用 **Ctrl + Alt + Shift + T** 在鼠标旁查看当前时间。提示会在两秒后消失。点击「停止热键」或关闭示例页可释放热键。打开页面不会自动启动脚本。

## 运行

1. 使用接入 `api.autoHotkey` 的 GuYanTools 桌面端。在插件管理中从 ZIP 安装 `autohotkey.zip`，也可以注册构建后的示例目录。
2. 核对 `scripts/clock.ahk` 和插件来源后选择「接受风险并完整运行」。在插件权限中勾选「界面贡献」和「运行 AutoHotkey v2 脚本」。需要手动选择解释器时也勾选「打开选择器」。
3. 启用插件，打开「AutoHotkey 时钟」。宿主会查找常规安装位置。使用便携版时点击「选择解释器」，选择可信的 `AutoHotkey64.exe` 或 `AutoHotkey32.exe`。
4. 点击「启动热键」后按下组合键。可停止后重新启动。热键冲突或脚本启动失败时，查看插件日志并检查本机是否有其他应用占用该快捷键。

脚本以当前 Windows 用户身份运行，拥有访问本机资源的能力。此示例只显示时间。ZIP 不含解释器，使用 [AutoHotkey 官方发行版](https://github.com/AutoHotkey/AutoHotkey/releases) 的 v2 二进制。

## 从仓库根目录构建

```sh
pnpm run build:guyantools-plugin
pnpm --dir examples/autohotkey run typecheck
pnpm --dir examples/autohotkey run test
pnpm --dir examples/autohotkey run validate
pnpm --dir examples/autohotkey run pack
```

`test` 会构建 Worker，并用 SDK 的 Remote UI 测试工具验证未授权、选择解释器、手动启停和页面关闭。生成的 ZIP 位于示例目录。修改脚本后按实际文件字节更新清单中的 `autoHotkey.scripts.clock.sha256`，再重新打包。

```sh
node -e "console.log(require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync('examples/autohotkey/scripts/clock.ahk')).digest('hex'))"
```

[SDK 接入与运行限制](../../docs/desktop/plugin-development/AUTOHOTKEY.md)
