# Rust Component Gallery

Gallery 在浏览器中提供组件目录、参数编辑、事件记录和 Web Components 参考画布。Slint、GPUI、wgpu 各自创建一个可操作的本机窗口。三个窗口可以同时打开，共用当前示例和主题。验证环境为 Windows 桌面。

## 使用

在仓库根目录执行以下命令。首次运行需要 pnpm 工作区依赖、Rust 工具链和可用的图形桌面。

```powershell
pnpm run gallery
```

打开 `http://127.0.0.1:6010`。开发时若 `packages/ui-core/dist` 已是当前版本，可以直接使用 `pnpm run gallery:dev`。端口由 `GALLERY_PORT` 设置。默认每套组件库使用各自的 `target/`。设置 `CARGO_TARGET_DIR` 后，Gallery 会为每个框架追加独立子目录，避免同名的 gallery 可执行文件互相覆盖。

1. 按 `/` 聚焦搜索框。输入组件中文名、标签或英文名称，按 Enter 选择第一项。可以直接打开 `/#date-picker` 等地址。
2. 点击窗口区的“打开”或“全部打开”。第一次编译需要一些时间。窗口状态会在进程加载当前示例后更新。错误详情在事件面板中。
3. 在“参数”中编辑属性，切换浅色和深色主题。“减少动效”初始值跟随系统，手动选择后会保存在当前浏览器。数组和对象使用 JSON，编辑后离开输入框生效。Web 画布使用 ui-core 的真实自定义元素，浮层限制在独立文档中。
4. 直接操作任意原生窗口，在事件面板中查看来源、事件名和载荷。共享值会传回其他窗口。焦点、指针悬停、滚动与编辑过程由各框架处理。动效示例可通过“播放下一步”改变数据。JSON 面板展示当前故事。
5. 切换组件时已有窗口会复用。关闭单个窗口、点击“全部关闭”或关闭 Gallery 标签页可以释放对应预览进程。Ctrl+C 停止本机服务。

## 组件与契约

目录位于 `packages/ui-storybook/gallery/catalog.mjs`，按现有 Storybook 分组，另有原生文本示例。组件 ID 省略 `gt-`，属性沿用 Web 组件的 camelCase 命名。示例将具名插槽的常用文本内容表示为 `heading`、`label`、`description` 等字段。控件示例采用受控数据，文件选择只返回用于展示的文件信息。

每套 kit 保留独立 Cargo 工作区和原生控件实现。预览入口是 `native_apps/crates/native-ui-kit-*/examples/gallery.rs`。驱动在 `native_apps/crates/native-ui-contract/src/gallery.rs`，示例交互规则在同名目录下。共享设计 fixture 仍只描述视觉样本，原有 P0 工具与测试不依赖浏览器服务。

单独运行某个窗口可以用 `cargo run --manifest-path native_apps/crates/native-ui-kit-slint/Cargo.toml --example gallery -- --stdio`。每行传入一个 UTF-8 JSON 对象。

```jsonl
{"component":"switch","props":{"checked":true},"revision":1,"dark":false}
{"type":"action","name":"activate","value":null}
{"type":"shutdown"}
```

进程返回 `loaded` 或 `event`，并附带组件 ID 和版本。控制台忽略旧示例的返回值。标准输入结束后窗口退出。服务仅监听本机回环地址，原生进程限于三个固定 Cargo example，每个页面独立管理窗口。

## 验证

- `pnpm run gallery:test` 检查目录与 ui-core 的覆盖、本机服务及 Rust 行为测试。
- `pnpm run gallery:verify` 额外构建并运行三个真实窗口，按浅色、深色切换所有示例，断言事件载荷与退出流程。请在图形桌面执行。
- `cargo test --locked --manifest-path native_apps/crates/native-ui-kit-gpui/Cargo.toml` 运行单套组件测试，替换为 slint 或 wgpu 可以检查另外两套。组件库测试涉及真实字体、图形适配器和 Node 目录数据。
- `pnpm --dir packages/ui-storybook run test:catalog` 与 `pnpm run native-components:test` 检查既有 Storybook 和 P0 设计 fixture。

加载与事件断言只证明进程和交互数据路径。验收新组件时还需实际检查渲染、鼠标、键盘、焦点、禁用与弹层行为。跨框架的像素、操作系统文件对话框、IME 以及平台无障碍桥接需要单独验证。
