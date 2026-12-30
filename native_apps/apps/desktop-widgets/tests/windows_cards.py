"""Inspect only the test process's windows. Uses no global input or screenshots."""
import ctypes as c
from ctypes import wintypes as w
import json
import sys
import time

user = c.WinDLL("user32", use_last_error=True)
user.SetProcessDpiAwarenessContext(c.c_void_p(-4))
user.GetWindow.argtypes = [w.HWND, w.UINT]
user.GetWindow.restype = w.HWND
enum = c.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
pid = int(sys.argv[1])
operation = sys.argv[2]


def class_name(hwnd):
    name = c.create_unicode_buffer(128)
    user.GetClassNameW(hwnd, name, len(name))
    return name.value


def ours(hwnd):
    owner = w.DWORD()
    user.GetWindowThreadProcessId(hwnd, c.byref(owner))
    return owner.value == pid and user.IsWindowVisible(hwnd)


def find():
    panels, cards = [], []

    @enum
    def top(hwnd, unused):
        if ours(hwnd):
            if class_name(hwnd) == "GuYanTools.DesktopCard":
                cards.append(hwnd)
                return True
            title = c.create_unicode_buffer(256)
            user.GetWindowTextW(hwnd, title, len(title))
            if (title.value == "桌面组件 · GuYanTools"
                    or operation in ("lyrics", "material") and title.value == "桌面歌词 · GuYanTools"
                    or operation in ("rename", "box-input") and title.value == "修改盒子名称"):
                panels.append(hwnd)
        return True

    user.EnumWindows(top, 0)
    return panels, cards


def size(hwnd):
    rc = w.RECT()
    assert user.GetClientRect(hwnd, c.byref(rc))
    scale = user.GetDpiForWindow(hwnd) / 96
    return round(rc.right / scale), round(rc.bottom / scale)


def click(hwnd, x, y):
    assert ours(hwnd)
    scale = user.GetDpiForWindow(hwnd) / 96
    pos = round(y * scale) << 16 | round(x * scale)
    if class_name(hwnd) == "GuYanTools.DesktopCard":
        # The real pointer is elsewhere. A synthetic move would subscribe the
        # window to TrackMouseEvent and race a real leave at an unrelated point.
        # Deliver the press and release directly to this test window only.
        for msg, buttons in [(0x201, 1), (0x202, 0)]:
            result = c.c_size_t()
            assert user.SendMessageTimeoutW(hwnd, msg, buttons, pos, 0x2, 1000, c.byref(result))
        return
    for msg, buttons in [(0x200, 0), (0x201, 1), (0x202, 0)]:
        assert user.PostMessageW(hwnd, msg, buttons, pos)
        time.sleep(0.036)


def resize_settings(hwnd, width, height):
    assert ours(hwnd) and class_name(hwnd) != "GuYanTools.DesktopCard"
    client, outer = w.RECT(), w.RECT()
    assert user.GetClientRect(hwnd, c.byref(client))
    assert user.GetWindowRect(hwnd, c.byref(outer))
    scale = user.GetDpiForWindow(hwnd) / 96
    chrome_x = outer.right - outer.left - client.right
    chrome_y = outer.bottom - outer.top - client.bottom
    # Never activate, move to front, or resize another process.
    assert user.SetWindowPos(hwnd, None, 0, 0, round(width * scale) + chrome_x,
                             round(height * scale) + chrome_y, 0x2 | 0x4 | 0x10)
    wait_for(lambda panels, cards: hwnd in panels and
             all(abs(a - b) <= 1 for a, b in zip(size(hwnd), (width, height))))


def resize_box(hwnd, x, y, dx, dy, expected):
    assert ours(hwnd) and class_name(hwnd) == "GuYanTools.DesktopCard"
    scale = user.GetDpiForWindow(hwnd) / 96
    before = w.RECT()
    assert user.GetWindowRect(hwnd, c.byref(before))
    for msg, flags, px, py in ((0x201, 1, x, y), (0x202, 0, x + dx, y + dy)):
        pos = (round(py * scale) & 0xffff) << 16 | (round(px * scale) & 0xffff)
        result = c.c_size_t()
        assert user.SendMessageTimeoutW(hwnd, msg, flags, pos, 0x2, 1000, c.byref(result))
    wait_for(lambda panels, cards: not panels and hwnd in cards and size(hwnd) == expected)
    after = w.RECT()
    assert user.GetWindowRect(hwnd, c.byref(after))
    edges = [(r.left, r.top, r.right, r.bottom) for r in (before, after)]
    assert abs(after.top - before.top) <= 1, edges
    if x <= 6:
        assert abs(after.right - before.right) <= 1, edges
    else:
        assert abs(after.left - before.left) <= 1, edges


def key(hwnd, code):
    assert ours(hwnd)
    scan = user.MapVirtualKeyW(code, 0)
    flags = 1 | scan << 16
    assert user.PostMessageW(hwnd, 0x100, code, flags)
    if ours(hwnd):
        user.PostMessageW(hwnd, 0x101, code, flags | 0xc0000000)


def has_focus(hwnd):
    class GuiInfo(c.Structure):
        _fields_ = [("cbSize", w.DWORD), ("flags", w.DWORD),
                    ("active", w.HWND), ("focus", w.HWND), ("other", w.HWND * 4),
                    ("caret", w.RECT)]

    info = GuiInfo()
    info.cbSize = c.sizeof(info)
    thread = user.GetWindowThreadProcessId(hwnd, None)
    return bool(thread and user.GetGUIThreadInfo(thread, c.byref(info)) and info.focus == hwnd)


