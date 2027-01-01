"""Give both upstream entry points the same private profile, even with the host's minimal env."""
import ctypes
import os
from pathlib import Path


def folder(key, csidl):
    if not os.environ.get(key):
        buffer = ctypes.create_unicode_buffer(260)
        if ctypes.windll.shell32.SHGetFolderPathW(None, csidl, None, 0, buffer) or not buffer.value:
            raise OSError("Windows user folder unavailable")
        os.environ[key] = buffer.value
    return Path(os.environ[key])


def configure():
    folder("USERPROFILE", 0x28)
    folder("LOCALAPPDATA", 0x1C)
    roaming = folder("APPDATA", 0x1A)
    suffix = Path("GuYanTools", "plugin-data", "guyantools.link-downloader")
    if not roaming.is_absolute():
        raise OSError("Invalid Windows profile")
    if roaming.parts[-3:] != suffix.parts:
        roaming /= suffix
    os.environ["APPDATA"] = str(roaming)
    os.environ.setdefault("SystemDrive", roaming.drive)
    return roaming
