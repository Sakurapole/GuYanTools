"""Optional Windows composition probe. Uses only a test settings HWND and a solid fixture."""
import ctypes as c
from ctypes import wintypes as w
from pathlib import Path
import sys
import time

from PIL import Image

user = c.WinDLL("user32", use_last_error=True)
dwm = c.WinDLL("dwmapi")
gdi = c.WinDLL("gdi32")
user.SetProcessDpiAwarenessContext(c.c_void_p(-4))
user.CreateWindowExW.restype = w.HWND
user.CreateWindowExW.argtypes = (w.DWORD, w.LPCWSTR, w.LPCWSTR, w.DWORD, c.c_int,
                                c.c_int, c.c_int, c.c_int, w.HWND, w.HMENU, w.HINSTANCE, c.c_void_p)
user.SetWindowPos.argtypes = (w.HWND, w.HWND, c.c_int, c.c_int, c.c_int, c.c_int, w.UINT)
user.UpdateWindow.argtypes = (w.HWND,)
user.DestroyWindow.argtypes = (w.HWND,)
user.GetDC.argtypes = (w.HWND,)
user.GetDC.restype = w.HDC
user.ReleaseDC.argtypes = (w.HWND, w.HDC)
user.FillRect.argtypes = (w.HDC, c.POINTER(w.RECT), w.HBRUSH)
user.WindowFromPoint.argtypes = (w.POINT,)
user.WindowFromPoint.restype = w.HWND
gdi.CreateCompatibleDC.restype = w.HDC
gdi.CreateCompatibleDC.argtypes = (w.HDC,)
gdi.CreateCompatibleBitmap.restype = w.HBITMAP
gdi.CreateCompatibleBitmap.argtypes = (w.HDC, c.c_int, c.c_int)
gdi.CreateSolidBrush.restype = w.HBRUSH
gdi.DeleteDC.argtypes = (w.HDC,)
gdi.DeleteObject.argtypes = (w.HANDLE,)
gdi.SelectObject.argtypes = (w.HDC, w.HANDLE)
gdi.SelectObject.restype = w.HANDLE
gdi.BitBlt.argtypes = (w.HDC, c.c_int, c.c_int, c.c_int, c.c_int, w.HDC, c.c_int, c.c_int, w.DWORD)
gdi.GetDIBits.argtypes = (w.HDC, w.HBITMAP, w.UINT, w.UINT, c.c_void_p, c.c_void_p, w.UINT)

pid, target = map(int, sys.argv[1:3])
dest = Path(sys.argv[3]) / (sys.argv[4] + ".png")
owner = w.DWORD()
user.GetWindowThreadProcessId(target, c.byref(owner))
title = c.create_unicode_buffer(256)
user.GetWindowTextW(target, title, len(title))
assert owner.value == pid and title.value == "桌面组件 · GuYanTools" and user.IsWindowVisible(target)
if dest.exists():
    sys.exit(0)
dest.parent.mkdir(parents=True, exist_ok=True)
bounds, origin = w.RECT(), w.POINT()
assert user.GetClientRect(target, c.byref(bounds))
assert user.ClientToScreen(target, c.byref(origin))
width, height = bounds.right, bounds.bottom
flags = 0x0010 | 0x0200  # NOACTIVATE, NOOWNERZORDER
was_top = user.GetWindowLongW(target, -20) & 8
back = user.CreateWindowExW(0x08000080, "STATIC", "", 0x80000000,
                             origin.x, origin.y, width, height, None, None, None, None)
assert back
try:
    assert user.SetWindowPos(target, -1, 0, 0, 0, 0, flags | 3), c.WinError(c.get_last_error())
    assert user.SetWindowPos(back, target, 0, 0, 0, 0, flags | 3 | 0x40)
    user.UpdateWindow(back)
    canvas = user.GetDC(back)
    try:
        for left, right, color in [(0, width // 2, 0x494be9), (width // 2, width, 0xea8729)]:
            brush = gdi.CreateSolidBrush(color)
            rect = w.RECT(left, 0, right, height)
            assert user.FillRect(canvas, c.byref(rect), brush)
            gdi.DeleteObject(brush)
    finally:
        user.ReleaseDC(back, canvas)
    time.sleep(0.55)
    dwm.DwmFlush()
    for x in (12, width // 2, width - 12):
        for y in (12, height // 2, height - 12):
            assert user.WindowFromPoint(w.POINT(origin.x + x, origin.y + y)) == target
    desktop = user.GetDC(None)
    mem = gdi.CreateCompatibleDC(desktop)
    bmp = gdi.CreateCompatibleBitmap(desktop, width, height)
    old = gdi.SelectObject(mem, bmp)
    try:
        assert gdi.BitBlt(mem, 0, 0, width, height, desktop, origin.x, origin.y, 0x40cc0020)
        gdi.SelectObject(mem, old)
        header = (c.c_int * 10)(40, width, -height, 0x200001, 0, 0, 0, 0, 0, 0)
        pixels = c.create_string_buffer(width * height * 4)
        assert gdi.GetDIBits(mem, bmp, 0, height, pixels, header, 0) == height
        image = Image.frombytes("RGB", (width, height), pixels.raw, "raw", "BGRX")
    finally:
        gdi.DeleteObject(bmp)
        gdi.DeleteDC(mem)
        user.ReleaseDC(None, desktop)
finally:
    user.DestroyWindow(back)
    if not was_top:
        user.SetWindowPos(target, -2, 0, 0, 0, 0, flags | 3)
with dest.open("xb") as stream:
    image.save(stream, "PNG")
samples = [image.getpixel((width // 2 + dx, 26)) for dx in (-120, -20, -2, 2, 20, 120)]
print(samples)
def separation(a, b):
    return max(abs(x - y) for x, y in zip(a, b))

span = separation(samples[0], samples[-1])
if dest.stem.endswith("-normal"):
    assert span < 3, "opaque mode leaked the underlying fixture"
else:
    # A plain transparent window would show a sharp seam. The wide samples
    # should differ while the two adjacent samples straddle a blurred edge.
    assert span > 12 and separation(samples[2], samples[3]) < span * 0.5, samples
