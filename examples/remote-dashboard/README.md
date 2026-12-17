# Remote Dashboard · 任务面板

这是一个不依赖 Vue 或 DOM 的 Remote UI v1 示例，要求宿主版本 `>=1.2.0`。在仓库根目录运行（使用仓库已构建的 plugin-sdk、plugin-vite 和 plugin-cli）：

```powershell
pnpm --dir examples/remote-dashboard run typecheck
pnpm --dir examples/remote-dashboard run test
pnpm --dir examples/remote-dashboard run build
pnpm --dir examples/remote-dashboard run validate
```

注册 `examples/remote-dashboard` 目录，而不是单独注册 `dist`。宿主需要按安装来源、插件 ID 和 `dist/worker.bundle.json` 中的 Worker SHA-256 独立审核准入。也可运行 `node examples/remote-dashboard/prepare.cjs <新目录>` 复制已经构建的最小包。

- `src/worker.ts` 导出 `activate(api, context, signal)`。卡片 `panel` 和独立页面 `page:main` 共用 `widgets/panel.ts`，在构建时内联为唯一执行入口 `dist/worker.js`。清单中的 `dist/widgets/panel.js` 是逻辑模块键，不是需要单独部署的脚本。
- 在首页添加两张卡片，分别点击 Review、Follow up 或 Plan。每张卡片独立计数。打开 Remote Dashboard 页面查看当前工作区的累计完成次数，包括以前的卡片和页面上的操作；页面点击不会改写单张卡片。
- `ui.contribute` 用于提供界面。另授予 `workspace.read` 和 `storage.self` 时，按工作区保存业务计数，静态卡片可休眠并通过稳定动作键恢复。缺任一权限时显示 Session only，计数仅保留到本次 Worker 结束，不声明可恢复。
- `src/worker.html` 和 `src/widgets/panel.js` 只用于历史对照基准，前者由旧浏览器夹具使用，后者还被池基准按固定文本提取。两者均不进入正式构建，不是准入失败的回退路径。
