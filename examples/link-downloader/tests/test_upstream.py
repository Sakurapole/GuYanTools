import contextlib
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from scripts import upstream as up


class Reply(io.BytesIO):
    def __init__(self, data, start=0):
        super().__init__(data)
        self.status = 206 if start else 200
        self.headers = {"Content-Range": f"bytes {start}-7/8"}


class UpdateTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.dir = Path(temp.name)
        self.lock = up.read_lock()

    def test_pins_reject_other_origins_traversal_and_unbounded_refs(self):
        for field, value in (("commit", "main"), ("repository", "https://example.org"), ("version", "../x")):
            with self.subTest(field), self.assertRaises(ValueError):
                up.validate_lock({**self.lock, field: value})
        self.lock["windows"]["file"] = "../overwritten"
        with self.assertRaises(ValueError):
            up.validate_lock(self.lock)
        for ref in ("--upload-pack=bad", "../main", "v2.9.9 && cmd", "refs/heads/devel"):
            with self.assertRaises(ValueError):
                up.resolve(ref)

    def test_resume_and_verify_before_promoting(self):
        win = dict(self.lock["windows"], sha256=hashlib.sha256(b"12345678").hexdigest())
        with patch.object(up, "CACHE", self.dir), patch.object(
                up.urllib.request, "urlopen", side_effect=[Reply(b"1234"), Reply(b"5678", 4)]) as fetch:
            file = up.portable(win)
            self.assertEqual(file.read_bytes(), b"12345678")
            self.assertEqual(fetch.call_args.args[0].get_header("Range"), "bytes=4-")
            self.assertEqual(file, up.portable(win))
            self.assertEqual(fetch.call_count, 2)
            file.write_bytes(b"tampered")
            with self.assertRaisesRegex(ValueError, "Bad cached"):
                up.portable(win)
            self.assertEqual(file.read_bytes(), b"tampered")

    def test_bad_release_does_not_replace_pin(self):
        lock = self.dir / "upstream.lock.json"
        lock.write_text(json.dumps(self.lock), "utf-8")
        original = lock.read_bytes()
        with patch.object(up, "LOCK", lock), patch.object(up, "checkout", side_effect=ValueError("bad archive")):
            with self.assertRaisesRegex(ValueError, "bad archive"):
                up.sync({**self.lock, "commit": "0" * 40})
        self.assertEqual(original, lock.read_bytes())
        with patch.object(up, "LOCK", lock), patch.object(up, "checkout", return_value=contextlib.nullcontext()):
            up.sync({**self.lock, "commit": "1" * 40})
        self.assertEqual(json.loads(lock.read_bytes())["commit"], "1" * 40)

    def test_changed_pan_tree_never_copies_an_old_release_engine(self):
        archive = self.dir / "portable.zip"
        tools = self.dir / "tools"
        tools.mkdir()
        digest = hashlib.sha256(b"media").hexdigest()
        (tools / "ffmpeg.json").write_text(json.dumps({"sha256": {"ffmpeg.exe": digest}}))
        with ZipFile(archive, "w") as z:
            z.writestr("release/_internal/pan-engine.exe", b"pan")
            z.writestr("release/ffmpeg/ffmpeg.exe", b"media")
            z.writestr("release/other.exe", b"should not be extracted")
        for build_from_source in (True, False):
            out = self.dir / str(build_from_source)
            out.mkdir()
            up.extract_components(archive, self.dir, out, build_from_source)
            self.assertEqual((out / "pan-engine.exe").exists(), not build_from_source)
            self.assertEqual((out / "ffmpeg/ffmpeg.exe").read_bytes(), b"media")
            self.assertFalse((out / "other.exe").exists())

    def test_api_drift_is_reported_before_build(self):
        (self.dir / "app").mkdir()
        (self.dir / "app/gui.py").write_text("class Window: pass")
        with self.assertRaisesRegex(ValueError, "Adapter review required"):
            up.check_api(self.dir, self.lock)
