# 关闭屏幕

从 GuYanTools 首页点击「息屏」卡片的电源按钮，向 Windows 发送显示器电源关闭请求。息屏后点击鼠标即可唤醒显示器。右键卡片即可编辑不同窗口宽度下的卡片宽高。

## 安装和使用

1. 在「插件 → 安装插件 → ZIP」选择 `screen-off.zip`，点击「安装插件」。
2. 如果宿主提示选择运行方式，允许此插件完整运行。确认权限时勾选「运行插件包内 EXE」，然后启用插件。
3. 右键首页空白处，选择「新建组件 → 类型 → 插件卡片 → 关闭屏幕」。

## 本地构建

在仓库根目录执行以下命令。需要 Windows 上对应架构的 Rust MSVC 工具链和 Windows SDK。

```powershell
pnpm run build:guyantools-plugin
node examples/screen-off/build.mjs pack
```

安装目录位于 `examples/screen-off/build/win32-<arch>/screen-off`，同一目录下的 `screen-off.zip` 是可分发包。打包时从可执行文件生成插件清单所需的 SHA-256。

插件使用声明式首页卡片和 `visibility: "widget"` 的命令。Worker 在点击时启动一个随包提供的 Rust EXE，通过 Win32 的 `WM_SYSCOMMAND`、`SC_MONITORPOWER` 和参数 `2` 请求息屏。

居中的按钮由支持 `actionIconPath` 的桌面宿主渲染，请使用包含该功能的 GuYanTools 构建。
