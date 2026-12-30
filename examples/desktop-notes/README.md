# 桌面便签

这是使用共享原生卡片的独立插件，不随 GuYanTools 安装。主应用与独立设置窗口可读写同一份正文。双击卡片内容可进入设置。每张卡片单独保存最多 1500 字，布局备份和导出文件也包含正文。内容按纯文本显示。

## 安装

在“插件 → 安装插件 → ZIP”选择本插件包，核对来源，选择受限运行，确认权限并启用。从插件详情点击“管理组件”，找到对应卡片并点击“添加到桌面”。也可以在独立设置窗口中选择组件。

## 在仓库根目录构建

```powershell
pnpm run build:guyantools-plugin
pnpm --dir examples/desktop-notes run test
pnpm --dir examples/desktop-notes run pack
```

打包结果为 `examples/desktop-notes/desktop-notes.zip`。开发时可执行 `pnpm --dir examples/desktop-notes run build` 并从本地注册该工程目录。清单使用 `ui.contribute`、`commands.execute`，不申请调整布局的权限。详见[桌面组件插件接口](../../docs/desktop/DesktopComponents/plugin-api.md)。
