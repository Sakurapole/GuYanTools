# AI 工作台

桌面端在“切换页面”中选择 **AI 工作台**，也可以在快速启动中搜索“AI 工作台”或“在线生图”。路由为 `/ai-workbench`，首次进入使用全新的本地话题和配置。

[界面设计与六种外观](plans/2026-12-31-ai-visual-design/README.md) · [开源选型](plans/2026-12-30-builtin-ai/README.md) · [上游许可与改造说明](../../../desktop/src/windows/main/pages/AiWorkbench/THIRD_PARTY.md)

## 第一次使用

1. 打开右上角“模型与服务”，选择 OpenAI 或 Google Gemini。可以分别配置两家服务，也可以只配置其中一家。
2. 填写对应服务的 API Key。点击“测试连接”只获取模型列表，不会发起对话或生图。部分网关没有模型列表接口，可手动添加。
3. 核对模型 ID、模型用途和读图或参考图能力，启用服务及需要的模型后保存。刷新列表只补充新模型，新发现的模型默认关闭。点击模型名称可以编辑用途和能力。
4. 返回工作台。对话和生图分别选模型。同名模型按服务商区分，停用模型后不会自动把已有请求改发到另一家。

| 协议 | 调用方式 | 地址填写 |
| --- | --- | --- |
| OpenAI 原生 | Responses 流式对话、Images 生成及编辑 | 默认 `https://api.openai.com/v1` |
| Gemini 原生 | 流式对话、生成、参考图编辑 | 默认 `https://generativelanguage.googleapis.com` |
| OpenAI Chat 兼容 | Chat Completions 流式对话 | 填写兼容网关的 API 根地址，选择对话模型 |
| OpenAI Images 兼容 | Images 文生图和 multipart 编辑 | 填写图片服务 API 根地址，按站点能力启用参考图 |

自定义服务使用 HTTPS，允许回环地址使用 HTTP。只填写根域名时默认拼接 OpenAI 的 `/v1` 或 Gemini 的 `/v1beta`。自定义路径应包含网关要求的版本段，不要附加具体操作、密钥、查询参数或片段。更换地址或协议后，原有凭证不会转用到新目标。

## 从对话到作品

- 在助手选择器切换通用、视觉策划、写作和编程助手。选择话题后，可置顶、搜索、改名和删除。Enter 发送，Shift + Enter 换行。输入法组字期间不发送。
- 可以上传、拖入或粘贴 PNG、JPEG、WebP。一次最多 3 张，合计不超过 20 MB。服务商可能有更低的上限。当前回复支持停止、复制、代码复制、标记有帮助和最后一条重试。
- 发送时最多携带最近 12 组完整文字问答，上下文和本次文本合计不超过 12 万字符。跨服务发送或有图片时会提示接收方。先前图片不会自动上传。Markdown 中的远程图片和原始 HTML 不直接加载。
- 选择助手回复中的文字后点“转到生图”，或打开视觉策划提供的生图草稿。也可直接进入生图。转入草稿时不请求图片服务。
- Nano Banana 3 使用比例和分辨率。GPT Image 使用像素尺寸和质量。参考图支持拖动或左右键排序。生成一次提交一张，确认后才发送。界面仅在已知官方模型和规格下显示图片输出费示例，其他费用与实际用量以服务商账单为准。
- 在创作记录中选择版本，保存原图、拖动对比分隔线、用作参考或载入参数。不同画幅按原图比例显示。“带回对话”只把图片放入来源话题的输入框。
- 手动重试可能再次计费。取消会中止本地接收，云端可能已处理请求。切页不重发，重启后未完成的请求标为中断。删除记录前会检查其他对话、草稿和作品是否仍引用相应图片。

## 数据与边界

使用主窗口通用标题栏、控件、字体和卡片圆角。正常模式、亚克力和液态玻璃均随应用深浅主题变化。长对话按可视区域渲染，向上翻阅时停止跟随新回复。

主进程仅接受来自主窗口顶层文档的白名单 IPC。页面不持有已保存的密钥，不接触数据库路径。新密钥由 Electron 系统安全存储加密后写入专用数据库。系统无法提供保护时，密钥只在本次会话中保存。普通话题、提示词、生成记录及图片保存在本机，未进行整库加密。

- `userData/ai-workbench/creative.sqlite3` 保存独立话题、消息、服务、凭证密文、作品和文件元数据。Rust 使用独立的 `creative_migrations/001_create_workbench.sql` 迁移与数据库标识，拒绝打开其他业务库。
- `userData/ai-workbench/art/` 保存原图与缩略图。只从工作台已登记的文件标识读取数据。图片接口返回 URL 时只接受同源地址及指定的官方存储域名，禁止跟随重定向或把鉴权头发给下载地址。
- 不导入旧 AI 数据，不依赖旧表、旧接口、旧密钥或旧同步机制。不启动 ComfyUI、Python、独立站点或本地推理进程。当前功能只在桌面端提供。

## 开发验证

从旧构建切换时，先更新原生核心，确保 `@guyantools/core` 导出 `JsCreativeStore` 和 `inspectCreativeImage`，然后重新启动桌面进程。仓库根目录使用固定版本 pnpm。

```sh
pnpm --dir multi_platform_core run build
cargo test --manifest-path multi_platform_core/Cargo.toml --locked --lib creative::
pnpm --dir desktop exec vitest run --config vite.main.config.mts src/main/ai-workbench
pnpm --dir desktop exec vitest run --config vite.renderer.config.mts src/windows/main/pages/AiWorkbench src/windows/main/page_management.test.ts src/windows/main/route_tab_sync.test.ts
pnpm run typecheck
```

单元测试使用虚构凭证和协议样本。窗口联调应在独立用户目录下检查空库、已有无关数据库、切页恢复、取消、限流、图片回传、六种外观和密钥不回显。真实服务的账号权限、费用和生成质量需单独验证。
