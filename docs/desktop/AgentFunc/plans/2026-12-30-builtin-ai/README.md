# GuYanTools 内置 AI 对话与在线生图选型

2026 年 12 月 30 日 · 技术调研与交互设计 · 待评审

**推荐用 DeepChat 的 Vue 对话组件改造主界面，用 GPT Image Playground 的 TypeScript 图像逻辑接两家在线 API，用 Banacanvas 的 Vue 参数面板降低界面迁移成本。** Cherry Studio 提供交互参照。三处代码来源分工明确，只维护一个内置页面、一套新服务和一份新数据。

## 1. 从一条回复到一张图

使用场景是为《雾湖来信》设计封面。用户在“视觉策划”助手下描述意境，选中回复中的一段文字，点“打开生图”。界面只带入选中的文字和确认过的参考图。此时没有网络请求。用户可以更换图像模型，确认构图、费用、要上传的内容和接收方，再点击生成。

![GuYanTools 对话设计稿，左侧显示话题，正文提供可编辑生图草稿](chat.webp)

生图也能独立进入。左侧调整参数，中间查看大图，下方挑选历史版本。点“用作参考”可以继续改，点“带回对话”只把图片引用放回原话题。是否把图片发给另一个模型，由用户另行决定。

![GuYanTools 生图设计稿，左侧为模型、描述与参考图，右侧预览和历史](studio.webp)

对比前后版本时，拖动分隔线看差异。每个版本记录来源、提示词、参考图顺序、服务、实际模型和参数。重新载入能还原设置，不能保证随机生成结果逐像素相同。

![GuYanTools 深色对比设计稿](contrast.webp)

以上是离线交互样稿的截图。插画为本地绘制的示例，模型名称与参数用于说明界面行为，未进行付费生成。产品原图和出处见第 2 节链接及配套 PDF。

## 2. 六个开源项目如何取舍

按对话体验、在线 API 覆盖、迁入 Vue 的成本、额外服务与许可五项判断。下表链接固定到调研时的源码快照。版本号取自包清单，快照不等同于正式发布版本。

