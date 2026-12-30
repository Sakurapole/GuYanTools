# 桌面专注

两个桌面贡献共享同一受限 Worker。今日专注使用 Remote UI v1，目标进度演示声明式数据和按钮。首次显示或点击时读取、更新进度，无定时器和网络请求。每日按本地日期重置。

仓库根目录运行 `pnpm run build:guyantools-plugin`，再执行 `pnpm --dir examples/desktop-focus run build`、`pnpm --dir examples/desktop-focus run validate` 和 `pnpm --dir examples/desktop-focus run test`。执行 `pnpm --dir examples/desktop-focus run pack` 可生成独立的 ZIP 插件包。所有桌面组件插件单独分发。

在“插件 → 添加插件 → 本地”选择包含 `guyantools.plugin.json` 和 `dist` 的目录，确认所需权限，选择“受限运行”并启用。进入“桌面组件 → 扩展组件”，分别点击“今日专注”和“目标进度”右侧的“固定到桌面”。每个工作区每项可固定一次。

“今日专注”的按钮会更新计数，并用 `api.widgets.refresh('summary')` 通知已固定的“目标进度”。“目标进度”在首次显示和执行按钮时读取最新值，点击后同一 Worker 也会更新“今日专注”。示例不定时轮询。用右上角关闭按钮或管理页移除，重新显示时读取插件自己的本地记录。
