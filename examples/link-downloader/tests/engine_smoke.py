"""Run the actual Windows upstream in a fresh user profile against a local silent sample."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import io
import os
from pathlib import Path
import queue
import subprocess
import sys
import threading
import time


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def cold_start(source):
    """Run the real Go detector before it is ready. Stop at the external network boundary."""
    sys.path.insert(0, str(source))
    from gt_profile import configure
    configure()
    from app.gui import setup_app, MainWindow
    from app import config, proc_job
    from gt_actions import Bridge

    class OfflineWindow(MainWindow):
        def _setup_tray(self):
            self.tray = None

        def _pan_submit_links(self, shares, **kwargs):
            self.shares = shares
            return len(shares)

        def _tg_submit_links(self, links, **kwargs):
            self.telegram = links
            return len(links)

        def _submit_urls(self, urls, **kwargs):
            self.media = urls
            return len(urls)

    os.makedirs(config.DATA, exist_ok=True)
    config.Settings(check_app_update=False, check_core_update=False, hotkey="", tour_shown=True,
                    auto_parse_clipboard=False).save()
    app = setup_app(["smoke"])
    proc_job.install()
    win = OfflineWindow()
    sink = io.BytesIO()
    bridge = Bridge(win, sink)
    try:
        assert not win.pan.alive
        links = [
            "https://pan.baidu.com/s/1AbCdEf 提取码：x9y8",
            "https://drive.uc.cn/s/0abcd12345eff",
            "https://pan.quark.cn/s/0a1b2c3d4e5f",
            "https://www.123pan.com/s/abc-DEF.html",
            "https://pan.xunlei.com/s/VP_A-bC123",
            "https://mega.nz/folder/AbCdEfGh#0123456789abcdefABCDEF",
            "https://mypikpak.com/s/VPabcDEF123o2",
            "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567",
            "https://t.me/ExampleChannel/123",
            "BV1xx411c7mD",
        ]
        bridge.process({"method": "link.submit", "payload": {"text": "\n".join(links)}})
        assert not sink.getvalue()
        deadline = time.monotonic() + 20
        while not sink.getvalue() and time.monotonic() < deadline:
            app.processEvents()
            time.sleep(0.025)
        assert json.loads(sink.getvalue()) == {"ok": True, "data": {"total": 10, "added": 10}}, sink.getvalue()
        assert {s["provider"] for s in win.shares} == {
            "baidu", "quark", "pan123", "uc", "xunlei", "mega", "pikpak", "torrent"}
        assert next(s for s in win.shares if s["provider"] == "baidu")["pwd"] == "x9y8"
        assert len(win.telegram) == len(win.media) == 1 and "BV1xx411c7mD" in win.media[0]
        print("Cold start OK: 7 cloud drives, magnet, Telegram and BV")
    finally:
        win._shutdown()


def smoke(source):
    folder = Path(os.environ["USERPROFILE"])
    assert folder.parent == source.parent and folder.name == "user"
    example = folder / "sample.mp4"
    target = folder / "保存位置"
    target.mkdir()
    subprocess.run([source / "ffmpeg/ffmpeg.exe", "-loglevel", "error", "-f", "lavfi", "-i",
                    "color=c=blue:s=320x180:r=5:d=2", "-c:v", "mpeg4", "-an", example], check=True)
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=folder))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    child = subprocess.Popen([sys.executable, "-X", "utf8", source / "main.py"], stdin=subprocess.PIPE,
                             stdout=subprocess.PIPE, cwd=source)
    replies = queue.Queue()

    def reader():
        for line in child.stdout:
            replies.put(line)
        replies.put(None)

    threading.Thread(target=reader, daemon=True).start()

    def call(method, **payload):
        child.stdin.write(json.dumps(dict(method="link." + method, payload=payload)).encode() + b"\n")
        child.stdin.flush()
        data = replies.get(timeout=40)
        assert data, f"Engine exited ({child.poll()})"
        reply = json.loads(data)
        assert reply["ok"], (method, reply)
        return reply["data"]

    def wait(view, predicate, seconds=30):
        until = time.monotonic() + seconds
        while True:
            result = call("state", view=view)
            if predicate(result):
                return result
            if time.monotonic() > until:
                raise AssertionError(result)
            time.sleep(0.25)

    try:
        initial = wait("results", lambda s: s["pan"] == "ready")
        assert initial["ffmpeg"] and not initial["visible"] and not initial["tasks"], initial
        call("directory", directory_path=str(target))
        address = f"http://127.0.0.1:{server.server_port}/sample.mp4"
        submitted = call("submit", text=f"分享视频 {address}\n{address}")
        assert submitted["added"] == 1, submitted
        result = wait("results", lambda s: s["items"] and s["items"][0]["options"])
        assert "127.0.0.1" not in str(result)
        row = result["items"][0]
        fmt = row["options"][0]
        call("result", action="select", id=row["id"], **fmt)
        call("result", action="download", id=row["id"], **fmt)
        done = wait("tasks", lambda s: any(t["state"] == "done" for t in s["items"]))
        assert done["tasks"] == 1, done
        outputs = list(target.rglob("*.mp4"))
        assert len(outputs) == 1 and outputs[0].read_bytes() == example.read_bytes(), outputs
        call("open", target="tasks")
        assert call("state")["visible"]
        print("Upstream integration OK", initial["version"], len(fmt["title"]), outputs[0].stat().st_size)
    finally:
        child.stdin.close()
        try:
            child.wait(timeout=15)
        finally:
            if child.poll() is None:
                child.kill()
            server.shutdown()
            server.server_close()
    assert child.returncode == 0, child.returncode


if __name__ == "__main__":
    smoke(Path(sys.argv[1]))
    cold_start(Path(sys.argv[1]))
