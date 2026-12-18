# knowledge-text

Remote UI pooled worker 文本编辑器。宿主通过 api.mountRemotePage 挂载 page:editor，首页 text-summary 卡片和编辑页面共享同一份本次激活的私有草稿快照。

交互：

- 文件名输入：校验文本/代码扩展名。
- 文本 textarea：支持 UTF-8 内容输入，最多 8192 字符。
- 自动换行按钮：切换并保存 settings。
- 保存按钮：storage.self 权限失败时显示错误，成功后同步已挂载卡片。
- 重开：从 storage.self 恢复文件名、正文和换行设置。

测试通过真实构建的 dist/worker.js 启动 SDK mock，挂载 page:editor 和 text-summary，校验 snapshot、textarea input/click 事件、权限失败重试、保存、卡片同步和重开。

    pnpm --dir examples/knowledge-text build
    pnpm --dir examples/knowledge-text validate
    pnpm --dir examples/knowledge-text test
