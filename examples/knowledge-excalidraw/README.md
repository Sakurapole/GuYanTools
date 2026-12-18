# knowledge-excalidraw

Remote UI pooled worker 轻量 Excalidraw JSON 画布。宿主通过 api.mountRemotePage 挂载 page:editor，首页 excalidraw-summary 卡片和编辑页面共享已保存画布快照。

交互：

- 添加矩形、椭圆、文本。
- 画布 SVG 预览：点击元素选择，实时显示形状、颜色和文字。
- 元素 select：切换当前元素。
- 文本输入、颜色 select、X/Y/宽度/高度 number 输入：实际修改元素。
- 删除选中、JSON textarea：支持用户输入、粘贴、校验和未知字段保留。
- 保存/重开：storage.self 保存 JSON 与选中元素，卡片同步元素摘要。

测试通过真实构建 worker + SDK mock，覆盖挂载 snapshot、按钮/input/select/textarea 事件、形状与几何编辑、颜色和文字修改、删除、JSON 错误恢复、未知字段保留、卡片同步和重开。

    pnpm --dir examples/knowledge-excalidraw build
    pnpm --dir examples/knowledge-excalidraw validate
    pnpm --dir examples/knowledge-excalidraw test
