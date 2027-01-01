const errorLabels: Record<string, string> = {
  ANDROID_DEVICE_NOT_FOUND: '未找到所选设备，请刷新设备列表。',
  ANDROID_DEVICE_UNAUTHORIZED: '设备尚未授权，请在手机上允许 USB 调试，或重新配对无线调试。',
  ANDROID_DEVICE_OFFLINE: '设备当前离线，请检查 USB 或无线连接。',
  ANDROID_DEVICE_BUSY: '设备正被其他会话占用，请先停止冲突会话。',
  ANDROID_USB_CONFLICT: 'OTG 需要独占 USB，请先停止占用该设备的 ADB 会话。',
  ANDROID_AUDIO_UNSUPPORTED: '该设备不支持音频回传，需要 Android 11 或更高版本。',
  ANDROID_AUDIO_CAPTURE_FAILED: '音频采集失败，请确认设备已解锁并允许音频采集。',
  ANDROID_SESSION_START_FAILED: 'scrcpy 会话启动失败，请检查工具链和设备状态。',
  ANDROID_SESSION_EXITED: '投屏会话已退出，请检查设备连接。',
  ANDROID_SESSION_NOT_FOUND: '找不到该会话，可能已经退出。',
  ANDROID_TOOLCHAIN_CHANGED: '工具链位置已更改，请重新刷新。',
  ANDROID_WIRELESS_ADDRESS_INVALID: '请输入局域网 IPv4 地址和端口，例如 192.168.1.8:37191。',
  ANDROID_WIRELESS_CODE_INVALID: '配对码应为 6 位数字。',
  ANDROID_WIRELESS_PAIR_FAILED: '配对未成功。请在手机上重新打开配对窗口，核对配对端口和新配对码。',
  ANDROID_WIRELESS_CONNECT_FAILED:
    '连接失败。请确认电脑和手机在同一局域网，并使用无线调试主页上的连接端口。',
  ANDROID_WIRELESS_DISCONNECT_FAILED: '无法断开无线连接，请刷新设备列表后重试。',
  ANDROID_FASTBOOT_REQUIRED: '设备已离开 Fastboot 模式，请重新扫描。',
  ANDROID_FASTBOOT_OPERATION_FAILED: 'Fastboot 命令失败，请检查设备模式和驱动。',
  ANDROID_TOOL_UNAVAILABLE: 'Android 工具链不可用，请检查应用安装资源。',
  ANDROID_PLATFORM_UNSUPPORTED:
    '当前平台暂不支持自动下载，请在设置中选择已有的 Windows x64 工具链。',
  ANDROID_TOOLCHAIN_BUSY: '请先停止正在运行的 Android 会话，再更新工具链。',
  ANDROID_DOWNLOAD_REDIRECT_LIMIT: '下载地址重定向次数过多，已停止下载。',
  ANDROID_DOWNLOAD_URL_INVALID: '下载地址不安全，必须使用 HTTPS。',
  ANDROID_DOWNLOAD_TOO_LARGE: '下载文件超过大小限制，已停止下载。',
  ANDROID_DOWNLOAD_TIMEOUT: '下载超时，请检查网络后重试。',
  ANDROID_DOWNLOAD_HTTP: '官方资源下载失败，请检查网络后重试。',
  ANDROID_DOWNLOAD_HASH_MISMATCH: '下载文件校验失败，请重试。',
  ANDROID_DOWNLOAD_MISSING: '下载包缺少必要文件，请重试或检查发行资源。',
};

export function androidErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? '');
  // Electron wraps errors with the IPC method name.
  const code = message.match(/\bANDROID_[A-Z0-9_]+/)?.[0];
  const label =
    code && Object.keys(errorLabels).find((key) => code === key || code.startsWith(key + '_'));
  return (label && errorLabels[label]) || message || '操作失败，请检查设备连接和工具链状态。';
}
