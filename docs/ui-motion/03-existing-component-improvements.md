# 原有 40 个组件的动效改进表

「测」表示本次改动有 Electron 几何或时序观测。「改」表示已调整实现并跑过组件库测试，仍需按末列逐项做视觉验收。「建议」表示待原型验证。「静」表示保留静态，避免父子重复运动。P0 优先检查输入正确性与空间定位，P1 改善状态连续性，P2 强调可读性。每行链接到对应目录，逻辑、样式分别在同名 `.tsx`、`.css`。浮层还需参照 [共享样式](../../packages/ui-core/src/styles/overlay-layer.css)。

表中所有候选位移、形变和淡入在减少动效下直接切换至终态。拖动仍需一一跟随。未单列曲线的运动使用 settle，颜色使用 ease。位移优先 CSS transform，透明度用 opacity，所有读写布局的方案在大列表和缩放窗口下另测。表内时间为设计参数，实测时间另见实验记录。

| 组件 | 优先级与进度 | 当前反馈与问题 | 触发、过程与目标 | 中断、风险与验收 |
|---|---|---|---|---|
| [gt-button](../../packages/ui-core/src/components/gt-button/) |P0 改|hover 上移、active 归位，短按内容反馈弱|按下 base 1→.97→1，90ms CSS scale|释放反向，禁用无缩放。检查宿主尺寸和键盘焦点不变|
| [gt-icon-button](../../packages/ui-core/src/components/gt-icon-button/) |P0 改|图标和标签共存，整体压缩会影响文字|按下 icon 插槽缩至 .9 再复位，90ms|空标签和带标签各连击，检查 SVG 中心与标签位置|
| [gt-link](../../packages/ui-core/src/components/gt-link/) |P1 改|原悬停仅换色，难区分正文|悬停或键盘聚焦让下划线由透明显色，140ms|移出即反转，检查行高不变且焦点环可见|
| [gt-input](../../packages/ui-core/src/components/gt-input/) |P0 建议|已有焦点阴影，频繁输入不宜重复触发|仅在焦点边界改变时 180ms 切换内描边，字符直接出现|切换只读或失焦立即终止，中文输入法候选期间光标稳定|
| [gt-textarea](../../packages/ui-core/src/components/gt-textarea/) |P0 改|边框和阴影原有过渡，缺少降级|进入编辑过渡 180ms，减少动效时直接显示终色|连续拖动 resize 角不加惯性，验证文本换行与焦点|
| [gt-suggest-input](../../packages/ui-core/src/components/gt-suggest-input/) |P0 建议|失焦延迟与建议列表更新容易交错|第一次有结果时 90ms 淡入，方向键使高亮条 90ms 追踪，文字即时|空结果和失焦取消旧高亮，快速输入后回车只选当前项|
| [gt-file-input](../../packages/ui-core/src/components/gt-file-input/) |P1 建议|文件选择返回后目标变化不明显|仅成功选取时文件名由下方 2px 归位，140ms|取消系统选择器保持原状，多选只播一次且数量完整|
| [gt-field](../../packages/ui-core/src/components/gt-field/) |P1 改|校验文案直接插入，错误来源不易追踪|新错误文本从左侧 4px 和 .3 不透明度归位，140ms|纠正立即移除，验证错误 slot 与内置文案互斥，无整行震动|
| [gt-checkbox](../../packages/ui-core/src/components/gt-checkbox/) |P0 改|原勾号强回弹，半选与选中难区分|SVG 勾路径归一为 1，90ms 起笔、180ms 画完，半选实线|反选移除路径，测试半选→全选→空与两种尺寸|
| [gt-radio](../../packages/ui-core/src/components/gt-radio/) |P0 改|原中心点强回弹，密集切换易跳动|选中点从 .5 到 1，140ms 单调缓出|反选收缩，减弱模式无悬停放大，验证焦点与互斥值|
| [gt-switch](../../packages/ui-core/src/components/gt-switch/) |P0 测|原 14/18px 位移，需控制越界|按住垂直压至 .9，90ms，释放后沿轨道 140ms 落位|反向从当前点继续，测 md 行程 18px，禁用无反馈|
| [gt-range](../../packages/ui-core/src/components/gt-range/) |P0 改|拖动时滑块缺少抓取提示|按住滑块视觉放大到 1.12，90ms，数值直接追随|松开复位，检查端点值和命中区，桌面 Chromium 实现|
| [gt-slider-field](../../packages/ui-core/src/components/gt-slider-field/) |P1 建议|拖动时数值宽度变化会扰动标签|滑块零延时，数值等宽占位，松开后 90ms 淡回常色|连续输入合并末值，测跨 99→100 时轨道不移动|
| [gt-select](../../packages/ui-core/src/components/gt-select/) |P0 建议|已有四种浮层动画，关闭有定时器|空间足够时 180ms slideScale，短列表用 160ms fade，按翻转边调整原点|关闭中重开撤销旧计时器，滚动与 Esc 后无残留面板|
| [gt-transfer-box](../../packages/ui-core/src/components/gt-transfer-box/) |P1 改|双栏项已有颜色过渡，批量传输可能产生噪声|保留局部边框与背景反馈，减少动效下即时。后续仅最后目标行 140ms 显色|多选一次提交，反向移回后检查两栏唯一键与焦点|
| [gt-color-picker](../../packages/ui-core/src/components/gt-color-picker/) |P1 建议|色块已有过渡，拖动取色需精准|取色位置和颜色即时，释放后取色环 1.12→1，90ms|新拖动接管，透明色与清空不显示旧取色点|
| [gt-font-picker](../../packages/ui-core/src/components/gt-font-picker/) |P1 建议|字体预览会改变文本度量|固定预览行高，只让预览内容 140ms 交叉淡化，搜索框保持原字体|快速输入只保留最后选择，测长中英文字体名与滚动位置|
| [gt-date-picker](../../packages/ui-core/src/components/gt-date-picker/) |P1 建议|面板有上下进入，月份变化方向不明显|前后月网格沿相反方向移动 8px 到原位，140ms，标题先更新|连翻覆盖旧月，验证跨年、禁用日期和焦点|
| [gt-time-picker](../../packages/ui-core/src/components/gt-time-picker/) |P1 建议|分钟步长变化后选中位置需可追踪|时分文本直接变化，选中色带 90ms 跟随，不滚动整页|跨小时回绕直接定位，测 5 分钟步长与边界|
| [gt-date-time-picker](../../packages/ui-core/src/components/gt-date-time-picker/) |P1 建议|组合输入可能重复播放两个面板动画|日期确认后将焦点线在 140ms 内转给时间部分，仅公共容器入场|Esc 取消后无过期焦点移动，单日期模式跳过转场|
| [gt-tabs](../../packages/ui-core/src/components/gt-tabs/) |P0 测|旧指示器动画同时改变 width 和位置|line 以标签栏全宽为基准，用 translate3d 和 scaleX 在 180ms 内对齐选中标签。segmented 保留宽度过渡与圆角|快速反向和变宽标签落位误差小于 1px，跳过禁用项。分数缩放下检查蓝条实际绘制的左右边缘|
| [gt-menu](../../packages/ui-core/src/components/gt-menu/) |P0 建议|定位后面板可能在边缘翻转|先算最终锚点，再从相应方向偏移 3px、透明至可见，120ms|重定位更新坐标不重复进入，右下角打开后首帧可点|
| [gt-menu-item](../../packages/ui-core/src/components/gt-menu-item/) |P0 改|原背景与颜色 150ms，快速滑过有残影风险|保留局部色彩过渡，减少动效时直接高亮，危险项保持图标与文案|划过十项后只留当前项，禁用不触发|
| [gt-menu-divider](../../packages/ui-core/src/components/gt-menu-divider/) |P2 静|分隔线不承载独立状态|0ms，随菜单整体显示，固定线宽|滚动与重新定位时无单独闪烁，测两侧行距|
| [gt-toolbar](../../packages/ui-core/src/components/gt-toolbar/) |P2 静|密度与换行会改变整行位置|布局直接重排，子按钮独立反馈，工具栏无入场波次|调整窗口宽度时焦点保留，无额外测量循环|
| [gt-dialog](../../packages/ui-core/src/components/gt-dialog/) |P0 建议|遮罩 180ms、面板 220ms，关闭即移除|维持先遮罩后面板的视觉顺序，退出尝试 120ms 仅淡化|Esc 和遮罩点击只关闭一次，重开取消回收，验证焦点归还|
| [gt-drawer](../../packages/ui-core/src/components/gt-drawer/) |P0 建议|双向抽屉 220ms，退出有 animationend 与 260ms 兜底|保留实际左右方向，尝试同一时间线反播，遮罩与面板同步|快速重开避免跳回起点，后台窗口也清理，检查 after-close 次数|
| [gt-popup-surface](../../packages/ui-core/src/components/gt-popup-surface/) |P0 建议|dialog、drawer、floating 共用门户，重复进场风险|容器只选一种时序，floating 120ms 透明过渡，其他沿用对应面板|placement 改变无需重建焦点，检查 body 浮层不被裁切|
| [gt-tooltip](../../packages/ui-core/src/components/gt-tooltip/) |P1 建议|显示已有 delay，掠过触发器易产生过期提示|延迟结束后沿锚点法向 2px 归位，90ms，隐藏即时|离开、禁用或换锚点取消等待，连续经过按钮无残影|
| [gt-card](../../packages/ui-core/src/components/gt-card/) |P1 改|交互卡片上移 1px，静态卡片无需运动|仅交互态沿用 180ms 阴影与上移，减少动效取消位移|移出反向，验证静态卡片和卡内表单不漂移|
| [gt-panel-header](../../packages/ui-core/src/components/gt-panel-header/) |P2 静|标题承担空间定位，跟随异步数据变化有跳动风险|标题与操作区 0ms，状态变化由旁边独立图标表达|标题变长时右侧动作可点，键盘焦点位置稳定|
| [gt-setting-row](../../packages/ui-core/src/components/gt-setting-row/) |P2 静|整行与行内控件同时反馈会重复|行壳 0ms，开关或选择器单独响应，说明文本保留|切换设置时相邻行无位移，禁用说明可读|
| [gt-disclosure](../../packages/ui-core/src/components/gt-disclosure/) |P1 改|已有箭头旋转，内容突然出现|展开正文从上方 3px 淡入 140ms，箭头保持原方向|关闭立即 hidden，反复操作没有残留可聚焦内容|
| [gt-empty-state](../../packages/ui-core/src/components/gt-empty-state/) |P2 建议|从加载切换至空结果易过早闪现|仅最终确认为空时图标和说明一次性 140ms 同步淡入|新数据到达立即让位，快速请求不循环播空态|
| [gt-state-card](../../packages/ui-core/src/components/gt-state-card/) |P1 建议|加载、失败与空态同一容器，转换需要明确|保留容器，状态符号 140ms 交叉淡化，文字即时，成功停止循环|失败后重试中断旧图标，检查错误说明和重试按钮|
| [gt-file-icon](../../packages/ui-core/src/components/gt-file-icon/) |P2 静|文件列表密集，逐个动画干扰扫描|文件类型和文件夹图标 0ms，传输反馈留给外部进度环|跨目录复用时无上一项图标或异步残影|
| [gt-tag-chip](../../packages/ui-core/src/components/gt-tag-chip/) |P1 建议|删除按钮有过渡，移除后相邻标签跳位|删除立即提交，由稳定键容器 FLIP 180ms 补偿相邻项|连续删除重新测量，焦点移至邻项，跨行不飞出容器|
| [gt-tree](../../packages/ui-core/src/components/gt-tree/) |P1 建议|递归节点数量大，整体高度过渡有布局压力|只对新增可见分支 140ms 淡入，折叠立即回收，保持滚动锚点|连续折叠不生成逐节点定时器，测 500 节点与键盘展开|
| [gt-tree-node-item](../../packages/ui-core/src/components/gt-tree-node-item/) |P1 建议|行背景与拖放标记共存，易混淆位置|箭头已有旋转，拖放插入线从左向右 90ms 显示，父节点目标用框|离开和取消立即清理，测上方、内部、下方三个区域|
| [gt-scrollbar](../../packages/ui-core/src/components/gt-scrollbar/) |P0 测|滚动停止 500ms 后移除状态，原淡出 180ms|轨道 140ms 淡入淡出，平滑滚轮保留 180ms，首帧进度下限为 0|再次滚动重置延时，测焦点留在输入框时最终透明且视口等宽|
