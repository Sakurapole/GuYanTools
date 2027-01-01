"""Build in a disposable source export. Keep upstream's PyInstaller and notice checks."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

from upstream import CACHE, ROOT, LOCK, checkout, read_lock, sha

BRIDGE = ROOT / "bridge"


def run(*args, cwd=ROOT, env=None):
    subprocess.run(args, check=True, cwd=cwd, env=env)


def builder(source):
    versions = json.loads((source / "notices/manifest.json").read_text("utf-8"))["windows"]
    go = CACHE / versions["compiler"] / "go/bin"
    if (go / "go.exe").is_file():
        os.environ["PATH"] = str(go) + os.pathsep + os.environ["PATH"]
    if os.environ.get("LINK_DOWNLOADER_PYTHON"):
        return Path(os.environ["LINK_DOWNLOADER_PYTHON"]).resolve(strict=True)
    files = source / "constraints.txt"
    version = versions["pythonVersion"]
    private = CACHE / ("python-" + version) / "tools/python.exe"
    venv = CACHE / ("venv-" + version + "-" + sha(files)[:12])
    python = venv / "Scripts/python.exe"
    if not python.exists():
        run("uv", "venv", "--python", private if private.exists() else version, venv)
    run("uv", "pip", "sync", "--python", python, "--only-binary", ":all:", "--link-mode", "copy", files)
    return python


def prepare(source, work, lock):
    python = builder(source)
    if lock["panTree"] != lock["windows"]["panTree"]:
        # Never use a release engine for newer Go sources.
        run("go", "build", "-tags", "nowebtorrent,purego_utp,nosqlite", "-trimpath",
            "-ldflags", "-s -w", "-o", work / "pan-engine.exe", "./cmd/pan-engine", cwd=source / "pan")
    for file in BRIDGE.glob("*.py"):
        shutil.copyfile(file, source / file.name)
    shutil.copyfile(BRIDGE / "gt_entry.py", source / "main.py")
    agent = source / "agent_main.py"
    agent.write_text("from gt_profile import configure\nconfigure()\n" + agent.read_text("utf-8"), "utf-8")
    # The host starts this console entry hidden. A windowed PyInstaller bootloader can drop stdio.
    spec = source / "build.spec"
    spec.write_text(spec.read_text("utf-8").replace("console=False, upx=False", "console=True, upx=False"), "utf-8")
    return python


def freeze(source, work, lock, dest):
    python = prepare(source, work, lock)
    (work / "assets").mkdir()
    (work / "assets/build-info.txt").write_text("GuYanTools " + lock["commit"], "ascii")
    run(python, "-X", "utf8", "-m", "PyInstaller", "build.spec", "--distpath", work / "dist",
        "--workpath", work / "pyi", "--log-level", "WARN", cwd=source,
        env={**os.environ, "LD_BUILD": str(work), "LD_INSTALL_VERSION": lock["version"]})
    result = work / "dist/链接解析下载器"
    for name in ("LinkDownloader.exe", "LinkDownloaderMCP.exe", "_internal/pan-engine.exe",
                 "_internal/notices/common.txt", "_internal/notices/windows.txt"):
        if not (result / name).is_file():
            raise ValueError(f"Missing upstream build artifact {name}")
    shutil.copytree(work / "ffmpeg", result / "ffmpeg")
    shutil.copytree(result, dest / "engine")
    shutil.copyfile(work / "upstream.zip", dest / "upstream.zip")
    shutil.copyfile(source / "LICENSE", dest / "LICENSE")


def fingerprint():
    h = hashlib.sha256()
    for path in [LOCK, *sorted(BRIDGE.glob("*.py")), Path(__file__), ROOT / "scripts/upstream.py"]:
        h.update(path.name.encode())
        h.update(path.read_bytes())
    return h.hexdigest()


def build():
    lock = read_lock()
    dest = CACHE / "engines" / fingerprint()[:24]
    if not dest.exists():
        dest.parent.mkdir(parents=True, exist_ok=True)
        with checkout(lock) as (source, work), tempfile.TemporaryDirectory(dir=dest.parent) as folder:
            stage = Path(folder) / "pending"
            freeze(source, work, lock, stage)
            inventory = {p.relative_to(stage).as_posix(): sha(p) for p in stage.rglob("*") if p.is_file()}
            (stage / "inventory.json").write_text(json.dumps(inventory, sort_keys=True), "utf-8")
            # Windows scanners can briefly hold DLLs open just after the copy.
            for retry in range(10):
                try:
                    stage.rename(dest)
                    break
                except PermissionError:
                    if retry == 9:
                        raise
                    time.sleep(0.25 * (retry + 1))
    print(dest)


def test():
    lock = read_lock()
    with checkout(lock) as (source, work):
        python = prepare(source, work, lock)
        shutil.copytree(work / "ffmpeg", source / "ffmpeg")
        (source / "pan/bin").mkdir(exist_ok=True)
        shutil.copyfile(work / "pan-engine.exe", source / "pan/bin/pan-engine.exe")
        profile = work / "user"
        profile.mkdir()
        env = {**os.environ, "QT_QPA_PLATFORM": "offscreen", "USERPROFILE": str(profile),
               "APPDATA": str(profile / "roaming"), "LOCALAPPDATA": str(profile / "local")}
        run(python, "-X", "utf8", ROOT / "tests/engine_smoke.py", source, cwd=source, env=env)


if __name__ == "__main__":
    {"build": build, "test": test}[sys.argv[1]]()
