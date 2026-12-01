import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "py_modules"))

import update_recovery


class TestLogger:
    def __init__(self):
        self.messages = []

    def exception(self, message):
        self.messages.append(("exception", message))

    def critical(self, message):
        self.messages.append(("critical", message))


class UpdateRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.plugin_dir = self.root / "plugin"
        self.runtime_dir = self.root / "runtime"
        self.update_temp_dir = self.runtime_dir / "temporary-update"
        self.backup_root = self.update_temp_dir / "backup"
        self.plugin_dir.mkdir()
        self.runtime_dir.mkdir()
        self.update_temp_dir.mkdir()
        self.backup_root.mkdir()
        self.logger = TestLogger()

    def write_backup(self, index, content):
        path = self.backup_root / str(index)
        path.write_bytes(content)
        return str(path)

    def test_restores_all_touched_files_after_partial_copy(self):
        (self.plugin_dir / "first.bin").write_bytes(b"new first")
        (self.plugin_dir / "second.bin").write_bytes(b"partial second")
        backups = [
            self.write_backup(0, b"original first"),
            self.write_backup(1, b"original second"),
        ]
        files = [
            (("first.bin",), "staged-first"),
            (("second.bin",), "staged-second"),
        ]

        failures, recovery_dir, preserve_error = update_recovery.rollback_update_files(
            str(self.plugin_dir), files, backups, 1, str(self.backup_root),
            str(self.runtime_dir), self.logger,
        )

        self.assertEqual(failures, [])
        self.assertIsNone(recovery_dir)
        self.assertIsNone(preserve_error)
        self.assertEqual((self.plugin_dir / "first.bin").read_bytes(), b"original first")
        self.assertEqual((self.plugin_dir / "second.bin").read_bytes(), b"original second")

    def test_removes_a_partially_created_new_file(self):
        (self.plugin_dir / "new.bin").write_bytes(b"partial")
        files = [(("new.bin",), "staged-new")]

        failures, recovery_dir, preserve_error = update_recovery.rollback_update_files(
            str(self.plugin_dir), files, [None], 0, str(self.backup_root),
            str(self.runtime_dir), self.logger,
        )

        self.assertEqual(failures, [])
        self.assertIsNone(recovery_dir)
        self.assertIsNone(preserve_error)
        self.assertFalse((self.plugin_dir / "new.bin").exists())

    def test_preserves_backup_and_manifest_when_restore_fails(self):
        (self.plugin_dir / "broken.bin").write_bytes(b"partial new data")
        backup_path = self.write_backup(0, b"original data")
        files = [(("broken.bin",), "staged-broken")]

        with mock.patch.object(
            update_recovery.shutil,
            "copyfileobj",
            side_effect=OSError("simulated restore failure"),
        ):
            failures, recovery_dir, preserve_error = update_recovery.rollback_update_files(
                str(self.plugin_dir), files, [backup_path], 0, str(self.backup_root),
                str(self.runtime_dir), self.logger,
            )

        self.assertEqual(failures, ["broken.bin"])
        self.assertIsNone(preserve_error)
        self.assertIsNotNone(recovery_dir)
        recovery = Path(recovery_dir)
        self.assertTrue(recovery.is_dir())
        self.assertEqual((recovery / "0").read_bytes(), b"original data")
        manifest = json.loads((recovery / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["files"][0]["path"], "broken.bin")
        self.assertTrue(manifest["files"][0]["restore_failed"])
        self.assertFalse(self.backup_root.exists())
        self.assertTrue(any(kind == "critical" for kind, _ in self.logger.messages))

        # Simulate TemporaryDirectory cleanup after the updater returns.
        shutil.rmtree(self.update_temp_dir)
        self.assertTrue(recovery.is_dir())
        self.assertEqual((recovery / "0").read_bytes(), b"original data")


if __name__ == "__main__":
    unittest.main()
