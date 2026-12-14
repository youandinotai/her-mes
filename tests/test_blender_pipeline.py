import importlib
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "studio_node"))
os.environ["STUDIO_TOKEN"] = "blender-pipeline-test-token"
server = importlib.import_module("server")


class BlenderDiscoveryTests(unittest.TestCase):
    def test_environment_path_has_priority(self):
        with tempfile.TemporaryDirectory() as directory:
            executable = Path(directory) / "blender.exe"
            executable.write_bytes(b"")
            with mock.patch.dict(os.environ, {"BLENDER_PATH": str(executable)}):
                with mock.patch.object(server.shutil, "which", return_value="C:/other/blender.exe"):
                    self.assertEqual(server.discover_blender(), str(executable))

    def test_standard_windows_install_is_used_when_path_is_empty(self):
        with tempfile.TemporaryDirectory() as directory:
            executable = Path(directory) / "Blender 5.3" / "blender.exe"
            executable.parent.mkdir()
            executable.write_bytes(b"")
            with mock.patch.dict(os.environ, {"BLENDER_PATH": ""}, clear=False):
                with mock.patch.object(server.shutil, "which", return_value=None):
                    with mock.patch.object(server, "BLENDER_CANDIDATES", [executable]):
                        self.assertEqual(server.discover_blender(), str(executable))

    def test_missing_executables_are_not_returned(self):
        with mock.patch.dict(os.environ, {"BLENDER_PATH": "C:/missing/blender.exe"}, clear=False):
            with mock.patch.object(server.shutil, "which", return_value=None):
                with mock.patch.object(server, "BLENDER_CANDIDATES", []):
                    self.assertEqual(server.discover_blender(), "")


class BlenderSourceContractTests(unittest.TestCase):
    def test_scene_has_detail_assemblies_and_verified_avatar_import(self):
        source = (ROOT / "studio_node" / "blender_ops.py").read_text(encoding="utf-8")
        for name in ("import_mannequin", "build_console", "build_display_wall", "build_cable"):
            self.assertIn("def " + name, source)
        self.assertIn("mannequin_pipeline.inspect", source)
        self.assertIn("assetReport", source)
        self.assertIn("sys.path.insert", source)
        server_source = (ROOT / "studio_node" / "server.py").read_text(encoding="utf-8")
        self.assertIn('"--python-exit-code", "1"', server_source)

    def test_character_fallback_is_explicitly_labelled(self):
        source = (ROOT / "studio_node" / "blender_ops.py").read_text(encoding="utf-8")
        self.assertIn("diagnostic_blockout", source)
        self.assertNotIn('body("cylinder", (0, 0, 1.2)', source)


if __name__ == "__main__":
    unittest.main()
