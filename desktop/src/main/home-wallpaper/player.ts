import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { promisify } from 'node:util';

export interface Player {
  executable: string;
  root: string;
  pid: number;
}

function windowsShell() {
  if (process.platform !== 'win32' || !process.env.SystemRoot) {
    throw new Error('Wallpaper Engine 背景仅支持 Windows');
  }
  return path.join(
    process.env.SystemRoot,
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  );
}

const findPlayer = `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$session = [Diagnostics.Process]::GetCurrentProcess().SessionId
$player = Get-Process -Name wallpaper32,wallpaper64 -ErrorAction SilentlyContinue |
  Where-Object { $_.SessionId -eq $session -and $_.Path } | Select-Object -First 1
if ($player) { [Console]::WriteLine([string]$player.Id + '|' + $player.Path) }
`;

export async function runningPlayer(): Promise<Player> {
  const { stdout } = await promisify(execFile)(
    windowsShell(),
    ['-NoProfile', '-NonInteractive', '-Command', findPlayer],
    { windowsHide: true, timeout: 6000, encoding: 'utf8' }
  );
  const [id, executable] = stdout.trim().split('|');
  if (
    !executable ||
    !/^\d+$/.test(id) ||
    !/^[a-z]:[\\/]/i.test(executable) ||
    !/^wallpaper(?:32|64)\.exe$/i.test(path.basename(executable))
  ) {
    throw new Error('请先启动 Wallpaper Engine，再重新加载壁纸库。');
  }
  return { executable, root: path.dirname(executable), pid: Number(id) };
}

// Startup and teardown are independent, short-lived commands. There is no
// PowerShell process, encoder, or disk recording running during playback.
// Project paths are supplied via the environment, never interpolated into code.
const controlWindow = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$ownerId = [uint32]$env:GUYAN_WALLPAPER_PID
$player = Get-Process -Id $ownerId -ErrorAction SilentlyContinue
if (!$player -or $player.Path -ne $env:GUYAN_WALLPAPER_EXE -or $player.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId) { return }
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class GuYanWallpaperWindow {
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr FindWindow(string cls, string name);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd,int index);
  [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr hwnd,int index,int value);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hwnd,IntPtr z,int x,int y,int w,int h,uint flags);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public static IntPtr Find(string name, uint owner) {
    IntPtr hwnd = FindWindow("WPEOverlappedWallpaper", name);
    uint pid;
    if (hwnd == IntPtr.Zero || GetWindowThreadProcessId(hwnd, out pid) == 0 || pid != owner) return IntPtr.Zero;
    return hwnd;
  }
  public static bool Place(IntPtr hwnd) {
    SetWindowLong(hwnd, -16, GetWindowLong(hwnd, -16) & ~0x00cf0000);
    SetWindowLong(hwnd, -20, (GetWindowLong(hwnd, -20) & ~0x00040000) | 0x08000080);
    return SetWindowPos(hwnd, new IntPtr(1), GetSystemMetrics(76)-2048, 0, 1920,1080,0x0430);
  }
}
'@
[void][GuYanWallpaperWindow]::SetProcessDPIAware()
$location = $env:GUYAN_WALLPAPER_NAME
$exe = $player.Path
$folder = [IO.Path]::GetDirectoryName($exe)
if ($env:GUYAN_WALLPAPER_ACTION -eq 'close') {
  for ($attempt=0; $attempt -lt 4; $attempt++) {
    if ($player.HasExited -or [GuYanWallpaperWindow]::Find($location, $ownerId) -eq [IntPtr]::Zero) { return }
    $stop = Start-Process -FilePath $exe -WorkingDirectory $folder -WindowStyle Hidden -PassThru -ArgumentList @('-control','closeWallpaper','-location',$location)
    [void]$stop.WaitForExit(1600)
    Start-Sleep -Milliseconds 250
  }
  if ([GuYanWallpaperWindow]::Find($location, $ownerId) -ne [IntPtr]::Zero) { throw 'Wallpaper window still active' }
  return
}
$manifest = $env:GUYAN_WALLPAPER_PROJECT
if (!$manifest -or $player.HasExited) { return }
Start-Process -FilePath $exe -WorkingDirectory $folder -WindowStyle Hidden -ArgumentList @('-control','openWallpaper','-file',('"' + $manifest + '"'),'-playInWindow',$location,'-width','1920','-height','1080','-x','-12000','-y','0')
for ($i=0; $i -lt 650 -and !$player.HasExited; $i++) {
  $handle = [GuYanWallpaperWindow]::Find($location,$ownerId)
  if ($handle -ne [IntPtr]::Zero -and [GuYanWallpaperWindow]::Place($handle)) {
    Start-Sleep -Milliseconds 150
    if ($handle -ne [GuYanWallpaperWindow]::Find($location,$ownerId) -or ![GuYanWallpaperWindow]::Place($handle)) { return }
    [Console]::WriteLine('window:' + $handle.ToInt64() + ':0')
    return
  }
  Start-Sleep -Milliseconds 12
}
`;

export interface WallpaperWindow {
  source: Promise<string>;
  close(): Promise<void>;
}

export function createWallpaperWindow(player: Player, manifest: string): WallpaperWindow {
  const name = 'GuYanTools-Home-' + randomUUID();
  const command = (action: 'open' | 'close') =>
    promisify(execFile)(
      windowsShell(),
      ['-NoProfile', '-NonInteractive', '-Command', controlWindow],
      {
        cwd: player.root,
        windowsHide: true,
        timeout: 15000,
        encoding: 'utf8',
        env: {
          ...process.env,
          GUYAN_WALLPAPER_PID: String(player.pid),
          GUYAN_WALLPAPER_EXE: player.executable,
          GUYAN_WALLPAPER_PROJECT: manifest,
          GUYAN_WALLPAPER_NAME: name,
          GUYAN_WALLPAPER_ACTION: action,
        },
      }
    );
  const source = command('open').then(({ stdout }) => {
    const value = stdout.trim();
    if (!/^window:[1-9]\d*:0$/.test(value))
      throw new Error('无法打开独立的 Wallpaper Engine 渲染窗口，请检查播放器和壁纸项目。');
    return value;
  });
  let closing: Promise<void> | undefined;
  async function release() {
    // An obsolete start can finish after a category change. Close only after the
    // matching open settles, and never close a window belonging to another lease.
    await source.catch(() => {});
    await command('close').catch(() => {
      console.warn('[home-wallpaper] 无法关闭专用渲染窗口', name);
    });
  }
  return { source, close: () => (closing ??= release()) };
}
