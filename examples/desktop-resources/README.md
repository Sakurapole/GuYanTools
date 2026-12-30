# 桌面资源监视

这是一个单独安装的受限 Worker 插件，未随应用分发。它把 CPU 和物理内存使用率画成两条 24 个样本的柱状图，数值来自主机的只读快照。无需安装原生插件、执行脚本或联网。

## 构建和试用

在仓库根目录使用 pnpm 10.33.0。

```powershell
pnpm run build:guyantools-plugin
pnpm --dir examples/desktop-resources run build
pnpm --dir examples/desktop-resources run validate
pnpm --dir examples/desktop-resources run test
pnpm --dir examples/desktop-resources run pack
```

1. 在 Windows 版 GuYanTools 中打开「插件 → 添加插件 → 本地」，选择本目录。也可导入构建出的 `desktop-resources.zip`。
2. 勾选「界面贡献」与「读取系统资源用量」。后者默认关闭。选择「受限运行」并启用插件。
3. 在「桌面组件 → 扩展组件」找到「系统用量」，点击「固定到桌面」。首次 CPU 数据通常需要再等一次采样。隐藏组件或取消固定会释放会话。

## 开发入口

- [清单](guyantools.plugin.json)声明 `contributes.desktopWidgets`、`onWidgetVisible:usage` 和两项权限。桌面组件使用独立于首页组件的贡献目录。
- [Worker](src/worker.ts)按 `sessionId` 维护确认序号。只要还有可见实例，多个视图就共享一次请求及一个 1.2 秒定时器。最后一个实例消失时清空历史，忽略已发出的旧请求。撤权后停止采样，重新批准并启用后可恢复。
- [视图](src/view.ts)首次发送快照，更新时只提交变化的文本和柱高。未确认帧存在时只保留最新状态，收到重同步请求时再发完整快照。
- [离线测试](tests/usage.test.mjs)在 SDK mock 中注入确定的快照和时钟。测试无需接触实际硬件。

接口定义、错误处理和桌面歌词等其他示例见[桌面组件插件接口](../../docs/desktop/DesktopComponents/plugin-api.md)。
