# knowledge-drawio

Remote UI pooled worker Drawio 编辑器。宿主通过 api.mountRemotePage 挂载 page:editor，首页 drawio-summary 卡片和编辑页面共享已保存 XML 快照。

交互：

- 节点名称输入 + 添加节点。
- 节点/连线 select：选择当前元素、连线目标。
- 名称输入：编辑节点或连线文本。
- X/Y/宽度/高度 number 输入：修改节点几何。
- 添加连线、删除选中、Drawio XML textarea：支持实际图表编辑、粘贴和校验。
- SVG 预览：反映节点、连线、文本和选中状态。
- 保存/重开：storage.self 保存 XML 和选中元素，卡片同步节点、连线和文本摘要。

保留 XML 格式能力、未知属性和安全校验；测试通过真实构建 worker + SDK mock，覆盖挂载 snapshot、输入/选择/点击事件、节点与连线增删、几何修改、XML 往返、非法 XML、卡片同步和重开。

    pnpm --dir examples/knowledge-drawio build
    pnpm --dir examples/knowledge-drawio validate
    pnpm --dir examples/knowledge-drawio test
