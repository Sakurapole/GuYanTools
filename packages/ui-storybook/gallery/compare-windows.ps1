# Called only with the three child process IDs owned by one Gallery session.
param([int]$SlintId, [int]$GpuiId, [int]$WgpuId)
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

public static class GalleryPreview {
    [StructLayout(LayoutKind.Sequential)]
    struct Rect { public int left, top, right, bottom; }
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr mode);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out Rect rect);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);

    public static object Read(int id, string kit) {
        SetThreadDpiAwarenessContext(new IntPtr(-4));
        using (var child = Process.GetProcessById(id)) {
            var h = child.MainWindowHandle;
            uint owner;
            Rect rect;
            if (h == IntPtr.Zero || child.ProcessName != "gallery" || IsIconic(h) ||
                !child.MainWindowTitle.StartsWith("GuYanTools Gallery \u00b7 " + kit) ||
                GetWindowThreadProcessId(h,out owner) == 0 || owner != id || !GetClientRect(h,out rect))
                throw new Exception("Preview unavailable: " + kit);
            int w = rect.right, hgt = rect.bottom;
            uint dpi = GetDpiForWindow(h);
            if (dpi == 0 || w <= 0 || hgt <= 0 || (long)w * hgt > 16000000)
                throw new Exception("Invalid preview size");
            using (var surface = new Bitmap(w,hgt,PixelFormat.Format24bppRgb)) {
                using (var g = Graphics.FromImage(surface)) {
                    IntPtr dc = g.GetHdc();
                    try {
                        // PW_CLIENTONLY | PW_RENDERFULLCONTENT; never copy the desktop.
                        if (!PrintWindow(h,dc,3)) throw new Exception("Preview capture failed");
                    } finally { g.ReleaseHdc(dc); }
                }
                int height = Math.Min(hgt, (int)(144*dpi/96));
                using (var band = surface.Clone(new Rectangle(0,(hgt-height)/2,w,height),surface.PixelFormat))
                using (var stream = new MemoryStream()) {
                    band.Save(stream,ImageFormat.Png);
                    return new { width = w*96.0/dpi, dpi, png = Convert.ToBase64String(stream.ToArray()) };
                }
            }
        }
    }
}
'@
@{
    slint = [GalleryPreview]::Read($SlintId, 'Slint')
    gpui = [GalleryPreview]::Read($GpuiId, 'GPUI')
    wgpu = [GalleryPreview]::Read($WgpuId, 'wgpu')
} | ConvertTo-Json -Compress -Depth 3
