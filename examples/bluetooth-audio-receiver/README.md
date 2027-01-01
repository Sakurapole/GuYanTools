# 蓝牙音频接收器

让已配对的手机或平板把媒体声音通过蓝牙传到这台 Windows 电脑。Windows 负责 A2DP 接收和播放，输出跟随电脑的音频设置。插件只管理连接，不录音，不保存配对信息，也不需要网络。

## 使用

1. 使用 Windows 10 2004（内部版本 19041）或更高版本，确认电脑支持经典蓝牙。在 GuYanTools 的「插件 → 安装插件 → ZIP」中选择与宿主架构匹配的安装包。确认来源可信后选择「接受风险并完整运行」，批准「运行插件原生核心」并启用。
2. 打开「蓝牙音频接收器」，点「蓝牙设置」在 Windows 中配对手机。回到插件，若设备尚未出现，点「刷新」。列表只显示系统识别为音频来源的设备，普通蓝牙耳机和音箱通常不会出现。
3. 点设备旁的「连接」。显示「已连接」后，在手机上播放媒体。若仍从手机出声，在手机的媒体输出中选这台电脑，检查两端音量和 Windows 输出设备。
4. 连接中可取消，连接后可断开。一次接收一台设备，换设备前先断开。断开不影响蓝牙配对。

## 构建与验证

准备仓库的 pnpm 依赖、Rust MSVC 目标、对应架构的 Visual C++ 构建工具及 Windows SDK。在仓库根目录执行以下命令。已有插件工具链构建产物时可以跳过第一条。

```sh
pnpm run build:guyantools-plugin
node examples/bluetooth-audio-receiver/build.mjs pack
node examples/bluetooth-audio-receiver/build.mjs validate
pnpm exec vue-tsc --noEmit -p examples/bluetooth-audio-receiver/tsconfig.json
node --test examples/bluetooth-audio-receiver/tests/worker.test.mjs
cargo test --locked --manifest-path examples/bluetooth-audio-receiver/native/Cargo.toml
```

默认跟随 Node.js 架构。x64 安装包位于 `examples/bluetooth-audio-receiver/build/win32-x64/bluetooth-audio-receiver/bluetooth-audio-receiver.zip`。交叉构建时在 `pack` 和 `validate` 后指定 `arm64` 或 `x64`。本地打包默认不签名。

构建脚本从模板生成清单，保留完整的原生程序 SHA-256，缩短包内文件名。Windows 在部分长路径下可以启动程序，但设备枚举会失败。若安装目录很深且持续提示读取失败，请检查程序的完整路径是否已达到 260 个字符。

自动测试用模拟连接验证选择设备、取消、断开、超时、设备移除和权限处理。只读验收可在独立宿主配置中安装 ZIP，打开页面并刷新，核对设备列表。听音验收需要在设备上播放媒体，检查电脑出声、切走页面后连接仍在、断开后停止接收。

有蓝牙适配器的 Windows 电脑还可以运行以下只读检查。它用两种 Windows 接口核对设备发现结果，只输出来源数量，不建立音频连接。

```sh
cargo test --locked --manifest-path examples/bluetooth-audio-receiver/native/Cargo.toml read_only_discovery -- --ignored --nocapture
```

## 工作方式

Vue Remote UI 通过插件自带的 Rust 原生核心调用 Windows 的 `AudioPlaybackConnection`。设备选择器只枚举支持接收的音频来源，`DeviceWatcher` 监听新增与移除。Windows 设备路径只在原生进程中使用，页面按临时编号选择设备。插件不会自动配对、连接或修改系统音量。

点「连接」后依次执行 `TryCreateFromId`、`StartAsync` 和 `OpenAsync`。界面按系统连接状态更新，「已连接」不表示此刻有音频数据。离开页面会释放界面订阅，原生核心保留连接。取消、断开、连接失败和设备移除时释放连接。禁用插件或退出宿主会结束原生进程。

Windows API 参考见 [微软的蓝牙音频接收指南](https://learn.microsoft.com/zh-cn/windows/apps/develop/media-playback/enable-remote-audio-playback)。
