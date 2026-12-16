# 审查基线

变更前 `packages/ui-core/src/components` 有 40 个独立 `@Component` 标签。按标签计数，排除 Vue 包装、React 代理、重复示例及插件专有元素。设计表逐一覆盖 40/40，门槛为 36。新增 20 个单独计数。15 个原有组件改动了实现或样式，其余保留行为并记录建议。

从 `@Prop`、`@State`、原生控件与 slot 出发核对输入来源，随后检查 TSX 事件、组件 CSS、`src/utils/overlay-controller.ts` 与 `src/styles/overlay-layer.css`。桌面 `ComponentLibraryPreview.vue` 通过原生元素、Vue 代理、React 代理挂载同一内核。控件内部用 Shadow DOM，移到 body 的面板需检查实际 portal，宿主 `::part` 覆盖不到那里。

| 状态组 | 现有实现与风险 | 审查重点 |
|---|---|---|
| 待机 → 悬停 → 按压 → 释放/取消 | button 上移 1px，icon-button 有多种形态。快速划过会连续触发 | 热区、图标墨迹、焦点、禁用 |
| 未选 → 半选/选中 → 反选 | checkbox 原有 180ms 强回弹，radio 点缩放，switch 14/18px 行程 | 半选线条、端点、快速反向 |
| 空闲 → 编辑 → 校验 → 纠正 | input 有焦点过渡，field 错误按条件插入 | 输入法、光标、错误可读性 |
| 触发 → 定位 → 展示 → 退出 | drawer 监听 animationend 并有 260ms 清理兜底，dialog 直接回收，select 有四个动画变体 | 边缘翻转、Esc、关闭重开、焦点归还 |
| 选择 → 重排 → 落位 | tabs 测量后更新位置与宽度，tree 递归渲染 | 可变宽度、禁用项、稳定键、频繁布局 |
| 滚动 → 静止 | scrollbar 在最后一次滚动 500ms 后撤销滚动态，平滑滚轮约 180ms | 不抢内层滚动，不因输入焦点常驻 |
| 任务开始 → 数据更新 → 完成/失败 | 原组件缺少共享的波形、进度环、短时完成反馈 | 真实进度与插值分离，重复触发、释放 |

以上基线来自源码与指定的实测样本。具体场景的验证范围见验证记录。