| 项目 | 许可与技术栈 | 适用部分 | 取舍 |
| --- | --- | --- | --- |
| [DeepChat](https://github.com/ThinkInAIXYZ/deepchat/tree/629765e1cccde117b55fd379561cefb105c99c61) | Apache-2.0 · Electron、Vue 3、Pinia 3 | 消息列表、长对话滚动、草稿和输入交互 | **对话代码首选**。只移植渲染层选中模块，切掉独立应用壳、Agent、终端与远程控制。 |
| [Cherry Studio](https://github.com/CherryHQ/cherry-studio/tree/5f10d696264444a4bca52bd3e9e42106e5dcb841) | AGPL-3.0 · Electron、React | 助手、话题、模型管理、绘图入口 | **体验参照**。社区版允许按 AGPL 条款商用。考虑当前 MIT 仓库的分发策略，本方案不引入其代码、图标或品牌资源。 |
| [ChatGPT Web 社区分支](https://github.com/chatgpt-web-dev/chatgpt-web/tree/23237f5c0e26debe44cbe97649b3f03c5d328e63) | MIT · Vue 3、Pinia、服务端和 MongoDB | Web 会话列表、提示词管理 | **备用界面来源**。完整方案包含账号、服务端历史和配额管理，单机内置版需拆除。 |
| [NextChat](https://github.com/ChatGPTNextWeb/NextChat/tree/5d91d55e008ead1ed775eb5c20afd7cd92028c5f) | MIT · Next.js、React、Zustand | 网页端轻量对话与快捷入口 | 网页交互参考。整页接入要额外处理 React 视图、路由与状态维护。 |
| [GPT Image Playground](https://github.com/CookSleep/gpt_image_playground/tree/df50ca791cf857007d083131d695111e0aa0e315) | MIT · React 19、TypeScript | 双供应商参数校验、图片结果解析、编辑历史与遮罩 | **生图逻辑首选**。抽出数据转换和测试样例，替换网络、存储和界面。 |
| [Banacanvas](https://github.com/BYJRK/Banacanvas/tree/fe0dfb7409ff95abec7dec1e7e894378154d3a9a) | MIT · Vue 3、Pinia 4 | 参考图、比例、分辨率、模型能力筛选 | **生图面板首选**。支持 Google 直连，GPT 通过网关提供。官方 OpenAI 直连由新适配器处理。 |

直接查看 [Cherry Studio 对话图](https://github.com/CherryHQ/cherry-studio/blob/5f10d696264444a4bca52bd3e9e42106e5dcb841/.github/images/readme/chat-light-en.webp)、[DeepChat 界面图](https://github.com/ThinkInAIXYZ/deepchat/blob/629765e1cccde117b55fd379561cefb105c99c61/assets/screenshots/main-light.png)、[Playground 画廊](https://github.com/CookSleep/gpt_image_playground/blob/df50ca791cf857007d083131d695111e0aa0e315/docs/images/example_pc_1.jpg)、[Playground 任务详情](https://github.com/CookSleep/gpt_image_playground/blob/df50ca791cf857007d083131d695111e0aa0e315/docs/images/example_pc_2.jpg) 和 [Banacanvas 公开演示](https://banacanvas.vercel.app/)。

**为什么不整站嵌入**　桌面端已有 Vue 3 与 Pinia 2。整套上游程序各自管理密钥、存储、窗口和请求，直接拼装会让同一张图出现两套历史与权限。建议只移植有明确收益的代码，页面延迟加载，模型调用直接连接用户配置的在线服务。首期无需 Docker、Python、ComfyUI、本地模型、GPU、独立 Web 服务或额外账号体系。

## 3. 外部源码迁移清单

| 模块 | 先验证什么 | 明确切掉什么 |
| --- | --- | --- |
| DeepChat 的 [滚动控制](https://github.com/ThinkInAIXYZ/deepchat/tree/629765e1cccde117b55fd379561cefb105c99c61/src/renderer/src/composables/chat) 与 [消息窗口](https://github.com/ThinkInAIXYZ/deepchat/tree/629765e1cccde117b55fd379561cefb105c99c61/src/renderer/src/composables/message) | 迁入 `chatScrollState.ts`、`chatScrollRequestQueue.ts`、`chatScrollOperationArbiter.ts`、`useChatScrollController.ts`。给 `useMessageWindow.ts` 和 `useMessageVirtualization.ts` 换成本地消息类型。验证回看时新内容不会抢滚动位置。 | 不移植整个 `ChatPage.vue`。此快照直接导入 10 个 Store，涉及 ACP、Spotlight、侧栏等多个领域。 |
| DeepChat 的 [消息与输入组件](https://github.com/ThinkInAIXYZ/deepchat/tree/629765e1cccde117b55fd379561cefb105c99c61/src/renderer/src/components/chat) | 裁剪 `MessageList.vue` 与消息行。提取提交、附件、草稿行为。先用宿主输入控件接入，补中文输入法、粘贴、换行和停止测试。 | `ChatInputBox.vue` 依赖 Tiptap 扩展、技能与工作区上下文。首期不整体引入。 |
| Banacanvas 的 [面板](https://github.com/BYJRK/Banacanvas/tree/fe0dfb7409ff95abec7dec1e7e894378154d3a9a/src/components) | 改造 `GenerationPanel.vue`、`ParameterPanel.vue` 与参考图排序。把模型常量改为新服务下发的有效选项，用宿主控件替换浮层和样式。 | 不迁移密钥弹窗、浏览器直连、IndexedDB 历史或整套 Pinia 4。若面板依赖过重，只移植参数联动与验证函数。 |
| Playground 的 [图像规则](https://github.com/CookSleep/gpt_image_playground/tree/df50ca791cf857007d083131d695111e0aa0e315/src/domain/image) 与 [请求处理](https://github.com/CookSleep/gpt_image_playground/tree/df50ca791cf857007d083131d695111e0aa0e315/src/providers) | 从 `capabilityRules.ts`、`openai.ts`、`google.ts` 中提取参数约束、请求组装与结果解析。迁入对应测试场景。 | 两个供应商文件分别有 10 与 11 条顶层导入。移除开发代理、浏览器画布依赖、原平台请求器、配置导入、广告与 React 状态。 |

每个迁入文件维护源仓库、提交、路径、许可证、修改摘要和测试位置。Apache-2.0 随包附许可、保留相关声明、标注修改，按适用范围保留 NOTICE。MIT 保留版权与许可文本。逐项检查嵌套依赖、字体、图标及资源条款。后续按固定版本审查差异，避免自动跟随默认分支。

## 4. 全新的数据与调用边界

**旧 AI 零复用。** 不恢复旧页面、状态管理、主进程服务、提示词、IPC、密钥配置、表、数据、同步或测试实现。不做旧数据导入、兼容读取、回填或删除。GuYanTools 只承担通用的窗口、标签、主题、控件及受控进程通信。首版假设是桌面应用内的 Web 技术页面，独立浏览器部署另行估算。

```text
内置 Vue 页面     助手与话题  ← 选定的文字、图片引用 →  生图与作品记录
                           ↕ 新共享契约 / preload 白名单
Electron 主进程   请求调度 · 上传确认 · 取消 · 用量 · 密钥保护
                    ├─ 对话适配器 → OpenAI Responses / Gemini
                    ├─ 生图适配器 → OpenAI Images / Gemini generateContent
                    └─ 新存储服务 → 独立 SQLite 文件 + 原图与缩略图目录
```

- **界面**　页面不访问 Node、数据库和供应商。密钥仅在初次设置时传入专用写入通道，后续只取脱敏标识。Markdown 禁用任意 HTML 与自动远程图片加载，外链由宿主确认。
- **主进程**　新建独立通道和服务。校验调用窗口、请求字段、附件归属与目标域名。使用系统保护的密钥存储，不可用时仅本次会话有效。自定义地址不继承其他服务的凭证。日志去除请求正文、图片、认证头与带签名链接。
- **新数据**　建议采用独立的创作数据目录和空库。助手、话题、消息、图片任务、版本、文件引用和服务配置独立建模。Rust 侧负责持久化，配套独立连续迁移、受影响的绑定、声明与测试。数据库只存引用和必要元数据。文件先写临时区，验证后落盘，再提交记录。清除图片前检查其他话题的引用。
- **生命周期**　切换标签保留状态，关闭视图释放订阅。对话停止时保留已生成段落。图像请求由主进程持有，切页不重复提交。退出时记录未确认任务，重启后只查询可恢复的任务；无远端查询能力时显示“结果未确认”，让用户决定是否再次付费。
- **零依赖验收**　用全新用户目录运行全部用例，再用带有合成旧记录的隔离目录验证新模块不查旧表、不读旧密钥、不改旧文件。检查新模块依赖图与请求记录，不使用真实用户数据。

## 5. 在线接口与费用

模型标识、展示名、协议、凭证和服务地址分开保存。实际显示的控件取模型能力、服务支持与账号可用性的交集。可手填模型 ID，避免模型列表不全导致无法使用。禁止静默改模型、改尺寸或转发到另一家。

| 目标 | 推荐请求路径 | 处理要点 |
| --- | --- | --- |
| OpenAI 对话 | `POST /v1/responses`，兼容站可选 `/v1/chat/completions` | 只给支持该协议的文本或多模态模型。处理增量、停止、失败和用量，图片模型不出现在聊天模型下拉框。 |
| Google 对话 | `POST /v1beta/models/{model}:streamGenerateContent?alt=sse` | 单独转换上下文、图片与返回事件，保留每条消息实际使用的模型。 |
| GPT Image | `POST /v1/images/generations` 与 `/v1/images/edits` | 试稿用 `gpt-image-2.6-flare`，精修用 `gpt-image-2.6-sunburst`。区分文生图与有源图编辑，使用实际支持的尺寸、画质和格式。解析 `data[].b64_json`。 |
| Nano Banana 3 | `POST /v1beta/models/gemini-nano-banana-3:generateContent` | 文本及所选参考图通过 `contents[].parts` 输入，按 `generationConfig.imageConfig` 设置比例、分辨率。遍历结果中的图片和文本，排除思考部分，只有文字或被拦截时不判成功。 |
| 兼容站 | 明确选择 OpenAI Images 或 Gemini 原生协议 | 模型别名按站点单独配置。仅有聊天兼容不代表支持图片或编辑。返回 URL 时限定可信来源、重定向、大小与 MIME，单独下载，不转发密钥。自定义异步协议按目标站文档另接。 |

首版用“选择上张结果作参考图”继续编辑，跨供应商时再次确认。后续若增加蒙版编辑，分别处理 OpenAI 的透明区域与 Google 的二值蒙版、底图角色，不承诺不同供应商的像素保留效果相同。

**输出费示例**　按 2026 年 12 月 30 日官方标准价，单位为美元。不同画质、分辨率与模型的结果不可直接横向等同。

| 示例 | 单张图片输出 | 100 张图片输出 |
| --- | ---: | ---: |
| GPT Image 2.6，1024 × 1024，low，824 个输出 token | 0.02472 | 2.472 |
| Nano Banana 3，1K | 0.0336 | 3.36 |
| Nano Banana 3，2K | 0.0504 | 5.04 |
| Nano Banana 3，8K | 0.3402 | 34.02 |

费用另计提示词、参考图、可能的思考、预览、联网工具和渠道加价。默认一张，生成前列出目标服务和预估范围。未知价格显示“价格未知”。取消只承诺本地停止接收，不保证云端停止或免单。请求超时后不自动改站或重发。密钥与模型检查不触发真实出图。

## 6. 实施顺序和验收

按一名熟悉本仓库的开发者、桌面端、两家官方直连和一种标准兼容模式粗估 **15–21 人日**。假定接口凭据可用，包含基础测试，不含审核等待、独立网站、账户同步、知识库、MCP、无限画布、批量并发和局部蒙版编辑器。第一阶段后依据真实依赖修订。

| 阶段 | 人日 | 退出条件 |
| --- | ---: | --- |
| 外部模块试移植 | 2–3 | 新空白页能运行 DeepChat 消息滚动、Banacanvas 参数切换和两种模拟图片响应解析。记录新增依赖、包体差异和许可。若某模块要求整套上游服务，缩至独立子模块再验。 |
| 对话与新数据 | 5–7 | 新建和切换助手、话题与模型，流式答复、停止、重试、恢复草稿、附件与代码块可用。长会话中回看不跳底，重启恢复新话题。 |
| 在线生图 | 5–7 | 两家分别完成文生图与参考图编辑，共四条真实链路。原图保存、版本比较、参数复用和回传可用。网关至少验证一种已声明的标准协议。 |
| 宿主与故障验证 | 3–4 | 通过新旧数据隔离、权限、回收、明暗主题、小窗口、断网、限流、取消晚到、异常重启、磁盘写入失败和打包检查。无密钥泄漏或自动重复扣费请求。 |

**当前证据**　已读取源码快照、许可证和官方接口资料，在 Banacanvas 公开页面选择 Nano Banana 3 并查看模型目录。离线样稿完成 19 项交互断言和 16 组布局检查，覆盖 360、390、820、1024、1280、1440 像素宽度。尚未将上游代码编入宿主，未使用真实密钥，未测真实生成、账单、延迟或包体增量。

## 7. 一手资料

- [OpenAI 生图指南与费用计算器](https://developers.openai.com/api/docs/guides/image-generation/) · [Flare](https://developers.openai.com/api/docs/models/gpt-image-2.6-flare) · [Sunburst](https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst) · [对话流式响应](https://developers.openai.com/api/docs/guides/streaming-responses/)
- [Google Nano Banana 3 型号、能力与定价](https://ai.google.dev/gemini-api/docs/models/gemini-nano-banana-3) · [图片生成](https://ai.google.dev/gemini-api/docs/image-generation) · [generateContent](https://ai.google.dev/api/generate-content)
- [Apache-2.0 分发条款](https://www.apache.org/licenses/LICENSE-2.0) · [MIT 许可原文](https://opensource.org/license/mit) · [AGPL-3.0 原文](https://www.gnu.org/licenses/agpl-3.0.html) · [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage)
