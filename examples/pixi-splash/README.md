# GuYanTools 的六款 PixiJS 启动画面

每个目录都是一个可独立注册的插件，只声明 `ui.contribute`。不需要网络、音频、原生模块或后台任务。图形由 PixiJS 8 在本地绘制，使用仓库里的 GY 应用图标。

| 编号 | 启动画面 | 插件目录        | 动作                             |
| ---- | -------- | --------------- | -------------------------------- |
| A    | 棱镜回声 | `dist/prism`    | 玻璃环相互穿过，高光沿边缘流动   |
| B    | 云水行舟 | `dist/ink`      | 远山、雾气、飞鸟和小舟分层移动   |
| C    | 霓虹疾驰 | `dist/velocity` | 两侧霓虹光带沿公路弯道加速       |
| D    | 日冕初明 | `dist/eclipse`  | 月影边缘的亮点沿日冕行进         |
| E    | 像素晚风 | `dist/coast`    | 海边列车、闪光的海面和栏杆上的猫 |
| F    | 深海浮光 | `dist/abyss`    | 水母的伞盖收缩，触须随水流舒展   |

## 预览与安装

打开 `dist/index.html`，用 A 到 F、左右方向键或下方按钮选画面。预览只运行选中的场景，启动进度由浏览器模拟。点击「进入应用」可重播。成品压缩包内的 `index.html` 和六个目录直接位于根目录。

1. 在「插件 → 添加插件 → 本地」选择一款的目录，如 `dist/ink`。这一层应包含 `guyantools.plugin.json`、`dist/` 和 `splash/`。授予界面贡献权限，启用插件。
2. 在「设置 → 常规」将「启动动画播放方式」切换为「固定指定动画」，在「指定启动动画」里选定标题。也可选择随机播放。
3. 重启 GuYanTools。选中的插件从第一个启动阶段直接显示。就绪后点击按钮，或按 Enter、空格进入应用。

宿主通过独立的 `window.splashApi` 下发进度和退场通知。当前插件页不接收宿主的语言参数，默认按浏览器语言选择中文或英文。独立预览默认中文，单个页面支持 `?lang=en`。尊重系统的减少动态效果设置，WebGL 不可用时仍可查看进度并进入应用。

## 从仓库构建

使用仓库固定的 pnpm 版本，在根目录安装工作区依赖。首次构建或更新插件工具链后先执行 `pnpm run build:guyantools-plugin`。以下命令只构建和检查本示例。

```sh
node examples/pixi-splash/build.mjs
pnpm exec tsc -p examples/pixi-splash/tsconfig.json
node examples/pixi-splash/test.mjs
```

可用 `node examples/pixi-splash/build.mjs ink coast` 只重建指定的画面。完整构建才会生成六款预览页。每个包的 `dist/` 由仓库的插件工具链生成，只放共享池 Worker、清单和索引。启动页的 HTML、样式和脚本单独输出到包内的 `splash/`，由宿主的 Splash 窗口加载。Worker 不注册启动事件。

预览时可检查快速连按是否只触发一次进入、切换画面能否重播、系统减少动态效果下画面是否保持静止，以及不同宽高比下按钮是否始终可见。
