# 实时背景、双端配置与桌面插件验证（V3）

> 本页记录主屏 3440 × 1440 时的历史构建。分辨率变更、图标位置修正、紧凑界面与最终自适应安装包见[自适应版验收](verification-adaptive.md)。

验证日期为 2026 年 12 月 29 日。本文承接 [V2 原生引擎验证](verification.md)，记录主应用配置页、原生设置窗口、实时半透明合成、桌面插件窗口、动态壁纸控件、资源监视示例和当时发行包的复测结果。

## 1. 验证边界

本轮验证使用 Windows x64 开发机构建和同一份 Windows 安装包解出的资源。桌面引擎仍保留为独立 `desktop-widgets.exe`，主应用通过现有 Native Runtime 认证端点发送白名单命令。主应用和原生设置窗口共享同一个引擎进程与版本号，不启动第二份布局写入器。

验证不会移动真实桌面文件，不会切换当前壁纸，不会结束用户正在运行的 Coodesker，也不会改变 Explorer 的永久图标显隐设置。已单独执行只读 Shell 检查、受控窗口像素测试和 Wallpaper Engine 发现测试。两个会切换真实 Explorer 图标显隐或调用交互菜单的测试保持跳过。

## 2. 关键实现核对

### 选中效果

- `native_apps/apps/desktop-widgets/src/surface/selection_band.rs` 使用同一份颜色常量供 DirectComposition 和 GDI 回退路径使用。
- 选择填充使用浅蓝色预乘像素，`SELECT_ALPHA = 39`，约为 15.3% 不透明度，边框仍由选择层保留。
- 选择层使用 `WS_EX_TRANSPARENT | WS_EX_NOACTIVATE`，不抢焦点，也不参与图标窗口的鼠标命中。
- 已在硬件合成和强制 GDI 两条路径检查选中、取消、点击穿透和选区外像素保持不变。

### 收纳盒实时背景

- 卡片保留分层 HWND 和预乘透明位图。等尺寸移动通过 SetWindowPos 复用现有位图，调整大小或缩放变化时才重新计算界面。移动过程中不截图、不等待 DWM、不做 CPU 模糊，也不逐帧请求 Electron。
- Windows 系统亚克力无法保证窗口下方壁纸实时可见，因此桌面卡片改为实时半透明合成。自定义图片背景仍由卡片自身绘制，实时透色不依赖静态截图。
- `moving_translucent_card_follows_live_pixels_without_cpu_paints` 覆盖移动前后和静止时下层颜色变化，确认卡片下方像素跟随变化且 CPU 绘制次数保持为零。
- 普通拖动结束保存位置，不触发整桌面重建。跨显示器或改变大小时还会更新所移动卡片的视口。

### 主应用与独立设置窗口

- 主应用入口为 `/desktop-widgets`，页面位于 `desktop/src/windows/main/pages/DesktopWidgets/`。
- 页面分为“我的组件、整理规则、外观、备份与文件、偏好、扩展组件”六个标签。常用显示、刷新、查看桌面和打开独立设置窗口操作位于页首。
- 原生设置窗口继续保留，主应用通过 `desktop.control.v1` 复用同一个 Native Runtime 进程。
- `desktop/src/main/plugin-host/desktop_control.ts` 只接受版本号、分页、白名单动作和受限文本。协议过滤无关的外层字段，原生反序列化拒绝未知的动作字段。请求体上限 512 KiB，接口不提供任意路径或进程启动命令。
- 原生桥接在 `native_apps/apps/desktop-widgets/src/controller/bridge.rs` 中合并版本变化。等待请求只比较整数版本，空闲时不复制布局，最多每个 tick 处理四条请求，避免影响鼠标和绘制事件。
- 主页面编辑名称或便签时按字段处理冲突。无关的桌面变化不会丢弃草稿，文件移动、恢复和删除仍要求版本一致。

### 第三方组件

- `contributes.desktopWidgets` 支持 `remote`、`declarative` 和 `native` 三种展示方式。
- Remote UI 由受限 pooled Worker 驱动，宿主在独立窗口中渲染。窗口隐藏、停用、撤权、工作区切换和 Worker 启动中移除都会释放会话与窗口。
- Declarative 组件只返回经过限制的文本、进度、行和动作数据。宿主不执行插件返回的 HTML、脚本或窗口句柄。
- Native 组件必须同时声明 `ui.contribute`、`ui.native-window` 和 `nativeUi.windows[].role = "desktop-widget"`。原生窗口的生命周期仍按插件进程控制。
- 插件可以通过 `system.metrics.read` 调用 `api.system.getResourceUsage()` 读取整机 CPU 和物理内存百分比。缺少授权时拒绝请求，采样不可用或计数器回退时对应字段为 `null`。无请求时宿主不运行采样任务。

## 3. 实机性能对照

测试机器为 Windows x64，双屏工作区尺寸为主屏 `3440 × 1440`，副屏 `2560 × 1440`，副屏原点为 `(101, -1440)`，缩放为 125%。Explorer 快照包含 322 个桌面项目，物理图标尺寸为 60 像素。以下数字来自 `desktop/out/desktop-components-20261229/verification/comparisonRelease.json` 的八轮交替采样，旧版和新版每轮都执行同样的 600 步移动与冷/热图标探针。

