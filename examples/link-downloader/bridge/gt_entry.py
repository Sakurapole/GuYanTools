"""GuYanTools entry point. All access to upstream objects stays on the Qt thread."""
import os
import sys
import threading

from gt_profile import configure


def run():
    configure()
    from app import config, logsafe
    if getattr(sys, "frozen", False):
        from app import core_update
        core_update.install_override()
    from app import ks_service
    from app.single_instance import SingleInstance
    from app.gui import MainWindow, QTimer, _setup_logging, proc_job, setup_app
    from gt_actions import Bridge

    class PluginWindow(MainWindow):
        # Software updates need a matching worker, bridge and artifact hashes.
        def _check_app_update(self, clean=True):
            pass

        def show_update(self, rel=None):
            self.notify("请在 GuYanTools 中更新整个插件")

        def _spawn_self(self):
            # A detached process would have no control pipe. Next use starts a fresh instance.
            pass

        def _setup_tray(self):
            self.tray = None

        def closeEvent(self, event):
            if self._really_quit or getattr(self, "_shutting_down", False):
                super().closeEvent(event)
                return
            event.ignore()
            self.hide()
            self._save_tasks()
            self._save_settings()

    # A lock is needed while a previous process is still flushing on plugin reload.
    instance = SingleInstance()
    if not instance.primary:
        instance.close()
        return 2
    try:
        os.makedirs(config.DATA, exist_ok=True)
        if not os.path.exists(config.CONFIG_PATH):
            settings = config.Settings()
            settings.tour_shown = True
            settings.auto_parse_clipboard = False
            settings.hotkey = ""
            settings.check_app_update = settings.check_core_update = False
            # A new user can opt into sending links to a third party in the full window.
            ks_service.save("", False)
            settings.save()
        logsafe.enable_crash_log(config.DATA)
        _setup_logging()
        app = setup_app([sys.argv[0]])
        app.setQuitOnLastWindowClosed(False)
        proc_job.install()
        proc_job.free_children()
        win = PluginWindow(instance)
        win.setWindowTitle("链接解析下载器 · GuYanTools")
        win._guard_exit = True
        app.aboutToQuit.connect(win._shutdown)
        app.commitDataRequest.connect(lambda _: win._shutdown())
        bridge = Bridge(win, sys.stdout.buffer)
        # Keep third-party output and tracebacks off the control channel.
        sys.stdout = sys.stderr
        thread = threading.Thread(target=bridge.read, args=(sys.stdin.buffer,), daemon=True)
        thread.start()
        timer = QTimer(win)
        timer.timeout.connect(lambda: win._ai_tick(instance.ai_requested()))
        timer.start(1000)
        return app.exec()
    finally:
        instance.close()


if __name__ == "__main__":
    raise SystemExit(run())
