# 桌面时钟

这是使用共享原生卡片的独立插件，不随 GuYanTools 安装。只显示本机时间和日期。数据命令按下一分钟边界请求刷新，折叠或隐藏后暂停。没有单独的窗口、定时线程或网络连接。

## 安装

在“插件 → 安装插件 → ZIP”选择本插件包，核对来源，选择受限运行，确认权限并启用。从插件详情点击“管理组件”，找到对应卡片并点击“添加到桌面”。也可以在独立设置窗口中选择组件。

## 在仓库根目录构建

```powershell
pnpm run build:guyantools-plugin
pnpm --dir examples/desktop-clock run test
pnpm --dir examples/desktop-clock run pack
```

打包结果为 `examples/desktop-clock/desktop-clock.zip`。开发时可执行 `pnpm --dir examples/desktop-clock run build` 并从本地注册该工程目录。清单使用 `ui.contribute`、`commands.execute`，不申请调整布局的权限。详见[桌面组件插件接口](../../docs/desktop/DesktopComponents/plugin-api.md)。
