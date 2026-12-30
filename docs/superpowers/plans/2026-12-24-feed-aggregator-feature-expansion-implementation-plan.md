# Feed Aggregator 功能扩展实施计划

## 实施顺序

### 阶段一，刷新基础和健康状态

- 扩展 `FeedSource` 和 `SourceFetchResult` 的同步元数据。
- 在 fetcher 中支持 `ETag`、`Last-Modified` 和 `304`。
- 增加有限次数指数退避和网络恢复补刷。
- 在设置页增加来源健康信息和诊断操作。

### 阶段二，规则和组织能力

- 增加关键词规则模型、规则设置页和新增文章动作。
- 增加来源文件夹、文章标签和重要标记。
- 增加保存视图模型、主页视图选择和持久化。

### 阶段三，阅读器和媒体

- 增加上一篇、下一篇、快捷键、复制 Markdown 和文章导出。
- 扩展 RSS/Atom/JSON Feed 图片和 enclosure 解析。
- 在阅读器提供安全媒体入口和回退文本。

### 阶段四，来源配置和备份

- 增加自定义请求头、参数、分页和下一页配置。
- 增加备份格式版本、导入预览、合并和覆盖策略。
- 添加 v1 到 v2 的迁移测试。

## 子任务分配

### Agent A

负责阶段一和来源健康状态。修改范围集中在 `types.ts`、`fetcher.ts`、`store.ts`、健康设置组件和相关测试。

### Agent B

负责阶段二和阅读器操作。修改规则、文件夹、标签、保存视图、快捷键和阅读器组件，补充 Remote UI 测试。

### Agent C

负责阶段三和阶段四。修改媒体解析、来源配置表单、备份迁移和对应测试。

## 主 Agent 集成工作

- 创建并维护本设计和实施计划。
- 检查三个子任务的类型和数据模型冲突。
- 合并 README 的用户可见功能说明。
- 运行插件集成测试、类型检查、构建、validate、doctor 和相关宿主测试。
- 对失败项按来源定位并修复。

## 验证命令

```powershell
pnpm --dir examples/feed-aggregator run test
pnpm --dir examples/feed-aggregator run typecheck
pnpm --dir examples/feed-aggregator run build
pnpm --dir examples/feed-aggregator run validate
pnpm --dir examples/feed-aggregator run doctor
pnpm --dir desktop exec vitest run --config vite.main.config.mts src/main/plugin-host/services/network_service.test.ts
```

不创建提交，不推送远程分支。

## 当前实现状态

- 条件请求、304 处理、同步健康数据和有限重试已实现。
- 关键词规则、来源文件夹、文章标签、重点标记、保存视图和阅读器快捷键已实现。
- RSS/Atom/JSON Feed 媒体字段、来源请求配置和版本化 JSON 备份已实现。
- JSON/HTML 分页抓取、导入预览、合并导入、覆盖导入、旧格式迁移、布局持久化和应用通知已接入现有设置页与阅读器。
- 跨来源去重仍保留在后续阶段，避免改变现有文章 ID 和缓存兼容性。
