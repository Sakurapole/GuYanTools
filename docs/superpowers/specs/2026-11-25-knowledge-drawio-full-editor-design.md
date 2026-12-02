# 知识库 Drawio 完整编辑器与 Excalidraw Library 修复设计

> 日期：2026-11-25
> 状态：已确认并实施中

## 目标

1. 修复 Excalidraw Library 浏览器在 Electron sandbox 中加载官方库资源和本地回传入口失败的问题。
2. 将知识库 Drawio 插件从自写只读 SVG 预览升级为可编辑的 diagrams.net embed 编辑器。
3. 保存时写回原始 Drawio XML 资产，继续使用现有版本化工作资产、乐观锁和 dirty Tab 生命周期。

## 方案

### Excalidraw

Library popup 只允许命名窗口 `_excalidraw_libraries` 打开官方 `libraries.excalidraw.com`。popup 使用 sandbox 与独立 session，仅允许官方 library/API 域名和当前插件资源根目录内的 `file://` 回传入口；不注入插件 preload，不允许任意窗口、下载或权限请求。

### Drawio

Drawio 插件 UI 使用 `https://embed.diagrams.net/?embed=1&proto=json&spin=1` iframe。插件通过 `postMessage` 与 iframe 通信：收到 `init` 后发送 `load` XML；收到 `modified`/`autosave`/`save` 时更新本地 XML 和 dirty；显式保存调用 `KnowledgeEditorHostApi.saveWorkingAsset`，导出调用宿主 `exportFile`。消息必须同时满足允许 origin、当前 iframe `source` 和已挂载编辑器身份。

宿主只为 `guyantools.knowledge-drawio` 的知识编辑器页面放行 diagrams.net 官方编辑器资源及必要字体/CDN 域名；普通插件和普通 Drawio 路由仍保持原有 deny-by-default 策略。

## 数据与安全边界

- 插件只接收 bytes/version，不接收数据库路径或原始文件路径。
- 保存保留原始 XML，不把自定义 SVG 作为工作资产格式。
- XML 文本派生只用于搜索索引，不参与编辑器渲染。
- 保存能力必须声明 `files.read`、`files.write`；导出必须声明 `export`。
- 禁止任意 iframe 导航、任意 popup、脚本注入、外部实体和未经 allowlist 的网络请求。

## 验收

- Excalidraw Browse libraries 页面正常加载，官方库资源不再出现由宿主策略导致的 `ERR_BLOCKED_BY_CLIENT`，Add to Excalidraw 的本地回传入口不再被拒绝。
- Drawio 可编辑节点、连线、文字、样式，支持多页、图形库、撤销重做和缩放。
- 修改后 Tab 显示 dirty；保存后版本递增，关闭重开保留 XML 修改；旧版本冲突拒绝覆盖。
- XML、SVG、PNG 导出可用；Drawio popup/iframe 不能访问宿主 Node/Electron/数据库。
