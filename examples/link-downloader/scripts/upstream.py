"""Pin the Windows release and the complete upstream source independently of our adapter."""
import argparse
import ast
import contextlib
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import urllib.error
import urllib.request
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache"
GIT = CACHE / "source.git"
LOCK = Path(os.environ.get("GT_LINK_CANDIDATE", ROOT)) / "upstream.lock.json"
PROJECT = "MoyerZhang-Claude/link-downloader"
REPOSITORY = "https://github.com/" + PROJECT
VERSION = r"\d+(?:\.\d+){1,4}(?:-preview\.[1-9]\d*)?"
COMMIT = r"[0-9a-f]{40}"
# Fail before touching the lock when a required user action moves upstream.
METHODS = {
    "gui": "setup_app _go _set_dir _open_dir _show_from_tray _open_settings _shutdown _pause_all _resume_all",
    "results_page": "_submit_text _notify_submitted _download_row _download_all _download_section "
                    "_open_torrent_files _import_links _qr_pick_files _batch_quality _look_again _show_results",
    "kept_results": "_queued _hold_queued _go_on",
    "tg": "has_tg_link",
    "tg_ui": "tg_pick_channel tg_detect",
    "pan_ui": "pan_pause_batch pan_resume_batch",
    "sniff_ui": "sniff_prompt",
    "pan": "start stop stats has_pan_link",
    "core/manager": "add pause resume cancel",
}


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def git(*args):
    return subprocess.check_output(["git", "--git-dir", str(GIT), *args]).decode().strip()


def object_id(rev):
    return git("rev-parse", "--verify", "--end-of-options", rev)


def resolve(ref):
    if not re.fullmatch(f"main|v{VERSION}|{COMMIT}", ref):
        raise ValueError("Expected main, a vX.Y.Z tag or a full commit ID")
    if not GIT.exists():
        subprocess.run(["git", "init", "--bare", "--quiet", str(GIT)], check=True)
    if re.fullmatch(COMMIT, ref):
        known = subprocess.run(["git", "--git-dir", str(GIT), "rev-parse", "--verify", "--quiet",
                                ref + "^{commit}"], stdout=subprocess.PIPE, check=False)
        if known.returncode == 0 and known.stdout.decode().strip() == ref:
            return ref
    remote = "refs/heads/main" if ref == "main" else "refs/tags/" + ref if ref.startswith("v") else ref
    git("fetch", "--no-tags", "--depth=1", REPOSITORY + ".git", remote)
    commit = object_id("FETCH_HEAD^{commit}")
    if re.fullmatch(COMMIT, ref) and ref != commit:
        raise ValueError("The fetched commit does not match the pin")
    return commit


def validate_lock(lock):
    win = lock["windows"]
    if (lock["repository"] != REPOSITORY or not re.fullmatch(VERSION, lock["version"])
            or not re.fullmatch("v" + VERSION, win["tag"])
            or win["file"] != f"LinkDownloader-{win['tag'][1:]}-windows.zip"
            or not re.fullmatch("[0-9a-f]{64}", win["sha256"])
            or any(not re.fullmatch(COMMIT, row[k]) for row in (lock, win) for k in ("commit", "panTree"))):
        raise ValueError("Invalid upstream pin")


def read_lock():
    lock = json.loads(LOCK.read_text("utf-8"))
    validate_lock(lock)
    return lock


