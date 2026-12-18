# NCM 音频转换插件

这是 GuYanTools 的第三方插件示例，不是内置 native plugin。它使用上游 taurusxin/ncmdump 的命令行工具，把 NCM 文件转换为 MP3、FLAC 等正常音频格式。

## 上游与许可证

- 上游仓库：<https://github.com/taurusxin/ncmdump>
- 当前设计基线：ncmdump v2.0.0 CLI
- 上游许可证：MIT
- 本插件只维护 GUI、manifest 和 GuYanTools SDK 适配；不修改 ncmdump 转换逻辑。

## 本地准备

将经过校验的 Windows x64 CLI 放到：

```text
bin/win32-x64/ncmdump.exe
```

二进制不提交到本仓库。发布脚本应从固定上游 ref 获取资产、验证 SHA-256 后再放入发布包；manifest 已固定 ncmdump v2.0.0 Windows x64 CLI 的 SHA-256，pack 会再次校验实际文件。

## 运行

```powershell
pnpm install
pnpm run validate
pnpm run build
pnpm run dev
```

首次安装或更新时，必须在插件权限对话框中明确确认“运行插件包内 EXE”。未确认时页面仍可打开，但开始转换会被拒绝。

页面会让用户分别选择 NCM 输入目录和音频输出目录，并通过 FileGrant 传给宿主 broker。默认递归转换、保留源文件，不传递 ncmdump 的删除源文件参数。
