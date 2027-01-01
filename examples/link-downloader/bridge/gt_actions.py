"""Translate a closed set of actions into the Windows app's existing workflows."""
import json
import os
import re
import secrets
import threading
import time
from pathlib import Path

from PySide6.QtCore import QObject, QTimer, Signal
from PySide6.QtWidgets import QApplication
from shiboken6 import isValid

from app import APP_VERSION, core, pan
from app.config import ffmpeg_dir
from app.tg import has_tg_link


class Rejected(Exception):
    """Only these messages may cross the pipe."""


def label(value, default=""):
    # Titles can be supplied by a website or fall back to a signed URL.
    text = " ".join(str(value or "").split())
    if re.search(r"(?i)(?:https?://|magnet:|(?:cookie|token|pwd|password|authorization|提取码)\s*[:=：])", text):
        return default
    return text[:120] or default


def handle(obj):
    # Some upstream IDs are per-process counters or include a private share ID.
    if not hasattr(obj, "_gt_id"):
        obj._gt_id = secrets.token_hex(12)
    return obj._gt_id


def options(row):
    combo = row.combo
    if row.state != "ok" or row.pending_render or combo is None or not isValid(combo):
        return []
    return [{"index": i, "title": label(combo.itemText(i), "默认格式")}
            for i in range(combo.count()) if combo.itemData(i) is not None]


def describe_result(kind, obj):
    item = {"id": handle(obj), "kind": kind, "options": [], "selected": -1}
    if kind == "media":
        video = obj.video
        formats = options(obj)
        state = "paused" if obj.held else obj.state
        item.update(title=label(getattr(video, "title", None) or getattr(obj.collection, "title", None)
                                or obj.title, "分享链接"),
                    source=label(getattr(video, "platform", None), "媒体"), state=state,
                    live=bool(video and video.info.get("is_live")),
                    options=formats[:80], selected=obj.combo.currentIndex() if formats else -1)
    elif kind == "sniff":
        item.update(title="网页资源", source="网页嗅探", state=obj.state)
    else:
        # Never return the share object, extraction code, session or private chat title.
        name = pan.PROVIDERS.get(obj.provider, "网盘")
        item.update(title="选择内容" if obj.state == "list" else "分享链接", source=name, state=obj.state)
    return item


def describe_task(kind, obj, engine):
    if kind == "media":
        return dict(id=handle(obj), kind=kind, title=label(obj.video.title, "媒体文件"),
                    source=label(obj.video.platform, "媒体"), state=obj.status,
                    live=obj.live, done=obj.downloaded, total=obj.total, speed=obj.speed,
                    progress=obj.post if obj.post is not None else obj.progress)
    stats = obj.stats(engine)
    state = next((key for key in ("running", "queued", "failed", "paused") if stats[key]),
                 "done" if obj.state == "done" or stats["done"] else "queued")
    progress = stats["downloaded"] / stats["size"] if stats["size"] else 0
    return dict(id=handle(obj), kind=kind, title=f"{stats['files']} 个文件",
                source=label(obj.provider_name, "网盘"), state=state, live=False,
                done=stats["downloaded"], total=stats["size"], speed=stats["speed"], progress=progress)


