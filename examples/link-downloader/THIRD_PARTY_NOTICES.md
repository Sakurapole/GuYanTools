# 随包来源和修改

本插件基于 [MoyerZhang-Claude/link-downloader](https://github.com/MoyerZhang-Claude/link-downloader) 的 Windows 版，沿用 GNU GPL v3，完整文本见包根目录 LICENSE。作者、字体、FFmpeg、运行库和其他第三方组件的原始声明保留在 `dist/assets/engine/_internal/notices/common.txt`、`windows.txt` 以及 `dist/assets/engine/ffmpeg/LICENSE.txt`。

本适配增加 GuYanTools Worker、Vue 页面、宿主原生协议入口和 Qt 操作桥，隔离配置目录并改变窗口生命周期、默认设置和更新入口。源码导出和适配代码分别位于 `dist/assets/upstream.zip` 和 `dist/assets/adapter.zip`。适配包内的 `upstream.lock.json` 记录准确提交和 Windows 制品 SHA-256。按 README 从 GuYanTools 工作区构建。分发者应同步提供对应源码和构建说明。

随包的 `dist/assets/sdk.zip` 包含用到的 GuYanTools 原生协议、运行时及 Remote UI 模块源码。构建时将 GuYanTools、Vue 和 Rust 依赖的许可文本附在本文件末尾。
