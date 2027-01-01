"""Optional private build tools for Windows. No machine-wide installation or PATH change."""
import shutil
import tempfile
from pathlib import Path
from zipfile import ZipFile

from upstream import CACHE, download

# Versions required by the pinned upstream notices/manifest.json. A developer
# can also provide matching tools and omit this preparation step.
PYTHON = "3.13.16"
GO = "1.27.0"


def unpack(archive, dest, program):
    if (dest / program).is_file():
        return
    with tempfile.TemporaryDirectory(dir=CACHE) as temp:
        source = Path(temp) / "extract"
        with ZipFile(archive) as bundle:
            bundle.extractall(source)
        if not (source / program).is_file():
            raise ValueError(f"{program} missing from {archive.name}")
        source.rename(dest)


if __name__ == "__main__":
    if not shutil.which("uv"):
        raise SystemExit("Install uv first, or use LINK_DOWNLOADER_PYTHON and a matching Go installation")
    name = f"python.{PYTHON}.nupkg"
    package = download(f"https://api.nuget.org/v3-flatcontainer/python/{PYTHON}/{name}", name,
                       "95fad176338f1d6a799e45946488063f4aa61764e6cff2f132ddeffbf7a04c34")
    unpack(package, CACHE / ("python-" + PYTHON), "tools/python.exe")
    name = f"go{GO}.windows-amd64.zip"
    digest = "f0c0a0d33ba94f4d2c5dbc887334ce678b21813504ddb3aafcb06e60a5a667c4"
    try:
        package = download("https://go.dev/dl/" + name, name, digest)
    except OSError:
        package = download("https://mirrors.aliyun.com/golang/" + name, name, digest)
    unpack(package, CACHE / ("go" + GO), "go/bin/go.exe")
    print("Private build tools ready in", CACHE)
