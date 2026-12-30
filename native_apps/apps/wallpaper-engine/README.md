# 动态壁纸控制器

独立的 Windows x64 Rust 插件。GuYanTools 的安装包和桌面整理引擎不附带这个插件或 Wallpaper Engine 播放器。

## 使用

1. 启动用户自行安装的 Wallpaper Engine。切换下一张前先在播放器中配置播放列表，操作会作用于所有屏幕。
2. 在 GuYanTools 的“插件 → 安装插件 → ZIP”选择本插件包，核对来源后允许原生程序、界面贡献和命令调用，启用插件。原生程序拥有当前用户的系统权限。
3. 从插件详情点击“管理组件”，在“动态壁纸”一行点击“添加到桌面”。也可在独立设置窗口添加。
4. 点击“暂停”“播放”或“下一张”。插件只查找同一 Windows 会话中的运行实例，转发预定义命令。没有启动播放器时会提示用户。播放器接收命令后的实际效果由播放列表设置决定。

## 开发

`render: "card"` 的初始内容和按钮由内置 Slint 引擎绘制。点击时宿主才启动控制进程，最后一个命令完成后空闲约 5 秒回收。没有持续查找播放器、视频解码或额外 Web 窗口。

在仓库根目录执行以下命令。

```powershell
pnpm run build:guyantools-plugin
cargo test --locked --manifest-path native_apps/apps/wallpaper-engine/Cargo.toml
cargo test --locked --manifest-path native_apps/apps/wallpaper-engine/Cargo.toml -- --ignored
pnpm run guyantools-plugin native pack --root native_apps/apps/wallpaper-engine
```

测试使用临时的本地命令接收器，真实播放器仅参与只读发现。输出为 `native_apps/apps/wallpaper-engine/wallpaper-engine.zip`。其他原生组件可参考[共享卡片及实例接口](../../../docs/desktop/DesktopComponents/plugin-api.md)。