def wait_for(predicate):
    end = time.monotonic() + 5
    while True:
        panels, cards = find()
        if predicate(panels, cards):
            return panels, cards
        if time.monotonic() > end:
            raise TimeoutError((operation, len(panels), [size(h) for h in cards]))
        time.sleep(0.04)


if operation == "create":
    windows, _ = wait_for(lambda p, b: len(p) == 1 and not b)
    time.sleep(0.24)
    original = size(windows[0])
    assert original[0] >= 900 and original[1] >= 590
    for extent in [(680, 430), (820, 510), original]:
        resize_settings(windows[0], *extent)
    time.sleep(0.25)
    click(windows[0], 664, 116)  # Add the single installed provider. No player action.
    _, boxes = wait_for(lambda p, b: len(b) == 1)
    time.sleep(0.35)
    assert size(boxes[0]) == (336, 194)
    assert class_name(user.GetWindow(boxes[0], 4)) in ("Progman", "WorkerW")  # GW_OWNER
    style = user.GetWindowLongW(boxes[0], -16)
    assert style & 0x80000000 and not style & 0x40000000  # WS_POPUP, WS_CHILD
    ex_style = user.GetWindowLongW(boxes[0], -20)
    assert ex_style & 0x80000 and not ex_style & 0x8  # WS_EX_LAYERED, WS_EX_TOPMOST
    click(boxes[0], 283, 22)
    wait_for(lambda p, b: len(b) == 1 and size(b[0])[1] == 44)
    assert user.PostMessageW(windows[0], 0x10, 0, 0)  # close settings only
    wait_for(lambda p, b: not p and len(b) == 1)
elif operation in ("rename", "box-input"):
    # Only the two mapped test directories are present. Select the intended
    # card by its physical bounds as reported on the authenticated bridge.
    target = tuple(map(int, sys.argv[3:5]))

    def matches(hwnd):
        rect = w.RECT()
        return user.GetWindowRect(hwnd, c.byref(rect)) and (rect.left, rect.top) == target

    _, boxes = wait_for(lambda p, b: not p and len(b) == 2 and any(map(matches, b)))
    box = next(h for h in boxes if matches(h))

    def edit():
        click(box, 88, 22)
        time.sleep(0.08)
        click(box, 88, 22)
        wait_for(lambda p, b: not p and len(b) == 2 and has_focus(box))
        assert user.GetWindowLongW(box, -20) & 0x08000000  # WS_EX_NOACTIVATE is permanent
        assert matches(box) and size(box) == (352, 296)
        return box

    key(edit(), 27)
    wait_for(lambda p, b: not p and len(b) == 2 and not has_focus(box))
    time.sleep(user.GetDoubleClickTime() / 1000 + 0.12)
    editor = edit()
    for character in "资料":
        assert user.PostMessageW(editor, 0x102, ord(character), 1)  # WM_CHAR after IME commit
    for character in "123":
        key(editor, ord(character))
        time.sleep(0.04)
    key(editor, 13)
    wait_for(lambda p, b: not p and len(b) == 2 and not has_focus(box))
    assert size(box) == (352, 296)
    if operation == "box-input":
        renamed = w.RECT()
        assert user.GetWindowRect(box, c.byref(renamed))
        assert matches(box), ("rename changed position", target, renamed.left, renamed.top)
        # Only shrink so the fixture works next to any work-area boundary.
        # Diagonal displacement must never change the other axis.
        resize_box(box, 3, 110, 28, 30, (324, 296))
        resize_box(box, 321, 140, -28, -24, (296, 296))
        resize_box(box, 108, 293, 20, -28, (296, 268))
        bounds = w.RECT()
        assert user.GetWindowRect(box, c.byref(bounds))
        assert abs(bounds.left - target[0] - round(28 * user.GetDpiForWindow(box) / 96)) <= 1, (
            target, bounds.left, bounds.top, user.GetDpiForWindow(box)
        )
        assert abs(bounds.top - target[1]) <= 1
elif operation == "material":
    # Read the actual top-level DWM policy, including after a Winit re-show.
    hwnd = wait_for(lambda p, b: len(p) == 1)[0][0]
    dwm = c.WinDLL("dwmapi")
    def attribute(key):
        value = c.c_int()
        status = dwm.DwmGetWindowAttribute(hwnd, key, c.byref(value), c.sizeof(value))
        return value.value if status >= 0 else None

    print(json.dumps({"dark": attribute(20), "backdrop": attribute(38),
                      "hwnd": hwnd, "size": size(hwnd)}))
    sys.exit(0)
elif operation in ("titles", "lyrics"):
    panels, _ = find()
    titles = []
    for hwnd in panels:
        title = c.create_unicode_buffer(256)
        user.GetWindowTextW(hwnd, title, len(title))
        titles.append(title.value)
    print(json.dumps(titles))
    sys.exit(0)
elif operation == "hidden":
    wait_for(lambda p, b: not p and not b)
elif operation == "restored":
    wait_for(lambda p, b: len(b) == 1 and size(b[0]) == (336, 44))
elif operation == "expand":
    _, boxes = wait_for(lambda p, b: len(b) == 1)
    click(boxes[0], 283, 22)
    wait_for(lambda p, b: len(b) == 1 and size(b[0]) == (336, 194))
else:
    raise ValueError(operation)

windows, boxes = find()
print(json.dumps({"panels": len(windows), "cards": [size(h) for h in boxes]}))