def latest(ref):
    pinned_tag = re.fullmatch("v" + VERSION, ref) is not None
    endpoint = "https://api.github.com/repos/" + PROJECT + "/releases/" + ("tags/" + ref if pinned_tag else "latest")
    fallback = None
    try:
        with urllib.request.urlopen(endpoint, timeout=40) as response:
            release = json.load(response)
    except urllib.error.HTTPError as exc:
        if exc.code not in (403, 429):
            raise
        # A rate limit must not force a new trust decision. Only reuse an existing digest
        # when both GitHub's release redirect and the Git tag still match its pin.
        win = read_lock()["windows"]
        fallback = win["commit"]
        if pinned_tag:
            same = ref == win["tag"]
        else:
            with urllib.request.urlopen(urllib.request.Request(REPOSITORY + "/releases/latest", method="HEAD"),
                                        timeout=40) as response:
                same = response.url == f"{REPOSITORY}/releases/tag/{win['tag']}"
        if not same:
            raise ValueError("GitHub rate limited the new release digest. Retry after the reset.") from exc
        release = dict(tag_name=win["tag"], assets=[dict(name=win["file"], digest="sha256:" + win["sha256"])])
    tag = release["tag_name"]
    release_id = resolve(tag)
    if (fallback and release_id != fallback) or (pinned_tag and tag != ref):
        raise ValueError("Unexpected upstream release tag or commit")
    name = f"LinkDownloader-{tag[1:]}-windows.zip"
    asset = next((a for a in release["assets"] if a["name"] == name), None)
    if not asset or not (asset.get("digest") or "").startswith("sha256:"):
        raise ValueError("No checksummed Windows portable release found")
    commit = release_id if ref in ("release", tag) else resolve(ref)
    source = git("show", commit + ":app/__init__.py")
    version = next(ast.literal_eval(node.value) for node in ast.parse(source).body
                   if isinstance(node, ast.Assign) and getattr(node.targets[0], "id", "") == "APP_VERSION")
    lock = dict(repository=REPOSITORY, commit=commit, version=version, panTree=object_id(commit + ":pan"),
                windows=dict(tag=tag, commit=release_id, panTree=object_id(release_id + ":pan"),
                             file=name, sha256=asset["digest"][7:]))
    validate_lock(lock)
    if object_id(commit + ":tools/ffmpeg.json") != object_id(release_id + ":tools/ffmpeg.json"):
        raise ValueError("FFmpeg changed ahead of the release. Sync --ref release or update the verified FFmpeg input.")
    return lock


def portable(win):
    url = f"{REPOSITORY}/releases/download/{win['tag']}/{win['file']}"
    return download(url, win["file"], win["sha256"])


def download(url, name, expected):
    CACHE.mkdir(parents=True, exist_ok=True)
    file = CACHE / name
    if file.exists():
        if sha(file) != expected:
            raise ValueError(f"Bad cached Windows ZIP. Check and move it aside: {file}")
        return file
    with tempfile.TemporaryDirectory(dir=CACHE) as folder:
        temp = Path(folder) / "release.zip"
        print(f"Downloading {url}", flush=True)
        # Resume interrupted transfers, including early EOF without a transport error.
        for attempt in range(3):
            offset = temp.stat().st_size if temp.exists() else 0
            request = urllib.request.Request(url, headers={"Range": f"bytes={offset}-"} if offset else {})
            try:
                with urllib.request.urlopen(request, timeout=120) as response:
                    resume = response.status == 206
                    if resume and not response.headers.get("Content-Range", "").startswith(f"bytes {offset}-"):
                        raise ValueError("Invalid server range")
                    with temp.open("ab" if resume else "wb") as out:
                        shutil.copyfileobj(response, out)
                if sha(temp) == expected:
                    break
            except (OSError, http.client.IncompleteRead):
                if attempt == 2:
                    raise
        if sha(temp) != expected:
            raise ValueError("Windows ZIP SHA-256 mismatch")
        temp.replace(file)
    return file


def check_api(root, lock):
    for module, names in METHODS.items():
        tree = ast.parse((root / "app" / (module + ".py")).read_text("utf-8"))
        methods = {item.name: item for item in ast.walk(tree) if isinstance(item, ast.FunctionDef)}
        missing = set(names.split()) - set(methods)
        if missing:
            raise ValueError(f"Adapter review required: {module} no longer defines {sorted(missing)}")
        if module == "results_page":
            args = methods["_submit_text"].args
            if not {"text", "done", "preserve", "homepage"} <= {a.arg for a in args.args + args.kwonlyargs}:
                raise ValueError("Upstream link submission contract changed")
    if f"APP_VERSION = '{lock['version']}'" not in (root / "app/__init__.py").read_text("utf-8"):
        raise ValueError("Unexpected APP_VERSION")
    spec = (root / "build.spec").read_text("utf-8")
    if spec.count("console=False, upx=False") != 1 or "notices.check_analysis(" not in spec:
        raise ValueError("Inspect the updated PyInstaller recipe before building")
    for file in ("agent_main.py", "pan/go.mod", "tools/ffmpeg.json", "notices/manifest.json", "constraints.txt"):
        if not (root / file).is_file():
            raise ValueError("Missing upstream input " + file)


