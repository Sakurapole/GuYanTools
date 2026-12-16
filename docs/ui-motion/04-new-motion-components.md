# 20 个新增组件

每个名称链接至生成的 API 表，包含 Props、Events、Methods、Slots、Parts 与变量。源代码位于 `packages/ui-core/src/components/gt-名称/`。示例使用 `packages/ui-storybook/src/stories/Motion.stories.ts`，业务通过属性赋值传数组，使用稳定唯一 id 并替换数组以触发更新。

只读状态由外部数据驱动，不额外创建键盘停靠点。普通状态切换使用默认时序，减少动效、主题和释放规则见 [动效规则](02-motion-design-system.md)。所有新组件在 Electron 注册、两种动效偏好与桌面预览挂载检查中均被覆盖，具体断言见回归脚本。

| API | 场景 | 触发与时间轴 | 操作和验收边界 |
|---|---|---|---|
| [gt-morph-icon](../desktop/UI_COMPONENT_API.md#gt-morph-icon) |播放、暂停、勾、关闭、添加|shape 更新时两条等节点 SVG 路径在 180ms 内变形。label 为空时仅作装饰|置于有名称的按钮内，由按钮处理键盘。快速切换保留两条路径，减弱时直接换图|
| [gt-animated-number](../desktop/UI_COMPONENT_API.md#gt-animated-number) |FTP 吞吐量|value 从当前显示值插至新值，默认 180ms，precision 0–10 加 suffix|读屏只读目标，连续更新取消上一帧，卸载取消 RAF。调用方为数量级变化预留位宽|
| [gt-shared-layout](../desktop/UI_COMPONENT_API.md#gt-shared-layout) |跨列工作区或相邻标签重排|子项标记 data-key，capture() 采集起点，提交布局后 play() 从反向偏移和缩放复位，默认 180ms|由调用方维护焦点，重新采集先读当前视觉位置，随后取消旧动画。只作用于本层有键后代|
| [gt-magnetic-dock](../desktop/UI_COMPONENT_API.md#gt-magnetic-dock) |快捷工具栏|指针或焦点进入后按距中心 90px 内的权重上浮至 8px、放大至 1.3，离开回落|Tab 和 Enter 可用。gt-activate 返回 id。缩放子图层，按钮命中区稳定，减弱时保留焦点|
| [gt-spotlight](../desktop/UI_COMPONENT_API.md#gt-spotlight) |工作区局部操作|指针位置写入径向渐变中心，180ms 透明度升至 .19，离开清空位置|默认 slot 放真实可聚焦内容。聚焦时居中，减少动效时不跟踪指针|
| [gt-command-palette](../desktop/UI_COMPONENT_API.md#gt-command-palette) |桌面命令检索|items 按 label 和 keywords 过滤，结果用 FLIP，选中底板以 38px 行距追踪目标|内嵌面板。方向键、Enter、Esc，输入法合成时不截获。gt-activate 返回 id，Esc 先清空再发 gt-close|
| [gt-progress-ring](../desktop/UI_COMPONENT_API.md#gt-progress-ring) |有确定进度的任务|0–100 映射 SVG 路径偏移，变更时 180ms 补间，完成和失败换文字|只读 progressbar，数值限幅，failed 优先，0→100→失败可直接复测|
| [gt-liquid-progress](../desktop/UI_COMPONENT_API.md#gt-liquid-progress) |存储容量|水位 180ms 到达百分比，波面 3s 循环，空和满移除波面|只读 progressbar。不可见时暂停，减少动效时保留静态水位和数值|
| [gt-activity-wave](../desktop/UI_COMPONENT_API.md#gt-activity-wave) |音频和采样强度|接收最新 128 个归一值，柱高以 90ms 线性更新|只读图像，名称含最新强度。输入为空和越界时安全显示，不读取麦克风|
| [gt-stream-text](../desktop/UI_COMPONENT_API.md#gt-stream-text) |AI 输出或日志|外部追加 text，streaming 时显示 1.2s 明暗光标，结束撤去|可聚焦滚动。距底部超过阈值时暂停跟随，回底恢复。文字以文本节点输出，不解析 HTML|
| [gt-skeleton-morph](../desktop/UI_COMPONENT_API.md#gt-skeleton-morph) |异步区域交接|loading 时默认插槽 inert，占位 1–12 行，1.6s 扫光，完成时 180ms 交接内容|未就绪内容不进入 Tab 顺序。减弱时静态占位，短请求由调用方决定是否显示|
| [gt-reorder-list](../desktop/UI_COMPONENT_API.md#gt-reorder-list) |待办优先级调整|拖动到目标行或按键移动，释放提交新数组后 FLIP 180ms 复位|手柄上下键、单独移动按钮均可。gt-reorder 含 id、from、to、order。验证边界、焦点和原数组不变|
| [gt-expandable-card](../desktop/UI_COMPONENT_API.md#gt-expandable-card) |文件摘要和详情|标题按钮切换 expanded，网格 0fr ↔ 1fr、正文显隐、箭头 90°，180ms|Enter 或空格触发 gt-expanded-change。折叠后正文 inert，展开后可 Tab 到内部控件|
| [gt-radial-menu](../desktop/UI_COMPONENT_API.md#gt-radial-menu) |内嵌方向工具组|open 时工具从中心沿 94px 半径展开，180ms，超过九项改为网格|方向键绕行，Esc 收起，选中后归还触发焦点并发送 gt-activate。保留布局占位，不跨容器弹出|
| [gt-toast-stack](../desktop/UI_COMPONENT_API.md#gt-toast-stack) |工作区通知队列|调用方在首部加入消息，最多露三层，展开或移除后 FLIP 重排|原生按钮触发展开、撤销和关闭。gt-dismiss 区分 undo，撤销业务由调用方处理。无自动过期定时器|
| [gt-action-confirm](../desktop/UI_COMPONENT_API.md#gt-action-confirm) |需要明确意图的归档|按下后填充 0→100%，holdMs 默认 900，最小 300。完成一次发 gt-confirm|主指针、Enter、空格可用。松开、移出、失焦、Esc、禁用和卸载取消。减弱时仍保留计时和提示文字|
| [gt-animated-timeline](../desktop/UI_COMPONENT_API.md#gt-animated-timeline) |批处理步骤|current 为零基索引，之前的点变勾，连线填充 180ms，回退反向，失败显示 !|只读有序列表。aria-current 标记当前步骤，current 等于长度时全完成|
| [gt-compare-slider](../desktop/UI_COMPONENT_API.md#gt-compare-slider) |图像处理前后对比|before 与 after 两个槽，range 直接控制裁切百分比，分界线对齐真实位置|方向键或拖动触发 gt-change，减少动效下仍精准跟随。输入图像由调用方提供替代文字|
| [gt-status-beacon](../desktop/UI_COMPONENT_API.md#gt-status-beacon) |SSH 和同步服务状态|connecting 每 1.35s 扩散一圈，online、offline、error 停止并换文案|role=status，支持 label 替换。不可见暂停，减少动效下只留点和文字|
| [gt-completion-burst](../desktop/UI_COMPONENT_API.md#gt-completion-burst) |明确完成一组任务|由调用方调用 celebrate()，默认 16 个粒子沿径向散开 480ms，最多 48 个，重播替换旧节点|默认插槽容纳操作按钮，不拦截点击。减少动效下只更新状态文字，卸载清空周期|

## 集成要点

```ts
// 已注册并挂载的元素，items 属于 DOM property。
const list = document.querySelector('gt-reorder-list')!;
list.items = [{ id: 'notes', label: '笔记' }, { id: 'files', label: '文件' }];
list.addEventListener('gt-reorder', ({ detail }) => console.log(detail.order));

const layout = document.querySelector('gt-shared-layout')!;
await layout.capture();
layout.classList.toggle('compact'); // 业务样式改变 data-key 子项位置
// Vue 使用响应式数据重排时，在这里等待 nextTick()。
await layout.play();
```

命令面板、通知栈和环形菜单均为内嵌内容。需要窗口浮层时使用现有 `gt-dialog` 或 `gt-popup-surface` 提供 body 级门户、定位与关闭行为。确认组件只报告交互完成。命令、撤销和传输依旧经过调用方已有的权限和生命周期机制。