class Bridge(QObject):
    incoming = Signal(object)
    disconnected = Signal()

    def __init__(self, win, output):
        super().__init__(win)
        self.win, self.output = win, output
        self.incoming.connect(self.process)
        self.disconnected.connect(win._shutdown)

    def read(self, stream):
        try:
            while line := stream.readline(640 * 1024):
                if not line.endswith(b"\n"):
                    break
                self.incoming.emit(json.loads(line))
        except (OSError, ValueError):
            pass
        finally:
            # Even if Qt is blocked in a native dialog, don't orphan it on host exit.
            watchdog = threading.Timer(12, os._exit, args=(1,))
            watchdog.daemon = True
            watchdog.start()
            self.disconnected.emit()

    def send(self, data=None, message=None):
        reply = {"ok": False, "message": message} if message else {"ok": True, "data": data}
        line = json.dumps(reply, ensure_ascii=False, allow_nan=False).encode("utf-8") + b"\n"
        if len(line) > 700 * 1024:
            raise Rejected("当前结果较多，请在完整窗口中查看")
        try:
            self.output.write(line)
            self.output.flush()
        except OSError:
            self.win._shutdown()

    def results(self):
        win = self.win
        return ([("media", row) for row in win.rows.values()] +
                [("pan", card) for card in win.pan_cards.values() if isValid(card)] +
                [("tg", card) for card in win.tg_cards.values() if isValid(card)] +
                [("sniff", card) for card in win.sniff_cards if isValid(card)])

    def tasks(self):
        return ([("media", task) for task in self.win.manager.tasks] +
                [("pan", batch) for batch in self.win.pan_batches.values() if batch.state != "cleared"])

    def state(self, args):
        win = self.win
        results, tasks = self.results(), self.tasks()
        offset = args.get("offset", 0)
        if type(offset) is not int or offset < 0:
            raise Rejected("无效的页码")
        entries = tasks if args.get("view") == "tasks" else results
        page = entries[max(0, len(entries) - offset - 8):len(entries) - offset][::-1] if offset < len(entries) else []
        items = ([describe_task(kind, obj, win.pan) for kind, obj in page] if entries is tasks
                 else [describe_result(kind, obj) for kind, obj in page])
        return dict(running=True, version=APP_VERSION, visible=win.isVisible(),
                    directory=Path(win.settings.download_dir).name,
                    ffmpeg=bool(ffmpeg_dir()), pan="ready" if win.pan.alive else "failed" if win.pan.error else "starting",
                    results=len(results), tasks=len(tasks), items=items,
                    pending=any(win._queued(r) for r in win.rows.values()),
                    held=any(r.held or r.again for r in win.rows.values()))

    def process(self, request, deadline=None):
        try:
            method, args = request["method"], request["payload"]
            if method == "link.state":
                self.send(self.state(args))
                return
            # MainWindow starts pan-engine asynchronously. A submission can be
            # the first RPC, before the initial startup timer has even fired.
            if not self.win.pan.alive:
                text = core.unwrap_links(args["text"]) if method == "link.submit" else ""
                needs_pan = (pan.has_pan_link(text) or has_tg_link(text)
                             or (method == "link.open" and args.get("target") in ("telegram", "torrent")))
                if needs_pan:
                    deadline = deadline or time.monotonic() + 15
                    if self.win.pan.error or time.monotonic() >= deadline:
                        raise Rejected("网盘引擎未就绪，请打开完整窗口检查后重试")
                    QTimer.singleShot(100, lambda: self.process(request, deadline))
                    return
            modal = QApplication.activeModalWidget()
            if modal:
                modal.raise_()
                modal.activateWindow()
                raise Rejected("请先处理完整窗口中的对话框")
            if method == "link.submit":
                text = args["text"]
                if not text.strip() or len(text.encode()) > 96 * 1024 or "\0" in text:
                    raise Rejected("请输入有效的分享文本")
                # This callback can run asynchronously after pan-engine detects a share.
                self.win._submit_text(text, self.submitted, preserve=True, homepage=True)
                return
            if method == "link.directory":
                if not self.win._set_dir(args["directory_path"]):
                    raise Rejected("所选目录不可写，请重新选择")
            elif method == "link.open":
                self.open(args.get("target"))
            elif method == "link.result":
                self.result(args)
            elif method == "link.task":
                self.task(args)
            else:
                raise Rejected("不支持的操作")
            self.send({"accepted": True})
        except Rejected as exc:
            self.send(message=str(exc))
        except Exception:
            self.send(message="操作未完成，请在完整窗口中检查结果和任务")

    def submitted(self, stats):
        if not stats or not stats.total:
            self.send(message="未识别到可用链接，请检查分享文本或在完整窗口查看提示")
            return
        self.win._notify_submitted(stats)
        self.send({"total": stats.total, "added": stats.added})

    def open(self, target):
        win = self.win
        routes = {
            "main": lambda: win._go("parse"),
            "history": lambda: win._go("history"),
            "favorites": lambda: win._go("favorites"),
            "tasks": lambda: win._go("tasks"),
            "settings": lambda: win._open_settings("download"),
            "accounts": lambda: win._open_settings("network"),
            "torrent": win._open_torrent_files,
            "qr": win._qr_pick_files,
            "text": win._import_links,
            "telegram": win.tg_pick_channel,
            "sniff": win.sniff_prompt,
            "quality": win._batch_quality,
            "folder": win._open_dir,
        }
        if target not in routes:
            raise Rejected("不支持的入口")
        if target != "folder":
            win._show_from_tray()
        # Never block RPC waiting for the user to finish a file chooser or login.
        QTimer.singleShot(0, routes[target])

    @staticmethod
    def find(entries, key):
        for kind, obj in entries:
            if handle(obj) == key:
                return kind, obj
        raise Rejected("项目已变化，请刷新后重试")

    def result(self, args):
        win, action = self.win, args["action"]
        if action == "all":
            win._show_from_tray()
            win._show_results()
            QTimer.singleShot(0, win._download_all)
            return
        if action == "pause":
            win._hold_queued()
            return
        if action == "resume":
            win._go_on()
            return
        kind, row = self.find(self.results(), args.get("id"))
        if action == "details":
            win._show_from_tray()
            win._show_results()
            card = row.card if kind == "media" else row
            QTimer.singleShot(50, lambda: isValid(card) and win.res_scroll.ensureWidgetVisible(card, 0, 40))
            return
        if kind != "media":
            raise Rejected("请在完整窗口中选择文件")
        if action == "retry" and row.state == "error":
            win._look_again(row.token)
            return
        if action in ("select", "download") and row.state == "ok":
            index = args.get("index")
            choice = next((o for o in options(row) if o["index"] == index), None)
            if type(index) is not int or not choice or choice["title"] != args.get("title"):
                raise Rejected("可用格式已变化，请重新选择")
            row.combo.setCurrentIndex(index)
            row.picked = row.combo.currentData().selection
            win._update_res_label()
            if action == "download" and not win._download_row(row.token, quiet=True):
                raise Rejected("此格式已加入、已下载或需要进一步选择，请查看完整窗口")
            return
        raise Rejected("结果状态已变化，请刷新后重试")

    def task(self, args):
        win, action = self.win, args["action"]
        if action in ("pauseAll", "resumeAll"):
            (win._pause_all if action == "pauseAll" else win._resume_all)()
            return
        kind, obj = self.find(self.tasks(), args.get("id"))
        if kind == "pan":
            if action == "pause":
                win.pan_pause_batch(obj)
            elif action == "resume":
                win.pan_resume_batch(obj)
            else:
                raise Rejected("请在完整窗口中管理这组任务")
            return
        if action == "pause" and obj.status in (core.RUNNING, core.QUEUED):
            win.manager.pause(obj)
        elif action == "resume" and obj.status in (core.PAUSED, core.FAILED, core.CANCELED):
            win.manager.resume(obj)
        elif action == "cancel" and not obj.live and obj.status in (core.RUNNING, core.QUEUED, core.PAUSED):
            win.manager.cancel(obj)
        elif action == "reveal" and obj.status in (core.DONE, core.EXISTS):
            win.reveal(obj.filepath or obj.out_dir)
        else:
            raise Rejected("任务状态已变化，请刷新后重试")