def extract_components(archive, root, work, source_pan):
    ffmpeg = json.loads((root / "tools/ffmpeg.json").read_text("utf-8"))["sha256"]
    with ZipFile(archive) as bundle:
        entries = [n for n in bundle.namelist() if n.endswith("/_internal/pan-engine.exe")]
        if len(entries) != 1:
            raise ValueError("Unexpected portable distribution layout")
        prefix = entries[0].removesuffix("_internal/pan-engine.exe")
        for name, digest in ffmpeg.items():
            if not re.fullmatch(r"[-.\w]+", name) or name in (".", ".."):
                raise ValueError("Invalid FFmpeg file name")
            target = work / "ffmpeg" / name
            target.parent.mkdir(exist_ok=True)
            with bundle.open(prefix + "ffmpeg/" + name) as src, target.open("xb") as out:
                shutil.copyfileobj(src, out)
            if sha(target) != digest:
                raise ValueError("FFmpeg checksum mismatch: " + name)
        if not source_pan:
            with bundle.open(entries[0]) as src, (work / "pan-engine.exe").open("xb") as out:
                shutil.copyfileobj(src, out)


@contextlib.contextmanager
def checkout(lock):
    """Never run build tools in a developer checkout or reuse a modified source tree."""
    validate_lock(lock)
    for row in (lock, lock["windows"]):
        if object_id(resolve(row["commit"]) + ":pan") != row["panTree"]:
            raise ValueError("pan/ does not match its locked Git tree")
    archive = portable(lock["windows"])
    with tempfile.TemporaryDirectory(prefix="link-") as folder:
        work = Path(folder)
        root = work / "source"
        source = work / "upstream.zip"
        git("archive", "--format=zip", "--output=" + str(source), lock["commit"])
        with ZipFile(source) as bundle:
            bundle.extractall(root)
        check_api(root, lock)
        extract_components(archive, root, work, lock["panTree"] != lock["windows"]["panTree"])
        yield root, work


def sync(lock):
    with checkout(lock):
        pass
    if lock != read_lock():
        with tempfile.TemporaryDirectory(dir=LOCK.parent) as folder:
            staged = Path(folder) / LOCK.name
            staged.write_text(json.dumps(lock, indent=2) + "\n", encoding="utf-8", newline="\n")
            staged.replace(LOCK)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["check", "sync", "prepare"])
    parser.add_argument("--ref", default="main", help="main, release, vX.Y.Z or full commit ID")
    args = parser.parse_args()
    current = read_lock()
    new = current if args.command == "prepare" else latest(args.ref)
    print(f"{current['version']} {current['commit']} -> {new['version']} {new['commit']}")
    print("Windows release:", new["windows"]["tag"], "pan:",
          "matched" if new["panTree"] == new["windows"]["panTree"] else "build from source")
    if new != current:
        resolve(current["commit"])
        print(git("diff", "--stat", current["commit"], new["commit"], "--", "app", "link_agent", "pan",
                  "tools", "build.spec", "requirements.txt", "constraints.txt", "notices"))
    if args.command == "sync":
        sync(new)
        print("Verified and pinned. Review the lock diff, then test and pack.")
    if args.command == "prepare":
        with checkout(current) as (root, _):
            versions = json.loads((root / "notices/manifest.json").read_text("utf-8"))["windows"]
            print(f"Verified. Toolchain: Python {versions['pythonVersion']} and {versions['compiler']}")


if __name__ == "__main__":
    main()
