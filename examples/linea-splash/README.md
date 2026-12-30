# 映线 · 白描回彩

映线 2.0 在 GuYanTools 主窗口中编辑启动动画。受限 Worker 提供素材栏、参数、标题和时间轴，主窗口用 Remote UI 展示界面并管理画布。插件自带《雨下 / 夏》的无声壁纸转码视频和「镜之海」静图。默认显示 GuYanTools 标题，启动时只加载播放脚本与选中素材。

## 安装与编辑

1. 在「插件 → 添加插件 → ZIP」选择 `dist/v2/linea-splash.zip`，选择「受限运行」，批准「界面贡献」与「插件私有存储」并启用。
2. 打开「设置 → 基础设置 → 常规」，将「启动动画播放方式」设为「固定指定动画」，选择「白描回彩 · 映线」。
3. 在「插件 → 已安装」中打开「映线」的详情，切到「插件设置」，点击「编辑启动动画」。可选择示例，或导入、拖入、粘贴本机图片或视频。视频可选取起始帧。Wallpaper Engine Scene 使用原工程的 `tools/convert-wallpaper.cmd` 先转为视频。
4. 用时间轴调整描线、线稿、原色与淡出。可更改线稿细节、线宽、总时长、镜头推进、标题与副标题，位置支持自动和九个固定锚点。点击「启动预览」检查完整动画。
5. 点击「保存并应用」，下次播放映线时生效。即使没有执行第 2 步，也可以在插件设置中编辑并保存作品。保存不会切换全局启动动画。「导出」另存当前画面、独立 HTML 或无声视频，导出不会修改已应用的作品。

主窗口就绪后，点击「进入应用」或按 Enter、空格、Esc。提前按 Esc 可跳过描线并等待主窗口就绪。播放器在彩色阶段结束后保持最后一帧，进入时跟随宿主退场。启用系统减少动态效果时直接显示彩色画面。

## 文件与权限

项目按插件 ID、动画 ID 保存在 GuYanTools 的插件私有数据目录中。内置素材只保存标识，自选素材保存完整副本，移动原文件不影响下次播放。单个项目和单次导出上限均为 128 MiB。更新同 ID 插件会保留项目，完整卸载会移除私有数据。离线 HTML 内嵌已渲染的无声视频，支持播放和回放。原始素材和可继续编辑的参数只保存在本机作品中。请遵守示例原作者的使用及分发条件。

### 共享渲染与升级

清单将 `org.example.splash-linea.main` 的 `editorPageId` 绑定到 `studio`。GuYanTools 用主窗口已有的 Remote UI 页面打开它。按会话创建编辑状态，切换页面时停止播放，离开前对未保存的改动进行确认。首次唤醒执行池时可能新增一个平台共享的执行进程。单次编辑、预览和反复重开均无需创建编辑器专属窗口、网页或 iframe。

宿主组件 `gt-motion-canvas` 接收有限的数值轨道和设置，在本地完成解码、轮廓计算、合成和导出。轮廓计算按需使用短时线程。插件 Worker 只接收素材名称、画面尺寸、进度和设置等元数据。启动时仍由短期受限窗口加载 `splash/index.html`，仅可读取作品和示例素材。

从 1.0.1 同 ID 升级会沿用原作品和全局设置。旧包的启动页仍能播放，编辑入口提示更新插件。使用 2.0 前需要运行支持 `editorPageId` 和 `gt-motion-canvas` 的桌面宿主。

## 构建与验证

使用仓库固定的 pnpm 和已安装依赖的映线工程。以下命令在 GuYanTools 根目录执行。构建器仅读取原工程的启动播放器、类型、图标和示例素材。编辑器源码在本示例的 `src/worker.ts`、`src/studio.ts` 和 `src/timeline.ts`，桌面宿主在导出视频时按需加载 Mediabunny。可通过参数或 `LINEA_ROOT` 指定源目录。

```sh
pnpm run build:guyantools-plugin
node examples/linea-splash/build.mjs E:/MakePicAndEffects
pnpm --dir packages/typecheck exec tsc --noEmit -p ../../examples/linea-splash/tsconfig.json
pnpm exec vitest run --dir examples/linea-splash/tests
node examples/linea-splash/tests/smoke.mjs
```

安装包为 `dist/v2/linea-splash.zip`。已解包目录为 `dist/v2/plugin/`。双击 `dist/v2/preview.html` 可本地预览完整视频示例。浏览器直接打开包内的 `splash/index.html` 时以封面图演示描线，应用内始终读取完整作品。运行时无需访问原工程。

Worker 测试覆盖多会话隔离、状态恢复、请求合并、暂停、同步和释放。Electron 冒烟测试使用临时配置，检查清单、权限、素材范围、原子保存、启动页只读接口、首屏和退出。也可向 `smoke.mjs` 传入解包目录。完整桌面验证见[验收记录](../../docs/plans/2026-12-30-pooled-splash-editor.md)。
