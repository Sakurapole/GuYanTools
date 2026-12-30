# Splash 启动动画插件化方案

## 调研结论

主进程在数据库与配置加载后，创建隐藏的主窗口并读取插件注册表。加载完整插件宿主时复用这次读取结果。动画选择在创建启动窗口前完成，每次启动只选一次。

插件通过 manifest 的 `contributes.splashAnimations` 注册一个 HTML 入口。选中插件时直接创建受限的插件 BrowserWindow，从首个阶段通过 `window.splashApi` 接收启动进度、进入应用和退出通知。完整宿主初始化后沿用同一个窗口。

## 选择与回退

- 内置动画包含 `builtin.voxel`、`builtin.orbit` 和 `builtin.aurora`
- 应用设置保存 `appearance.splashAnimationMode`
  - `random` 在内置动画和已启用插件动画中随机选择
  - `specific` 使用 `appearance.splashAnimationId`
- 指定动画不可用时回退到内置动画
- 插件动画要求 `ui.contribute` 权限，并且动画 ID 必须以插件 ID 开头
- 插件禁用或卸载后，动画不会继续出现在 splash 集合中

## 实现边界

插件 manifest 示例

```json
{
  "permissions": ["ui.contribute"],
  "contributes": {
    "splashAnimations": [
      {
        "id": "demo.orbit",
        "title": "Orbit Core",
        "entry": "splash/index.html",
        "logo": "Demo Tools",
        "tagline": "Preparing the demo workspace"
      }
    ]
  }
}
```

1. SDK 增加启动页面贡献类型和 manifest 校验
2. 插件宿主汇总已启用插件入口，并通过独立的 Splash preload 提供查询接口
3. 对选中的插件仅加载其启动入口，内置页面仅在选中内置动画或需要回退时加载
4. 设置页提供随机或指定模式，以及指定动画选择器
5. 插件页面使用独立 partition、sandbox、无 Node.js 的 WebContents，并限制资源只能来自插件根目录

插件入口失败时销毁未显示的插件窗口，加载内置动画。插件页面不能访问桌面端完整 preload，也不能打开新窗口、下载文件或请求系统权限。
