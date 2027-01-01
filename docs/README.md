# Documentation Index

项目中的正式 Markdown 文档已统一收拢到 `docs/` 下，并按主题拆分目录：

- `plans/`：实施方案与设计草案
- `desktop/`：Electron 桌面端相关说明
- `core/`：`multi_platform_core` 核心库文档
- `mobile/`：Flutter 移动端与资源说明
- `components/`：前端组件与图标系统文档
- `misc/`：临时草稿或未归类文档

当前目录结构：

```text
docs/
├── README.md
├── plans/
├── desktop/
├── core/
├── mobile/
├── components/
└── misc/
```

为了兼顾可发现性，少数原目录下仍保留了非常薄的 `README.md` 跳转页；正式内容以 `docs/` 中的版本为准。

## 近期开发计划

- [应用级同步中心实施计划](superpowers/plans/2026-06-15-application-sync-center-implementation-plan.md)
- [同步中心使用说明](desktop/SyncCenter/user-guide.md)
- [公网中转同步后端开发文档](plans/multi-device-sync-backend-development-plan.md)
- [桌面端设计系统契约](desktop/DESIGN_SYSTEM.md)
- [桌面端设计系统迁移计划](plans/desktop-design-system-migration-plan.md)
- [内置桌面整理、图标收纳与第三方组件规格](desktop/DesktopComponents/spec.md)
- [内置桌面组件实施计划](desktop/DesktopComponents/plan.md)
- [桌面组件内置化需求](desktop/DesktopComponents/requirements.md)
- [桌面组件内置化实施计划](desktop/DesktopComponents/development-plan.md)
- [桌面组件插件接口](desktop/DesktopComponents/plugin-api.md)
- [Windows 桌面插件独立分发、权限和性能验收](desktop/DesktopComponents/verification-plugins.md)
- [Windows 桌面图标与收纳引擎验证（V2）](desktop/DesktopComponents/verification.md)
- [实时背景、双端配置与桌面插件验证（V3）](desktop/DesktopComponents/verification-v3.md)
- [桌面组件自适应版验收与安装包](desktop/DesktopComponents/verification-adaptive.md)
- [桌面右键菜单与收纳盒交互验收](desktop/DesktopComponents/verification-boxes.md)
- [收纳盒解散确认、三边缩放与区域框选验收](desktop/DesktopComponents/verification-box-gestures.md)
- [桌面组件主题联动与 Windows 亚克力验收](desktop/DesktopComponents/verification-theme.md)
- [收纳盒原地改名与合并后单行标签验收](desktop/DesktopComponents/verification-inline-title.md)
- [双击桌面空白处隐藏组件和图标验收](desktop/DesktopComponents/verification-double-click.md)
- [AI 工作台 · 对话、在线生图与模型管理](desktop/AgentFunc/AI_WORKBENCH.md)
- [知识库 Markdown 所见即所得标准化需求与实施计划](plans/2026-06-02-knowledge-markdown-wysiwyg-standard-requirements.md)
- [知识库 Milkdown Markdown POC 评估报告](plans/knowledge-milkdown-markdown-poc-report.md)
- [知识库桌面端开发文档](desktop/KnowledgeBase/development-plan.md)
- [知识库用户指南](desktop/KnowledgeBase/user-guide.md)
