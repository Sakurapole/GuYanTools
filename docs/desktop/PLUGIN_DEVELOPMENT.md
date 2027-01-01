# GuYanTools 插件开发

> 当前 JavaScript 插件以 pooled Worker + Remote UI v1 为准；旧 HTML 入口只用于兼容文档，不代表宿主允许执行。

完整的能力范围、manifest 示例、SDK 方法、权限表和发布配置见 [插件系统能力与开发指南](./PLUGIN_SYSTEM_CAPABILITIES.md)。

Rust 插件开发请直接阅读 [Rust 原生插件开发指南](./plugin-development/RUST.md)。应用内入口为“插件 → 插件开发文档 → Rust 原生插件”。

Windows 上已有的 Worker 插件可以通过 `api.autoHotkey` 启停包内 AutoHotkey v2 脚本。详见 [脚本声明与授权](./plugin-development/AUTOHOTKEY.md) 和 [热键时钟示例](../../examples/autohotkey/README.md)。

## Web 插件技术边界

插件 UI 可以使用 Vue 3 或 React。UI 通过 `@guyantools/plugin-ui` 的 Custom Elements 和 `--gt-*` token 接入宿主主题；业务逻辑通过 `@guyantools/plugin-sdk` 调用，不能直接访问 Electron、Node、数据库或宿主源码。

插件 manifest 使用 schema `1.1`，UI 声明 `uiApiVersion` 与 `ui.theme: "guyantools"`。`permissions` 是宿主 API 权限，`capabilities` 是插件声明的业务能力，两者必须分别填写。

## 主窗口 DOM 贡献

插件可以在主窗口注册 `main.floating` 入口。宿主在当前主渲染器中创建受限 DOM 和 ShadowRoot，不为每个插件额外创建覆盖窗口。入口需要 `ui.main-window`、`ui.contribute` 和 `commands.execute`，其中 `ui.main-window` 为 elevated 权限，默认不批准。

入口可以通过 `position` 自由选择位置。`anchor` 支持 `top-left`、`top-center`、`top-right`、`center-left`、`center`、`center-right`、`bottom-left`、`bottom-center` 和 `bottom-right`，并可用 `offset.x`、`offset.y` 做数值偏移。偏移正方向分别是向右和向下，因此右侧或底部锚点需要向窗口内留出距离时使用负值。也可以使用 `mode: "absolute"`，让 `x`、`y` 相对于主窗口左上角定位。坐标只能是有限数字，范围为 `-32768` 到 `32768`。省略位置时保留宿主默认的右下角位置。

插件管理页可以逐项隐藏已经注册的入口。未安装、未启用、未批准或被隐藏的插件不会在主窗口显示内容。截图按钮现在由 `guyantools.screenshot-native` 自己声明，主窗口不会因为 preload 提供 `screenshotApi` 就显示一个全局按钮。

## 托盘菜单贡献

需要进入系统托盘菜单的插件声明 `ui.tray` 权限，并在 `contributes.tray` 中提供受限的声明式节点。宿主支持 `separator`、`item`、`submenu` 和 `card`。`submenu` 可以递归嵌套，`card` 可以展开或收起，并可放置 `action`、`toggle`、`select` 和 `slider` 控件。每个操作都必须绑定同一插件已经声明的命令。

```json
{
  "permissions": ["ui.tray", "commands.execute"],
  "contributes": {
    "commands": [{ "id": "guyantools.example.toggle", "title": "切换状态" }],
    "tray": {
      "items": [
        {
          "kind": "submenu",
          "id": "example",
          "label": "示例插件",
          "defaultExpanded": true,
          "items": [
            {
              "kind": "card",
              "id": "quick-settings",
              "title": "常用设置",
              "description": "插件运行选项",
              "collapsible": true,
              "style": { "tone": "accent", "density": "compact" },
              "controls": [
                {
                  "kind": "toggle",
                  "id": "enabled",
                  "label": "启用功能",
                  "commandId": "guyantools.example.toggle",
                  "value": true
                }
              ]
            }
          ]
        }
      ]
    }
  }
}
```

托盘样式使用宿主提供的有限令牌，例如 `tone`、`density`、`width` 和 `icon`。插件不能注入任意 HTML、CSS 或脚本。托盘控件的调用仍然经过主进程命令路由，插件停用、撤权或清单发生变化时，宿主会拒绝过期调用。托盘弹窗会根据展开的内容动态调整高度，并限制最大尺寸。

