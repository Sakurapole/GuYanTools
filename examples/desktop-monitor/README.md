# 系统资源监视

这是使用共享原生卡片的独立插件，不随 GuYanTools 安装。需要额外勾选“读取系统资源用量”。组件每 2 秒请求一次整机 CPU 和物理内存快照。没有可用读数时显示“等待采样”，隐藏或折叠后停刷。撤销授权后停止请求。需要趋势图时可单独安装 [Web 资源监视示例](../desktop-resources/README.md)。

## 安装

在“插件 → 安装插件 → ZIP”选择本插件包，核对来源，选择受限运行，确认权限并启用。从插件详情点击“管理组件”，找到对应卡片并点击“添加到桌面”。也可以在独立设置窗口中选择组件。

## 在仓库根目录构建

```powershell
pnpm run build:guyantools-plugin
pnpm --dir examples/desktop-monitor run test
pnpm --dir examples/desktop-monitor run pack
```

打包结果为 `examples/desktop-monitor/desktop-monitor.zip`。开发时可执行 `pnpm --dir examples/desktop-monitor run build` 并从本地注册该工程目录。清单使用 `ui.contribute`、`commands.execute` 和 `system.metrics.read`，不申请调整布局的权限。详见[桌面组件插件接口](../../docs/desktop/DesktopComponents/plugin-api.md)。
