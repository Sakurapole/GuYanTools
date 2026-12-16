# GuYanTools 桌面组件动效

从桌面组件库的「动态交互」分组试用 20 个新组件。数字、阶段、进度、波形、共享布局、输出与完成反馈的示例有「切换状态」按钮。其他示例可通过控件本身、属性或事件面板操作。

从仓库根目录执行下列命令，在 Storybook 选择 **Motion / 动态交互 → 动效实验台**。先点同步播放，再用中途反向和慢放观察路径。切换主题后可继续试用同组的 20 个独立示例。

```powershell
pnpm run build:ui-core
pnpm run storybook
```

| 文档 | 内容 |
|---|---|
| [审查基线](01-motion-audit.md) | 分母、状态、关键链路 |
| [设计规则](02-motion-design-system.md) | 节奏、方向、降级、中断 |
| [40 项改进设计](03-existing-component-improvements.md) | 现状、分镜、风险、验收、落地范围 |
| [20 个新增组件](04-new-motion-components.md) | 场景、接口、键盘和约束 |
| [原型对比](05-prototype-experiments.md) | 曲线与布局实验 |
| [实施顺序](06-implementation-plan.md) | 已做、后续、偏好决策 |
| [验证记录](07-verification-report.md) | 命令、环境、实测数据、限制 |
| [共享组件 API](../desktop/UI_COMPONENT_API.md) | 由 TSX 与样式契约生成的 60 个组件接口 |