| 指标，八轮中位数 | 旧版 | V3 新版 |
| --- | ---: | ---: |
| 冷缓存全部图标和标题就绪 | 513.5 ms | **395 ms** |
| 热缓存全部图标和标题就绪 | 215 ms | **151 ms** |
| 移动 600 步的提交 P95 | 0.7526 ms | **0.57295 ms** |
| 冷缓存选择层 120 步更新 P95 | 214 µs | 213 µs |
| 热缓存选择层 120 步更新 P95 | 207.5 µs | 207 µs |

八轮的中位数取排序后第 4、5 项的平均值，汇总及极值见同一目录的 `medians.json`。

每轮移动测试均报告 `redraws=0`。选择层更新数字只统计原生提交路径的 CPU 时间，不包含鼠标采样、Slint 定时器、DWM 排队和物理显示延迟，不能直接换算为屏幕帧率。冷缓存和热缓存均完成 322/322 个图标读取，未使用应用通用占位图。原始数据保存在发行目录中，便于复查每轮波动。

## 4. 资源开销

### 原生桌面引擎

该安装包中原生引擎的独立样本保存在 `verification/native-idle.json`。各状态分别测量 20 秒。只显示动态壁纸卡片时，整个引擎单核 CPU 为 0.391%，私有内存为 11.59 MiB，工作集为 32.09 MiB。未计入 Wallpaper Engine 和主应用。壁纸控件仅在点击时查找本机会话内的播放器，命令限于下一张、暂停、播放。

### Web 组件窗口

资源监视示例在移除高度动画后，12 秒窗口样本由单核 CPU `0.521%` 降至 `0.260%`。共享 pooled Worker 单独计量，不能把窗口和 Worker 数字相加后当作原生引擎开销。示例在隐藏、停用和撤权后取消定时器并释放会话。

## 5. 插件示例验证

### 桌面专注

`examples/desktop-focus` 的一个 Worker 同时服务 Remote UI 计数器和声明式进度卡。点击 Remote UI 后，声明式卡片读取同一份本地计数。隐藏、停用、重新启用和 Worker 退出均通过测试，重新挂载后仍能读取之前的计数。

### 系统资源监视

`examples/desktop-resources` 验证了以下行为：

- 多个可见组件共用一轮资源采样。
- 首次采样 CPU 可以为空，后续有效值才更新界面。
- 隐藏后不读取，迟到的采样不能更新替换后的组件。
- 缺少或撤销 `system.metrics.read` 时显示受限提示，不启动轮询。
- 去掉持续柱高动画后，窗口 CPU 样本下降到 `0.260%`。

### 原生歌词组件

现有桌面歌词 Rust 示例按 `desktop-widget` 原生窗口注册。宿主测试覆盖注册、授权、打开、隐藏、重新显示、停用和贡献撤销。原生窗口按插件进程统一控制，主应用不会把它的窗口句柄暴露给其他插件。

## 6. 发布包核对

发行目录为 `desktop/out/desktop-components-20261229/`。该目录保留当时的交付物。

- `GuYanTools-0.1.0-setup-x64.exe`
- `win-unpacked/GuYanTools.exe`
- `win-unpacked/resources/desktop-widgets/bin/desktop-widgets.exe`
- `plugins/desktop-focus.zip`
- `plugins/desktop-resources.zip`
- `plugins/desktop-lyrics.zip`
- `verification/comparisonRelease.json`

当时的 NSIS、解包目录、Forge 与开发资源通过了相同的桌面引擎 SHA-256 校验。

```text
6e8f5837340f484c9cfff0c6174e70b645559dd34bb6de3d63b0ac9bfd04bab4
```

安装包、解包目录和 Forge 目录中的主页面资源均包含 `DesktopWidgetsPage`。从安装包提取的主进程、preload、页面和桌面引擎与另外注册的插件示例已完成隔离 Electron 联调，主窗口退出时没有出现向已销毁窗口发送通知或引擎停止读取失败。

## 7. 已执行的验证

| 验证 | 结果 |
| --- | --- |
| Rust 桌面引擎默认测试 | 90 通过，16 忽略，0 失败 |
| 主进程桌面组件聚焦测试 | 3 个文件，51 通过，11 按环境跳过 |
| 主应用桌面配置页 | 2 个文件，11 通过 |
| Plugin SDK | 25 个文件，280 通过 |
| 桌面专注示例 | 清单校验通过，1 个运行时测试通过 |
| 资源监视示例 | 清单校验通过，4 个运行时测试通过 |
| 桌面端构建、Forge 打包、NSIS 出包 | 通过，发行资源已复核 |

直接运行 Vitest 而不带仓库配置会出现 `@/contracts/*` 无法解析。上述桌面端数字均使用项目定义的 `vite.main.config.mts` 或 `vite.renderer.config.mts` 重跑，未把错误的裸命令结果计入通过数。

## 8. 尚未覆盖的场景

- 尚未在干净 Windows 用户配置中执行完整安装、首次启动和卸载回滚。
- Explorer 接管、不同 DPI 显示器迁移、Explorer 重启恢复和真实桌面拖放仍需在允许独占桌面管理器的环境中做一次人工验收。
- Remote UI 和 declarative 组件已经接入实际窗口和生命周期，尚未提供跨平台桌面渲染器。
- 全仓 TypeScript 检查和 Plugin CLI 完整套件仍包含其他模块的既有失败，未把这些失败归因到本轮桌面组件改动。