## 开发与热加载

```powershell
pnpm create guyantools-plugin demo --framework vue
cd demo
pnpm install
pnpm run dev
```

CLI 启动插件自己的 Vite server，固定 loopback host，并在 `.guyantools/plugin.dev.json` 写入 session token。桌面端只接受活动 session 的 UI/Worker URL；session 断开后自动回到已安装包的静态入口。开发页会显示连接端口，停止本地开发后删除 session 文件。

## 构建、打包、发布

工作区批量上架、独立插件签名投稿、本地目录或 ZIP 切换市场来源，以及公开下载验收见[插件市场发布与安装](./plugin-development/MARKETPLACE.md)。

```powershell
pnpm run validate
pnpm run build
pnpm run pack
pnpm run publish -- --dry-run
```

pooled Worker 构建输出固定为 `dist/worker.js`，manifest 会被复制到 `dist/guyantools.plugin.json`；旧 HTML 入口不属于当前第三方运行契约。`publish --dry-run` 只生成 tag、GitHub Release 和 Marketplace catalog 命令；真实发布需要 GitHub 凭据，并使用 manifest 中原始的 permissions/capabilities。

发布配置写在 `.guyantools/publish.json`。CLI 优先使用 `GH_TOKEN`，否则校验当前 `gh auth status` 登录会话。独立插件在自己的仓库根目录发布，标签指向只包含生产文件的发行提交。对于签名市场，`pull-request` 模式生成单个投稿文件，维护者验收签名后才会上架。`direct` 需要 `allowDirectPublish: true`、目标仓库写入权限和与既有目录匹配的签名密钥。`--no-push` 只生成本地标签和 ZIP。

## 安全要求

生产插件不得包含 `dev`、`devServer`、`uiUrl`、`workerUrl`、session token、绝对路径或 `node_modules`。插件运行时保持 `sandbox`、`contextIsolation`、`nodeIntegration: false`、`webSecurity` 和 sender-context 权限检查。站点专用解析、下载和匹配逻辑必须放在插件自己的 worker/resolver 中，宿主只提供通用能力。

## Rust 原生插件

截图和桌面组件引擎由宿主内置。桌面歌词、灵动词岛、图片查看器、文本编辑器和动态壁纸控制器是独立 Rust 插件，清单位于各自的 `native_apps/apps/<工程名>/`。可通过插件市场、独立 Git 发行标签、本地目录或 ZIP 安装，执行原生窗口需要单独授权。

从仓库根目录执行下面的命令即可开发灵动词岛。

```powershell
pnpm run build:guyantools-plugin
pnpm run native-app:dev lyric-island
```

注册 `native_apps/apps/lyric-island` 目录，手动确认“运行原生窗口”，启用插件并连接该目录的开发会话。编译成功后宿主会重新启动已运行的开发进程。开发会话的 `nativeEntry` 只在内存中生效，断开后恢复清单声明的入口。

用 `pnpm run guyantools-plugin native create desk-counter --backend slint --root ..` 创建新工程。CLI 提供纯 Rust `native-ui` 模板，支持 Slint、GPUI 和 wgpu。Web 页面与 Rust 核心采用独立的 `worker + nativeCore` 组合，详见 [Web 插件调用自有原生核心的可行性调研](./WEB_NATIVE_CORE_RESEARCH.md)。详细步骤和发布配置见 [Rust 原生插件开发指南](./plugin-development/RUST.md)。

## 包内 EXE 的第三方插件

第三方 Windows 工具包可以使用 bundled EXE，也可以声明 `external: true`。external 模式不要求插件包内存在 EXE；插件页面调用 `api.process.pickExecutable(executableId)` 打开文件选择器，宿主按插件持久化用户选择的路径。安装、更新和回退前仍由主进程核对 Worker 和清单；实际启动 EXE 还需在权限页手动勾选 `process.execute`，该项默认不选。EXE 不在 JS 沙箱中，以当前用户身份运行，可能访问系统资源。

插件代码只通过 api.process.run 调用 manifest 已声明的 executable ID，文件参数必须来自用户选择的 FileGrant；不能使用 Node、Electron、shell、任意外部路径、cwd 或 env。该能力不等同于 trusted native，不能声明 ui.native-window。示例见 [NCM 音频转换](../../examples/ncmdump-converter/README.md)。
