import importlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "studio_node"))
os.environ["STUDIO_TOKEN"] = "blender-pipeline-test-token"
server = importlib.import_module("server")
from blender_mcp import BlenderBridge

discover_blender = server.discover_blender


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


class RealBlenderOpsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.executable = discover_blender()
        if not cls.executable:
            raise unittest.SkipTest("Blender is not installed")

    def test_world_builder_preserves_every_requested_primitive(self):
        shapes = ["box", "sphere", "cylinder", "torus", "cone", "plane"]
        with tempfile.TemporaryDirectory(prefix="hermes-blender-geometry-") as temporary:
            driver = Path(temporary) / "geometry_check.py"
            driver.write_text(
                "import bpy, json, sys\n"
                f"sys.path.insert(0, {str(ROOT / 'studio_node')!r})\n"
                "import blender_ops\n"
                f"shapes = {shapes!r}\n"
                "world = {'objects': ["
                "{'name': 'Primitive ' + shape, 'shape': shape, 'position': [index * 2, 0, 1], 'scale': 1} "
                "for index, shape in enumerate(shapes)]}\n"
                "blender_ops.build_world(world)\n"
                "report = {}\n"
                "for shape in shapes:\n"
                "    obj = bpy.data.objects.get('Primitive ' + shape)\n"
                "    report[shape] = len(obj.data.vertices) if obj and obj.type == 'MESH' else None\n"
                "print('STUDIO_TEST ' + json.dumps(report))\n",
                encoding="utf-8",
            )
            process = subprocess.run(
                [self.executable, "--background", "--python-exit-code", "1", "--python", str(driver)],
                capture_output=True, text=True, timeout=120,
            )
            self.assertEqual(process.returncode, 0, process.stdout + process.stderr)
            line = next(line for line in process.stdout.splitlines() if line.startswith("STUDIO_TEST "))
            report = json.loads(line.removeprefix("STUDIO_TEST "))
            self.assertEqual(report["box"], 8)
            self.assertEqual(report["plane"], 4)
            self.assertGreater(report["sphere"], 100)
            self.assertGreater(report["cylinder"], 16)
            self.assertGreater(report["torus"], 100)
            self.assertGreater(report["cone"], 8)

    def test_real_turntable_renders_with_installed_blender(self):
        with tempfile.TemporaryDirectory(prefix="hermes-blender-turntable-") as temporary:
            root = Path(temporary)
            bridge = BlenderBridge(output_root=root, executable=self.executable)
            result = bridge.render({"objects": []}, {"kind": "turntable", "size": 64, "frames": 24})
            self.assertTrue(result["ok"], result)
            output = Path(result["files"][0]["path"])
            self.assertTrue(output.is_relative_to(root))
            self.assertEqual(output.suffix, ".mp4")
            self.assertGreater(output.stat().st_size, 100)


if __name__ == "__main__":
    unittest.main()
