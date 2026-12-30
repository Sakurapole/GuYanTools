# 桌面组件重构计划

2026-12-23 · [需求与验收标准](../specs/2026-12-21-desktop-widgets.md) · [验证记录](../verification/2026-12-23-desktop-widgets.md)

## 独立选型

先从 Windows 桌面合成、中文输入、指针反馈、滚动与空闲负载比较两套框架。仓库已有后端的数量和历史截图不参与评分。

| 判断项 | Slint | GPUI |
| --- | --- | --- |
| 常驻桌面 | [软件窗口](https://docs.rs/slint/latest/slint/platform/software_renderer/struct.MinimalSoftwareWindow.html)可在需要重绘时输出像素并接收输入，适合把小面积内容交给 Windows 分层窗口 | [窗口选项](https://docs.rs/gpui/latest/gpui/struct.WindowOptions.html)包含背景、显示器、焦点和窗口类型。桌面层仍需要 Win32 窗口的层级、透明命中和 Explorer 生命周期集成 |
| 设置与动态反馈 | [标准控件](https://docs.slint.dev/latest/docs/slint/reference/std-widgets/overview/)含文本输入、下拉、滚动和列表。[状态过渡](https://docs.slint.dev/latest/docs/slint/reference/language/states-and-transitions/)支持分别定义进入与离开动效 | [官方示例](https://gpui.rs/)展示 Rust 元素树、Flex 布局、焦点和动作。适合复杂自绘与高频交互。需要选用或编写完整表单控件，验证 Web 端尺寸、状态和键盘契约 |
| 性能验证 | 需要测量 CPU 合成成本、重绘范围、图标内存和休眠状态 | GPU 管线更适合大面积连续绘图。官网的帧目标不能当作此应用实测。仍要评估透明多窗口与低功耗帧间隔 |

**采用 Slint + Rust。** 设置使用 winit 窗口。桌面卡片需要明确控制透明像素与点按区域，选择 Slint 软件适配器输出预乘像素，由 [UpdateLayeredWindow](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-updatelayeredwindow) 合成。两者都没有承诺 Explorer 内部窗口结构稳定。避免在弹窗创建后跨进程 [SetParent](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setparent) 引起样式和 DPI 歧义。锁定的 Slint 1.19.1 通过实验性已有窗口构造器绑定卡片，升级时须重新验证。未运行 GPUI 对照基准，不比较两套框架的性能排名。

## 基线与设计

原路径会在空布局拒绝独立资源卡和便签，添加首盒未直接扫描，滚轮进入已移除的分页分支。桌面父窗口选择与坐标系不一致。旧测试仅识别顶层设置窗口。预览析构也可能清理真实桌面菜单。分别验证模型、桌面合成、输入及宿主生命周期。

分层子窗口的试验版本在 Windows 11 动态壁纸环境中能接收命中，桌面却没有卡片像素。使用包含分层窗口的 GDI 捕获和 DXGI 桌面复制独立复现后，改用由 Explorer 拥有的非置顶分层窗口。将桌面像素纳入回归验收。

设置采用左侧导航、固定状态行和可滚动的右侧工作区。中文使用 Microsoft YaHei UI。浅色界面用雪白 #ffffff、雾灰 #f7fafe、深青 #142e46、交互青 #087b92，卡片强调色 #80e7dc，暗色使用宿主主题令牌。复用 Web 组件的按压、焦点、禁用和减少动效语义。空布局优先展示分类后的示意与真实入口，已有内容使用同一份卡片视图预览。避免空白属性编辑器和重复说明。

```text
导航    我的桌面                         刷新
        新建收纳盒   映射文件夹   资源   便签
        空布局 → 按类型整理，或自选第一张卡
        已创建 → 选择组件  │ 实时预览、名称和行为
        状态与操作反馈                   刷新方式
```

## 实施顺序

- [x] F1–F3 拆出 Windows 卡片表面，按可见桌面视图查找所有者，创建非激活的分层顶级窗口，使用物理屏幕坐标，处理透明、缩放、重建、输入和释放。
- [x] F2、F4–F6 修正空布局、第一张卡、规则预设、拖放与批量手动归属、映射与监视生命周期，保留无覆盖移动与撤销事务。
- [x] F1、F8、F10 接管 Explorer 桌面图标层，读取原始项目身份、坐标、图标尺寸和系统字体，隐藏 Explorer 原生图标并在透明桌面层绘制。退出时恢复 Explorer 原始状态。
- [ ] 在不更改文件路径和属性的前提下验证逐项隐藏和原位恢复，覆盖 Explorer 刷新、重启和多显示器。当前系统的活动桌面视图未提供可用的逐项移除接口。
- [x] F4、F5、F7、F9 完成设置中心、滚动网格、主题、交互过渡及数据卡视图，检查动效中间帧和减少动态效果。

## 模块与关键决策

- `src/surface.rs` 负责选择承载图标视图的 Progman 或 WorkerW，将卡片放在该窗口上方、普通窗口下方，使用屏幕物理坐标监测窗口销毁、次序与工作区变化。子模块分别处理预乘 BGRA 输出、鼠标输入和 OLE 文件列表。原生层不会把指向插件内存的消息交给 Explorer。
- `src/window.rs` 管理进场、折叠和悬停状态。Slint 负责按钮、标签、开关、确认框、菜单与文字。过渡只在实际改变的属性上生效。透明度由背景色统一插值，避免同一动画的目标值每帧重置。
- `src/organizer.rs` 决定虚拟归属，`src/controller/assignment.rs` 暂存选择。新文件拖入后按最新扫描核对来源。映射目录共享规则匹配函数，独立维护导航和视图。磁盘事务与撤销保留在 `src/transfer.rs`。
- 个人与公共桌面分别监控。桌面覆盖层按 Explorer 的 Shell 身份匹配文件项目，公共桌面同名项目保留独立归属。虚拟 Shell 项目保留原始 PIDL 身份并可打开原生关联程序。
- `src/desktop_menu.rs` 通过同一会话的具名事件传递三个固定命令。`src/controller/desktop.rs` 隔离普通显隐、图标联动和关闭。使用 [IAccessible::accHitTest](https://learn.microsoft.com/en-us/windows/win32/api/oleacc/nf-oleacc-iaccessible-acchittest) 判断桌面列表自身，遇到无法确认的结果放弃此次操作。
- 宿主根据 `desktop-widget` 角色和 `alwaysOnTop` 区分桌面层与浮窗，关闭桌面层时短暂保留受鉴权的存储写入、删除和热键解绑通道。命令入队确认后等待实际进程退出，超时再终止。业务行为与系统图标恢复保留在插件。
- 新卡片沿用 `Kind`、`Card` 和 `CardBody`。以 `resources.rs`、`Controller::sample` 与 `ResourceFace` 为例，数据源按可见性启动和暂停。联网或更换壁纸没有随本次改造获得授权。

## 验证顺序

- [x] Rust 测试、格式、Clippy。临时目录验证预览、移动和撤销。
- [x] 设置、卡片、弹窗在明暗主题、窄窗口和空态的渲染及指针测试。
- [x] 实际 Windows 桌面窗口、负坐标、输入、显隐、资源释放与独立预览隔离。桌面回归测试同时比较实际合成的屏幕像素和预期卡片像素。
- [x] 发布版构建、清单校验及桌面宿主注册、命令、关闭和重启。单独记录未覆盖环境。
