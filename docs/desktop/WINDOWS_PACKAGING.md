# Windows 桌面端打包

在仓库根目录运行命令。版本取自 `desktop/package.json`，两个命令均只生成本地 NSIS 安装包。

| 目标架构 | 命令                              | 安装包                                                        |
| -------- | --------------------------------- | ------------------------------------------------------------- |
| x64      | `pnpm run desktop:dist:win`       | `desktop/out/GuYanTools-<版本>-setup-x64.exe`                 |
| ARM64    | `pnpm run desktop:dist:win:arm64` | `desktop/out/v<版本>/arm64/GuYanTools-<版本>-setup-arm64.exe` |

## 在 Windows x64 上交叉编译 ARM64

1. 准备项目使用的 Node.js、pnpm 和 Rust MSVC 工具链。安装 Visual Studio 2022 的 C++ ARM64 生成工具、ARM64 运行库和包含 ARM64 库的 Windows SDK。
2. 运行 `rustup target add aarch64-pc-windows-msvc`，然后运行 `pnpm install --frozen-lockfile`。
3. 运行 `pnpm run desktop:dist:win:arm64`。脚本从 `VCToolsRedistDir` 或 Visual Studio Installer 的 `vswhere` 查找 ARM64 运行库。使用自定义工具链时，确保编译器、链接器和库搜索路径也指向对应的目标架构。

打包脚本在子进程内设置 `CARGO_BUILD_TARGET`，让 napi-rs、终端代理和两个内置原生程序使用同一目标。ARM64 可执行文件暂存到 `desktop/.vite/package/win32-arm64`，x64 开发用的 `desktop/resources` 中的可执行文件保持原样。截图程序按目标架构嵌入 ONNX Runtime，ARM64 运行库解压到独立的 `%TEMP%\guyantools-ocr\onnxruntime-1.22.0\arm64` 目录。

## 验证与分发

- 运行 `node --test scripts/start-desktop-incremental.test.cjs`，检查资源清单、架构校验，以及 OCR 检测器、两个识别模型、字典和两份运行库的哈希。打包时还会检查主程序、核心模块、终端代理、原生桌面组件和截图程序的 PE 机器类型。
- 在 ARM64 设备上安装后，启动应用，打开本地终端、显示桌面组件并执行一次截图文字识别。需要验证内置模型时，选择 PaddleOCR。
- 正式版根据正在运行的应用架构匿名读取公开的 GitHub Release。x64 使用 `latest.yml`，ARM64 使用 `latest-arm64.yml`。Windows ARM 设备上运行的 x64 应用继续使用 x64 通道。客户端不会读取本机旧更新凭据或向 GitHub 发送 Token。
- 每份清单只引用同版本、同架构的 `GuYanTools-<版本>-setup-<架构>.exe`。缺少清单、清单包含多个安装包或安装包与架构不符时，设置页提示手动查看发布页，禁止自动下载和安装。
- `pnpm run desktop:publish` 用于正式发布。它先构建两个架构，再将两套安装包、`.blockmap` 和更新清单上传到同一 Release。只有发布流程需要 GitHub 写入权限。仅验证时使用上面的本地打包命令，然后运行 `node desktop/scripts/publish-win.cjs` 检查六个文件，不传 `--publish`。
- 已分发的 0.2.1 仍包含旧的私有仓库检查逻辑。受影响的用户需要手动安装首个包含修复的版本。
- 自带原生二进制的插件需要匹配 ARM64。当前 Android 工具链的自动下载和 Windows 私有 Miniforge 安装仍限 x64，可在相应设置中选择已有的兼容工具链或 Python 环境。
