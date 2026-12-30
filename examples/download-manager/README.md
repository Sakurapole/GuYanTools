# GuYanTools 并发下载器

并发下载器使用 GuYanTools 的共享控件、主题和亚克力表面。支持批量添加 HTTP(S) 直链、文件类型筛选、队列优先级、暂停和续传、速度和剩余时间显示。

在「设置」中可以选择默认保存目录，配置同时下载数、单任务连接数、总限速、网络超时、自动重试和每日运行时段。

删除记录时可选择是否同时删除已下载文件。任务添加和下载完成使用现有独立通知窗口，删除成功使用 GuYanTools 主应用内通知。

右键下载行可以复制下载链接。此操作需要在插件管理中批准「剪贴板」权限。

在 GuYanTools 的「插件管理 → 并发下载器 → 权限 → 管理权限」中勾选「允许所有网络连接」后，可以直接下载通过 Windows TUN 代理解析的链接，也可访问本机和局域网的 HTTP(S) 链接。已有失败任务可以直接重试。权限默认关闭，此时下载器使用公网地址，Windows TUN 合成地址按主应用的域名或 IP 白名单校验。

## 构建与安装

在仓库根目录执行 pnpm install，并准备 Rust 的 x86_64-pc-windows-msvc 目标。首次构建时 Cargo 会按需获取缺失的依赖。

```sh
pnpm --dir examples/download-manager run build
pnpm --dir examples/download-manager run validate
pnpm --dir examples/download-manager run test
```

build 会先编译原生核心并更新清单，再构建 dist/worker.js。原生制品位于 native/win32-x64-msvc 下按 SHA-256 区分的子目录，因此重新构建时可以保留正在运行的旧制品。

需要安装包时运行 pnpm --dir examples/download-manager run pack，会重新构建原生核心和 Worker，并生成 ZIP。

在支持 `network.unrestricted` 的 GuYanTools 中从本地 ZIP 安装生成的 download-manager.zip。选择完整模式并批准运行原生核心（`native.execute`）、保存文件和通知（`system.notifications`）所需的权限。

本地打包默认生成未签名 ZIP，因为不包含发布者私钥。如需本地包签名和验证，把 Ed25519 PKCS#8 PEM 私钥放入环境变量 GUYANTOOLS_PLUGIN_SIGNING_KEY 后再打包。安装时将生成的 signature.json 放在 download-manager.zip 同一文件夹，GuYanTools 安装器会用它校验 ZIP 摘要。
