import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "studio_node"))

import blender_mcp


class BlenderBridgeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def bridge(self):
        return blender_mcp.BlenderBridge(output_root=self.root, executable="fake-blender")

    @staticmethod
    def completed(command, **kwargs):
        spec = Path(command[-2])
        out = Path(command[-1])
        json.loads(spec.read_text(encoding="utf-8"))
        (out / "scene.glb").write_bytes(b"glTF-test")
        return subprocess.CompletedProcess(command, 0, "STUDIO_RESULT {}", "")

    def test_status_does_not_launch_blender(self):
        with mock.patch.object(blender_mcp.subprocess, "run") as run:
            status = self.bridge().status()
        self.assertTrue(status["available"])
        self.assertEqual(status["blender"], "fake-blender")
        run.assert_not_called()

    def test_defaults_and_file_digests(self):
        def fake_run(command, **kwargs):
            spec = Path(command[-2])
            out = Path(command[-1])
            payload = json.loads(spec.read_text(encoding="utf-8"))
            self.assertEqual(payload["kind"], "scene_glb")
            self.assertEqual(payload["options"], {})
            artifact = out / "scene.glb"
            artifact.write_bytes(b"glTF-test")
            return subprocess.CompletedProcess(command, 0, "STUDIO_RESULT " + json.dumps({"assetReport": [{"rigged": True}]}), "")

        with mock.patch.object(blender_mcp.subprocess, "run", side_effect=fake_run) as run:
            result = self.bridge().render({"objects": []})
        self.assertTrue(result["ok"])
        self.assertEqual(result["files"][0]["sha256"], hashlib.sha256(b"glTF-test").hexdigest())
        self.assertEqual(result["files"][0]["sizeBytes"], 9)
        self.assertEqual(result["assetReport"], [{"rigged": True}])
        command = run.call_args.args[0]
        self.assertIn("--python-exit-code", command)
        self.assertNotIn("python_code", json.dumps(command))

    def test_bounds_and_unknown_options_are_refused_before_launch(self):
        cases = [
            {"kind": "vrm"},
            {"size": 4096},
            {"frames": 1000},
            {"python_code": "print('no')"},
        ]
        for options in cases:
            with self.subTest(options=options), mock.patch.object(blender_mcp.subprocess, "run") as run:
                result = self.bridge().render({}, options)
                self.assertFalse(result["ok"])
                run.assert_not_called()

    def test_world_and_adult_lane_are_refused_before_launch(self):
        for world in ([], {"lane": "nsfw"}, {"adult": True}):
            with self.subTest(world=world), mock.patch.object(blender_mcp.subprocess, "run") as run:
                result = self.bridge().render(world)
                self.assertFalse(result["ok"])
                self.assertNotIn("nsfw", result["error"].lower())
                run.assert_not_called()

    def test_malformed_and_oversized_worlds_never_launch_blender(self):
        deep = {}
        cursor = deep
        for _ in range(12):
            cursor["nested"] = {}
            cursor = cursor["nested"]
        cases = [
            {"designDoc": "x" * (300 * 1024)},
            deep,
            {"objects": [{} for _ in range(65)]},
            {"objects": [{"position": "0,0,0"}]},
            {"objects": [{"shape": "capsule"}]},
            {"objects": [{"scale": float("nan")}]},
            {"objects": [{"scale": 10 ** 1000}]},
            {"objects": [{"name": "x" * 2000}]},
            {"characters": {}},
            {"accent": 123},
            {"accent": "zzzzzz"},
            {"objects": [{"color": "zzzzzz"}]},
            {"characters": [{"color": "zzzzzz"}]},
        ]
        for world in cases:
            with self.subTest(world=str(world)[:120]):
                with mock.patch.object(blender_mcp.subprocess, "run") as launch:
                    result = self.bridge().render(world, {"kind": "render_still"})
                self.assertFalse(result["ok"])
                self.assertIn("error", result)
                launch.assert_not_called()
                self.assertEqual(list(self.root.iterdir()), [])

    def test_valid_existing_world_payload_still_launches(self):
        world = {
            "id": "world-1", "title": "Existing world", "lane": "sfw", "accent": "#57c5b6",
            "objects": [{
                "id": "object-1", "worldId": "world-1", "name": "Relay",
                "shape": "cylinder", "color": "#57c5b6",
                "position": [1, 2, 3], "rotation": [0, 0, 0], "scale": 1,
                "note": "Existing metadata", "createdAt": "2026-01-01T00:00:00Z",
            }],
            "characters": [{
                "id": "character-1", "worldId": "world-1", "name": "Gemini",
                "age": 30, "role": "Architect", "summary": "Local test double",
                "traits": ["careful"], "color": "#57c5b6",
                "createdAt": "2026-01-01T00:00:00Z", "lod": 1,
            }],
        }
        captured = {}
        def fake_run(command, **kwargs):
            captured.update(json.loads(Path(command[-2]).read_text(encoding="utf-8")))
            return self.completed(command, **kwargs)
        with mock.patch.object(blender_mcp.subprocess, "run", side_effect=fake_run):
            result = self.bridge().render(world, {"kind": "scene_glb"})
        self.assertTrue(result["ok"], result)
        self.assertEqual(captured["world"], world)

    def test_non_string_kind_returns_an_error_without_launching(self):
        for kind in [["render_still"], {"kind": "render_still"}, 42]:
            with self.subTest(kind=kind):
                with mock.patch.object(blender_mcp.subprocess, "run") as launch:
                    result = self.bridge().render({}, {"kind": kind})
                self.assertFalse(result["ok"])
                self.assertIn("error", result)
                launch.assert_not_called()

    def test_timeout_and_process_errors_are_redacted(self):
        with mock.patch.object(blender_mcp.subprocess, "run", side_effect=subprocess.TimeoutExpired("blender", 1)):
            result = self.bridge().render({"private": "do-not-print"})
        self.assertFalse(result["ok"])
        self.assertNotIn("do-not-print", json.dumps(result))
        with mock.patch.object(blender_mcp.subprocess, "run", return_value=subprocess.CompletedProcess([], 1, "", "private stderr")):
            result = self.bridge().render({})
        self.assertFalse(result["ok"])
        self.assertNotIn("private stderr", json.dumps(result))

    def test_existing_mcp_exposes_lazy_blender_tools(self):
        source = (ROOT / "mcp" / "uncensored_local_studio" / "server.py").read_text(encoding="utf-8")
        self.assertIn("def blender_status() -> dict:", source)
        self.assertIn("def render_blender_world(world: dict, options: dict | None = None) -> dict:", source)
        self.assertIn("from studio_node.blender_mcp import BlenderBridge", source)
        self.assertNotIn("import blender_mcp", source.split("def blender_status", 1)[0])

    def test_output_root_is_created_and_files_are_contained(self):
        nested = self.root / "nested" / "jobs"
        bridge = blender_mcp.BlenderBridge(output_root=nested, executable="fake-blender")
        def fake_run(command, **kwargs):
            out = Path(command[-1])
            out.mkdir(parents=True, exist_ok=True)
            (out / "ok.txt").write_text("ok", encoding="utf-8")
            try:
                (out / "link.txt").symlink_to(out / "ok.txt")
            except OSError:
                pass
            return subprocess.CompletedProcess(command, 0, "", "")
        with mock.patch.object(blender_mcp.subprocess, "run", side_effect=fake_run):
            result = bridge.render({})
        self.assertTrue(result["ok"])
        self.assertEqual(len(result["files"]), 1)
        self.assertTrue(Path(result["files"][0]["path"]).is_relative_to(nested.resolve()))


if __name__ == "__main__":
    unittest.main()
