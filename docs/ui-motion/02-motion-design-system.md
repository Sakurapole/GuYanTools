# 动效规则

高频工具操作先显示可识别的状态变化，允许下一次操作立即覆盖目标。输入、键盘焦点、选中值和事件不等待动画。弹出从触发边开始，返回时沿原方向收束。进入时先确立遮罩和面板层级，内容跟随面板，不为每个字段再加延迟。按下压缩视觉内部，避免改变可点击范围。

| 变量或时序 | 默认 | 使用位置与理由 |
|---|---|---|
| `--gt-motion-press` | 90ms | 新增。按压、勾选起笔、波形更新，允许短促反馈。90ms 是设计初值，尚无用户偏好结论 |
| `--gt-motion-fast` | 140ms | 沿用。开关、圆点与提示出现，单次位移短 |
| `--gt-motion-normal` | 180ms | 沿用。跨项指示器、可折叠内容和数据位置变化 |
| `--gt-motion-ease` | ease | 沿用。颜色、透明度和原有浮层兼容 |
| `--gt-motion-settle` | cubic-bezier(.2,.8,.2,1) | 新增。快速起步、单调靠近终点。对比见实验记录 |
| 局部参数 | 220ms / 480ms | 延续面板进入，完成粒子仅在明确成功时播放一次 |

源文件在 `packages/ui-core/tokens/tokens.json`，使用 `pnpm run tokens:generate` 同步 Web 与原生共享 token。新组件引入 `src/styles/motion.css`。支持覆盖的组件可用 `--gt-motion-duration`（如 240ms）、`--gt-motion-curve`（单条 timing function）、`--gt-motion-accent`。物理长度保留局部变量。滑块和拖动目标采用直接映射，不为每帧叠加惯性。默认 delay 和 stagger 为 0。实验中的回弹为贝塞尔近似，不承诺真实弹簧仿真。

## 中断与降级

- 连续操作使用 CSS transition 的当前值。FLIP 在取消上一段前采集可见矩形，DOM 更新后批量读终点并用 WAAPI 做反向补偿。元素必须有稳定唯一键。共享布局的目标节点留给 FLIP 使用 transform，业务缩放放入内部节点。
- 数字从当前显示值重新插值。持续波纹、光标、骨架与连接脉冲由 IntersectionObserver 和页面可见性暂停，卸载释放观察器。短时关键帧交给 CSS 生命周期。计时交互取消时清理计时器，长按确认时长独立于视觉偏好。
- `prefers-reduced-motion: reduce` 下新增组件直接切至终态，保持焦点、文字、数值、真实等待时间与方向键功能。`data-reduced-motion` 可单独关闭新组件的视觉过渡。系统偏好更改时 CSS 立即生效，JS 插值在下一次启动时读取偏好。
- 复杂动画优先 transform、opacity。颜色与阴影可能触发重绘，SVG 路径和 dashoffset 仅用于小图形。可展开卡片用 grid 过渡会触发布局，避免长列表同时展开。错误与离线状态同时提供文字或符号。
