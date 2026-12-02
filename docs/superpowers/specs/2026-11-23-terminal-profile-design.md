# 终端 Profile 配置与嵌入式管理员会话设计

日期：2026-11-23  
状态：已确认，执行中

## 1. 目标

为本地终端和 SSH 连接统一提供独立的终端 Profile 配置。每个 Profile 可保存启动参数、外观和身份行为；终端页面根据当前会话 Profile 渲染，不再只使用页面级全局背景。

本次必须一次完成：

- 本地系统 Profile 可编辑，并支持新增、复制、删除自定义 Profile。
- SSH 连接 Profile 可编辑终端属性。
- 本地 Profile 支持启动目录、名称、图标、字体族、字号、字重、管理员模式、背景色和背景图片。
- SSH Profile 支持启动目录、名称、图标、字体族、字号、字重、背景色和背景图片。
- 背景图片复制到应用数据目录，Profile 只保存 `app://` 资源引用。
- 全局背景设置保留为没有 Profile 专属背景时的兼容默认值。
- Windows 管理员模式必须嵌入当前 pane，通过提权 PTY broker 转发输入、输出、resize、退出和错误事件。

## 2. 数据模型

### 2.1 终端外观

```ts
interface TerminalProfileAppearance {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  background: TerminalBackgroundConfig;
}
```

`TerminalBackgroundConfig` 继续复用现有 color/image/video/style 结构。此次 UI 只暴露颜色和图片，保留 video 兼容字段；Profile 图片必须是 `app://terminal-profile-assets/<file>` 或空值。

### 2.2 本地 Profile

扩展 `LocalTerminalProfileConfig`：

- `icon: string`
- `admin: boolean`
- `appearance: TerminalProfileAppearance`

兼容旧数据：旧 `background` 字段迁移到 `appearance.background`；没有专属背景时读取全局终端背景；字体默认使用当前固定终端字体。

### 2.3 SSH Profile

扩展 Rust/TypeScript SSH Profile 和 create/update DTO：

- `cwd: Option<String>` / `cwd?: string`
- `icon: Option<String>` / `icon?: string`
- `font_family: Option<String>` / `fontFamily?: string`
- `font_size: Option<f64>` / `fontSize?: number`
- `font_weight: Option<i64>` / `fontWeight?: number`
- `background_type`, `background_color`, `background_image`, `background_style`

SSH 连接凭据、跳板机、分组和终端外观保留在同一个 Profile 记录中。数据库迁移为 nullable 字段，旧 SSH 数据不改变连接语义。

## 3. 图片资源

新增 `terminal-profile-assets` 应用数据目录和 `app://terminal-profile-assets/<hash>.<ext>` 协议 host。

- 主进程接收 renderer 的源文件路径或 data URL，校验图片 MIME、扩展名和大小上限。
- 文件复制到 `app.getPath('userData')/terminal-profile-assets`，按 SHA-256 去重。
- Profile 只保存资源 URL，不保存任意本机路径。
- 删除或替换 Profile 时异步执行引用扫描，删除没有任何 Profile 引用的旧资源。
- 旧全局 data URL 在配置归一化时转存为应用数据资源。

## 4. 管理员 PTY Broker

普通 Electron/Rust 进程不能在同一个非提权 PTY 中创建管理员 shell。Windows 本地管理员 Profile 使用独立 broker：

1. Electron main 创建随机命名管道并登记 session。
2. main 通过 `Start-Process -Verb RunAs` 启动随应用分发的 `guyantools-terminal-broker.exe`。
3. broker 连接命名管道，验证一次性 token，创建管理员 portable-pty shell。
4. broker 与 main 使用长度前缀二进制帧协议：`hello`、`data`、`write`、`resize`、`state`、`exit`、`error`、`close`。
5. main 将 broker 事件转换为现有 `TerminalEventEnvelope`，renderer 不区分普通 PTY 和 broker PTY。
6. `write`、`resize`、`kill` 通过同一 session registry 路由。

安全约束：token 一次性、管道名随机、仅当前用户会话可连接、broker 不接受任意命令参数之外的宿主命令、UAC 取消返回明确错误且不降级为普通权限。

非 Windows 或 `admin=false` 继续使用现有 Rust `JsTerminalHost`。

## 5. 启动与渲染

- 本地 Profile 的 `cwd`、command、args、env、admin 组成创建 session payload。
- SSH 连接成功后，如果 Profile 有 `cwd`，通过现有 SSH write 路径发送安全引用的 `cd` 命令。
- `TerminalViewport` 接收 `fontFamily/fontSize/fontWeight` 和 Profile 背景，创建 xterm 时应用；变化时更新 xterm options 并重新 fit。
- `TerminalPage` 按 pane 解析本地或 SSH Profile 的外观；没有独立背景时回退到全局背景。
- 侧栏 Profile 图标使用已有 `TerminalProfileIcon`，自定义 icon 使用 `IconRenderer`/IconPicker 的统一值格式。

## 6. UI

- Settings 的本地 Profile 编辑器增加图标、启动目录、管理员模式、字体族、字号、字重、背景色、背景图片选择和清除。
- SSH Profile Dialog 增加同样的终端属性，但不显示管理员模式和 command/args。
- 终端侧栏支持编辑本地 Profile，SSH 侧栏继续使用现有编辑入口。
- 默认系统 Profile 允许修改配置，保存为同 id 的本地 override；自定义 Profile 继续独立保存。
- 图片选择使用主进程文件选择与资源复制 IPC，不让 renderer 直接访问文件系统。

## 7. 兼容与验收

- 旧配置启动成功，旧本地/SSH Profile 连接行为不变。
- 旧全局背景在没有 Profile 专属背景时仍可见。
- 本地 Profile 的目录、字体、外观和管理员设置只影响该 Profile 新建的会话。
- SSH Profile 的目录、字体和外观只影响对应连接的新会话。
- 图片不会以本机绝对路径写入配置。
- 管理员 shell 在当前 pane 显示真实管理员权限，UAC 取消不创建残留 session。
- 运行 TypeScript、Rust、N-API/native build、定向 UI tests、完整 renderer build，并验证 broker pipe 生命周期和资源清理。
