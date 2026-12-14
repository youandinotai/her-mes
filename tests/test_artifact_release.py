"""Default-deny tests for studio-node conversion artifacts.

Uses synthetic bytes and an isolated artifact root; no real media or prompts.
"""

import base64
from concurrent.futures import ThreadPoolExecutor
import hashlib
from http.client import RemoteDisconnected
import importlib
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import threading
import unittest
from unittest import mock
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "studio_node"))
os.environ["STUDIO_TOKEN"] = "artifact-release-test-token"
server = importlib.import_module("server")


class ArtifactReleaseTests(unittest.TestCase):
    def setUp(self):
        self.temp = Path(tempfile.mkdtemp(prefix="hermes-artifact-release-"))
        self.old_artifacts = server.ARTIFACTS
        self.old_pending = getattr(server, "PENDING", None)
        server.ARTIFACTS = self.temp / "released"
        server.ARTIFACTS.mkdir()
        if self.old_pending is not None:
            server.PENDING = self.temp / "pending"
            server.PENDING.mkdir()
        self.old_convert = server.converter.convert
        server.converter.convert = self.fake_convert
        self.httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.httpd.server_address[1]}"

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=5)
        server.converter.convert = self.old_convert
        server.ARTIFACTS = self.old_artifacts
        if self.old_pending is not None:
            server.PENDING = self.old_pending
        shutil.rmtree(self.temp, ignore_errors=True)

    @staticmethod
    def fake_convert(name, mime, data, options):
        stem = "held" if name.startswith("held") else "clear"
        return (
            [
                {"name": f"{stem}-frame.png", "bytes": b"synthetic-frame", "mime": "image/png", "kind": "image"},
                {"name": f"{stem}-card.glb", "bytes": b"synthetic-glb", "mime": "model/gltf-binary", "kind": "model"},
                {"name": f"{stem}-card.svg", "bytes": b"synthetic-svg", "mime": "image/svg+xml", "kind": "card"},
            ],
            [],
            {"title": "synthetic fixture"},
        )

    def request(self, method, path, payload=None, authenticated=True, lane="sfw"):
        body = None if payload is None else json.dumps(payload).encode()
        request = Request(self.base + path, data=body, method=method)
        if authenticated:
            request.add_header("x-studio-token", "artifact-release-test-token")
            request.add_header("x-studio-lane", lane)
        if body is not None:
            request.add_header("Content-Type", "application/json")
        try:
            with urlopen(request, timeout=5) as response:
                return response.status, response.read()
        except HTTPError as error:
            return error.code, error.read()
        except RemoteDisconnected as error:
            return 502, str(error).encode()

    def convert(self, stem, lane="sfw"):
        status, body = self.request(
            "POST",
            "/convert",
            {
                "name": f"{stem}.mp4",
                "mime": "video/mp4",
                "dataBase64": base64.b64encode(b"synthetic-video").decode(),
                "lane": lane,
            },
            lane=lane,
        )
        self.assertEqual(status, 201, body)
        return json.loads(body)["outputs"]

    def test_held_frame_glb_and_svg_are_not_downloadable(self):
        outputs = self.convert("held")
        names = [output["name"] for output in outputs]
        self.assertEqual(len(names), 3)
        for name in names:
            status, _ = self.request("GET", f"/files/{name}", authenticated=False)
            self.assertEqual(status, 401)
            status, _ = self.request("GET", f"/files/{name}", authenticated=True)
            self.assertEqual(status, 404)
            status, _ = self.request("GET", f"/pending/{name}", authenticated=False)
            self.assertEqual(status, 401)
            status, body = self.request("GET", f"/pending/{name}")
            self.assertEqual(status, 200)
            self.assertTrue(body.startswith(b"synthetic-"))

    def test_explicit_release_enables_only_authenticated_file_reads(self):
        outputs = self.convert("clear")
        names = [output["name"] for output in outputs]
        status, body = self.request("POST", "/release", {"names": names}, authenticated=False)
        self.assertEqual(status, 401)
        status, body = self.request("POST", "/release", {"names": names})
        self.assertEqual(status, 200, body)
        for name in names:
            status, _ = self.request("GET", f"/files/{name}", authenticated=False)
            self.assertEqual(status, 401)
            status, _ = self.request("GET", f"/files/{name}")
            self.assertEqual(status, 200)
            status, _ = self.request("GET", f"/pending/{name}")
            self.assertEqual(status, 404)

    def test_adult_artifacts_require_nsfw_context_for_pending_release_and_download(self):
        outputs = self.convert("clear", lane="nsfw")
        names = [output["name"] for output in outputs]
        for name in names:
            status, _ = self.request("GET", f"/pending/{name}", lane="sfw")
            self.assertEqual(status, 404)
            status, _ = self.request("GET", f"/pending/{name}", lane="nsfw")
            self.assertEqual(status, 200)
        status, _ = self.request("POST", "/release", {"names": names, "lane": "sfw"}, lane="sfw")
        self.assertEqual(status, 404)
        for name in names:
            status, _ = self.request("GET", f"/files/{name}", lane="nsfw")
            self.assertEqual(status, 404, "a rejected batch must not partially release outputs")
            status, _ = self.request("GET", f"/pending/{name}", lane="nsfw")
            self.assertEqual(status, 200)
        status, _ = self.request("POST", "/release", {"names": names, "lane": "nsfw"}, lane="nsfw")
        self.assertEqual(status, 200)
        for name in names:
            status, _ = self.request("GET", f"/files/{name}", lane="sfw")
            self.assertEqual(status, 404)
            status, _ = self.request("GET", f"/files/{name}", lane="nsfw")
            self.assertEqual(status, 200)
        status, _ = self.request("GET", "/files/.artifact-lanes.json", lane="nsfw")
        self.assertEqual(status, 404)

    def test_unknown_or_corrupt_lane_metadata_denies_downloads(self):
        (server.ARTIFACTS / "legacy.svg").write_bytes(b"synthetic-legacy")
        for lane in ("sfw", "nsfw"):
            status, _ = self.request("GET", "/files/legacy.svg", lane=lane)
            self.assertEqual(status, 404)
        (server.ARTIFACTS / server.LANE_MANIFEST).write_text("{not-json", encoding="utf-8")
        status, _ = self.request("GET", "/files/legacy.svg", lane="sfw")
        self.assertEqual(status, 404)
        server._write_lanes(server.ARTIFACTS, {"legacy.svg": "sfw"})
        status, _ = self.request("GET", "/files/legacy.svg", lane="sfw")
        self.assertEqual(status, 200)
        status, _ = self.request("GET", "/files/legacy.svg", lane="nsfw")
        self.assertEqual(status, 404)

    def test_duplicate_release_is_rejected_without_publishing(self):
        outputs = self.convert("clear")
        name = outputs[0]["name"]
        status, _ = self.request("POST", "/release", {"names": [name, name]})
        self.assertEqual(status, 400)
        status, _ = self.request("GET", f"/files/{name}")
        self.assertEqual(status, 404)
        status, _ = self.request("GET", f"/pending/{name}")
        self.assertEqual(status, 200)

    def test_same_title_real_conversions_never_share_pending_names(self):
        server.converter.convert = self.old_convert
        payload = {
            "name": "same.txt",
            "mime": "text/plain",
            "dataBase64": base64.b64encode(b"synthetic text").decode(),
            "lane": "sfw",
            "options": {"title": "Same title"},
        }
        with mock.patch.object(server.time, "strftime", return_value="frozen-stamp"):
            with ThreadPoolExecutor(max_workers=2) as pool:
                responses = list(pool.map(lambda _: self.request("POST", "/convert", payload), range(2)))
        self.assertEqual([status for status, _ in responses], [201, 201])
        names = [[output["name"] for output in json.loads(body)["outputs"]] for _, body in responses]
        self.assertTrue(set(names[0]).isdisjoint(names[1]))
        for name in names[0] + names[1]:
            status, _ = self.request("GET", f"/pending/{name}")
            self.assertEqual(status, 200)

    def test_real_converter_reports_video_for_generic_mime_extension(self):
        server.converter.convert = self.old_convert
        with mock.patch.object(server.converter, "_ffmpeg_frame", return_value=b"synthetic-frame"):
            status, body = self.request(
                "POST",
                "/convert",
                {
                    "name": "clip.mp4",
                    "mime": "application/octet-stream",
                    "dataBase64": base64.b64encode(b"synthetic-video").decode(),
                    "lane": "sfw",
                },
            )
        self.assertEqual(status, 201, body)
        result = json.loads(body)
        self.assertEqual(result["input"]["kind"], "video")
        self.assertTrue(any(output["kind"] == "image" and output["name"].endswith(".png") for output in result["outputs"]))

    def real_text_conversion(self, options=None):
        server.converter.convert = self.old_convert
        status, body = self.request(
            "POST",
            "/convert",
            {
                "name": "field-notes.txt",
                "mime": "text/plain",
                "dataBase64": base64.b64encode(b"Owner supplied field notes").decode(),
                "lane": "sfw",
                "options": options or {"title": "Archive integration"},
            },
        )
        self.assertEqual(status, 201, body)
        result = json.loads(body)
        archive = next(output for output in result["outputs"] if output["kind"] == "archive")
        status, raw = self.request("GET", f"/pending/{archive['name']}")
        self.assertEqual(status, 200, raw)
        return result, json.loads(raw)

    def test_archive_references_resolve_to_pending_and_released_storage(self):
        result, manifest = self.real_text_conversion()
        stored = {output["name"] for output in result["outputs"]}
        self.assertTrue(manifest["outputs"])
        for output in manifest["outputs"]:
            self.assertIn(output["name"], stored)
            status, raw = self.request("GET", f"/pending/{output['name']}")
            self.assertEqual(status, 200, output["name"])
            self.assertEqual(hashlib.sha256(raw).hexdigest(), output["sha256"])
            self.assertEqual(len(raw), output["sizeBytes"])
        for entry in manifest["lore"] + manifest["cards"]:
            if entry.get("output") is not None:
                self.assertIn(entry["output"], stored)
        relationships = manifest["relationships"]
        self.assertIn(relationships["worldOutput"], stored)
        for name in relationships["cardOutputs"]:
            self.assertIn(name, stored)
        names = [output["name"] for output in result["outputs"]]
        status, body = self.request("POST", "/release", {"names": names})
        self.assertEqual(status, 200, body)
        for output in manifest["outputs"]:
            status, raw = self.request("GET", f"/files/{output['name']}")
            self.assertEqual(status, 200, output["name"])
            self.assertEqual(hashlib.sha256(raw).hexdigest(), output["sha256"])

    def test_http_archive_receives_metadata_but_not_private_options(self):
        private = "PRIVATE_NEGATIVE_SENTINEL"
        result, manifest = self.real_text_conversion({
            "title": "Metadata integration",
            "provenance": "Owner notebook",
            "license": "CC0-1.0",
            "tags": ["field-notes", "local"],
            "negative_prompt": private,
            "python": "PRIVATE_UNEXPECTED_OPTION",
        })
        self.assertEqual(manifest["provenance"], "Owner notebook")
        self.assertEqual(manifest["license"], "CC0-1.0")
        self.assertEqual(manifest["tags"], ["field-notes", "local"])
        serialized = json.dumps(manifest)
        self.assertNotIn(private, serialized)
        self.assertNotIn("PRIVATE_UNEXPECTED_OPTION", serialized)

    def test_move_failure_rolls_back_the_whole_release(self):
        outputs = self.convert("clear")
        names = [output["name"] for output in outputs]
        original_move = server.shutil.move
        calls = {"count": 0}

        def fail_second_move(source, target):
            calls["count"] += 1
            if calls["count"] == 2:
                raise OSError("injected move failure")
            return original_move(source, target)

        with mock.patch.object(server.shutil, "move", side_effect=fail_second_move):
            status, _ = self.request("POST", "/release", {"names": names})
        self.assertEqual(status, 500)
        for name in names:
            status, _ = self.request("GET", f"/files/{name}")
            self.assertEqual(status, 404)
            status, _ = self.request("GET", f"/pending/{name}")
            self.assertEqual(status, 200)

    def test_post_move_failure_rolls_back_the_published_destination(self):
        outputs = self.convert("clear")
        names = [output["name"] for output in outputs]
        original_move = server.shutil.move
        calls = {"count": 0}

        def publish_then_fail(source, target):
            calls["count"] += 1
            result = original_move(source, target)
            if calls["count"] == 2:
                raise OSError("injected post-move failure")
            return result

        with mock.patch.object(server.shutil, "move", side_effect=publish_then_fail):
            status, _ = self.request("POST", "/release", {"names": names})
        self.assertEqual(status, 500)
        for name in names:
            self.assertFalse((server.ARTIFACTS / name).exists())
            status, _ = self.request("GET", f"/files/{name}")
            self.assertEqual(status, 404)
            status, _ = self.request("GET", f"/pending/{name}")
            self.assertEqual(status, 200)

    def test_client_reset_between_requests_is_ignored(self):
        handler = object.__new__(server.Handler)
        with mock.patch(
            "http.server.BaseHTTPRequestHandler.handle_one_request",
            side_effect=ConnectionResetError("client disconnected"),
        ):
            handler.handle()
        self.assertTrue(handler.close_connection)

    def test_manifest_failure_after_moves_rolls_back_the_whole_release(self):
        outputs = self.convert("clear")
        names = [output["name"] for output in outputs]
        original_write = server._write_lanes
        failed = {"done": False}

        def fail_pending_commit(root, lanes):
            if Path(root) == server.PENDING and not failed["done"]:
                failed["done"] = True
                raise OSError("injected manifest failure")
            return original_write(root, lanes)

        with mock.patch.object(server, "_write_lanes", side_effect=fail_pending_commit):
            status, _ = self.request("POST", "/release", {"names": names})
        self.assertEqual(status, 500)
        self.assertTrue(failed["done"])
        for name in names:
            status, _ = self.request("GET", f"/files/{name}")
            self.assertEqual(status, 404)
            status, _ = self.request("GET", f"/pending/{name}")
            self.assertEqual(status, 200)


if __name__ == "__main__":
    unittest.main()
