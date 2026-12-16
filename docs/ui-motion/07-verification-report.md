# 验证记录

2026-12-16，Windows，Node 24.17.0，pnpm 10.33.0，Electron 37.2.1。以下命令从仓库根目录执行。工作区使用已有锁文件，安装时跳过生命周期脚本。Electron 离屏测试使用与仓库版本相同、按包内 SHA256 校验的本机缓存二进制。

```powershell
pnpm --dir packages/ui-core run test
pnpm --dir packages/ui-core run verify:style-contract
pnpm --dir packages/ui-core run tokens:check
pnpm --dir packages/ui-core run docs:api --check
pnpm --dir packages/ui-storybook run test:catalog
pnpm --dir packages/ui-storybook run build-storybook
pnpm --dir packages/plugin-sdk run build
pnpm --dir packages/plugin-ui run build
pnpm --dir packages/ui-vue run build
pnpm --dir desktop run typecheck
pnpm --dir desktop run build:renderer
pnpm --dir desktop exec vitest run --config vite.renderer.config.ts src/windows/main/pages/ComponentLibrary.test.ts
node node_modules/electron/cli.js packages/ui-core/scripts/motion-lab.cjs --trace
git diff --check
```

- 变更前 128 项，变更后 ui-core 19 个测试文件共 143 项通过，Stencil 构建通过。60 项样式契约、API 生成一致性和 token 一致性检查通过。Storybook 目录 2 项通过，静态站点构建通过。通过本机 HTTP 服务逐页加载 21 个 Storybook 故事，实验台四列开关同步触发，20 个独立示例均渲染出 Shadow DOM。
- plugin-sdk、plugin-ui 与 ui-vue 构建通过。首次桌面检查缺少 plugin-sdk 产物，构建后 TypeScript 检查通过。组件目录测试 5 项通过。桌面渲染端构建通过，Vite 提示部分代码块超过 500kB。
- 用临时 Vite 入口在离屏 Electron 中实际挂载桌面 `ComponentLibraryPreview.vue` 和目录数据。对齐 `desktop/vite.renderer.config.ts` 中的 React 别名和去重设置，避免临时页面加载两份 React。原生、Vue、React 各 20 项有 Shadow DOM。每组 8 个示例触发器均调用，抽查进度环到 100、阶段到 2。检查了桌面示例与 Storybook 实验台截图。临时入口未加入产品代码。
- 持久化回归脚本加载实际 `dist/loader.js`，用 CDP 模拟普通浅色与减少动效深色，检查新组件挂载、命令过滤、按键切换、重排和焦点、按住与取消、撤销、极值、文本、状态及动画中断。两轮移除后文档动画数均为 0。滚动时轨道可见，输入框聚焦下停止滚动约 710ms 后轨道透明且视口等宽。源码为 500ms 触发隐藏再淡出 140ms。

## 压力样本

60 个组件由 30 个数字和 30 个进度环组成，4 轮挂载，每轮 22 个 RAF 间隔，目标值每 6 帧更新一次。初次测量曾出现最大 122ms、P95 17.8ms 的间隔，不能确认原因。加入首帧预热后，前三次记录的 P95 分别为 18、18、18.2ms，最大值分别为 18.8、18.2、29.5ms。第三轮 88 个间隔有 1 个超过 25ms，P50 16.6ms，PerformanceObserver 长任务 0 次。离屏目标 60Hz 的 16.67ms 预算仍有超出。

CDP 第三轮前后强制 GC，节点与事件监听器净变化均为 0，JS 堆增加 44,472 字节。Layout 79 次、RecalcStyle 103 次，TaskDuration 增量约 345ms。移除组件后空闲 1 秒的 TaskDuration 增量约 0.18ms。数据只代表这组进程样本，无法证明长期无泄漏或推导整机 CPU 用量。

修复通知操作后的焦点、减少动效长按提示和标签样式切换后又跑了两轮，P95 分别为 18ms、17.9ms，最大间隔 18.4ms、18.6ms。两轮均未观察到超过 25ms 的间隔，节点与事件监听器净变化均为 0。

可选的 `--trace` 在上述压力测试结束后独立采集。每组使用开关、进度环、数字和可展开卡片各一个，共四组，按 250ms 间隔更新四轮。CDP 记录 51 次 Layout 共 11.98ms、118 次 Paint 共 13.73ms、441 次 RasterTask 共 6.202ms。不同线程的事件存在重叠，不能直接相加推算帧率。

## 边界

未启动连接实际业务数据的完整应用，未在 SSH、FTP、AI 页面进行长时操作。原生拖放、系统输入法、屏幕阅读器、多显示器缩放、高刷新率和非 Windows 平台未逐项验收。未取得独立的 GPU 和 CompositeLayers 耗时。交互状态、几何与短时性能数据不能替代用户对动画风格的判断。
