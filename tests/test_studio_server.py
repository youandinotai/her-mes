"""Synthetic motion-job tests; private-looking sentinels must never leak."""

from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
SCRATCH = ROOT / ".tmp" / "task-4-tests"
SCRATCH.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / "studio_node"))

import server


OUTPUTS = [
    ("chunk-000-pose.npy", "motion_pose", "application/octet-stream"),
    ("chunk-000-rotation.npy", "motion_rotation", "application/octet-stream"),
    ("chunk-000-motion.bvh", "motion_bvh", "text/plain"),
    ("chunk-000-mesh.glb", "motion_glb", "model/gltf-binary"),
    ("chunk-000-skeleton.glb", "motion_skeleton_glb", "model/gltf-binary"),
]


class MotionServerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=SCRATCH)
        root = Path(self.temp.name)
        self.old = (server.ARTIFACTS, server.PENDING, server.MOTION_WORK, server.JOBS, server.TOKEN)
        server.TOKEN = "studio-test-token"
        server.ARTIFACTS = root / "artifacts"
        server.PENDING = root / "pending"
        server.MOTION_WORK = root / "motion-work"
        server.JOBS = server.JobRunner()
        self.lock = threading.Lock()
        self.active = 0
        self.max_active = 0
        self.old_execute = getattr(server, "execute_motion_conversion", None)
        server.execute_motion_conversion = self.fake_motion
        self.http = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        self.port = self.http.server_address[1]
        threading.Thread(target=self.http.serve_forever, daemon=True).start()

    def tearDown(self):
        self.http.shutdown()
        self.http.server_close()
        server.ARTIFACTS, server.PENDING, server.MOTION_WORK, server.JOBS, server.TOKEN = self.old
        if self.old_execute is None:
            del server.execute_motion_conversion
        else:
            server.execute_motion_conversion = self.old_execute
        self.temp.cleanup()

    def fake_motion(self, input_path, output_dir, chunk_frames, device, dino_batch_size, progress_callback):
        assert input_path.read_bytes() in {b"synthetic-motion", b"fail-private"}
        assert chunk_frames == 128
        assert dino_batch_size == 1
        with self.lock:
            self.active += 1
            self.max_active = max(self.max_active, self.active)
        try:
            time.sleep(0.12)
            output_dir.mkdir(parents=True, exist_ok=True)
            failed = input_path.read_bytes() == b"fail-private"
            names = [name for name, _, _ in OUTPUTS]
            for name, _, _ in OUTPUTS[: (1 if failed else len(OUTPUTS))]:
                (output_dir / name).write_bytes(b"synthetic-motion-artifact")
            manifest = {
                "decoded_frames": 2,
                "processed_frames": 1 if failed else 2,
                "chunk_frames": 128,
                "dino_batch_size": 1,
                "device": device,
                "rig": "Bear",
                "stitched": False,
                "chunks": [] if failed else [{
                    "index": 0, "start": 0, "frames": 2, "valid": True,
                    "rig": "Bear", "outputs": names,
                }],
                "outputs": [
                    {"name": name, "kind": kind, "mime": mime}
                    for name, kind, mime in OUTPUTS[: (1 if failed else len(OUTPUTS))]
                ],
            }
            (output_dir / "motion-manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
            if progress_callback:
                progress_callback(90)
            if failed:
                raise RuntimeError("PRIVATE-SENTINEL at " + str(input_path))
            return manifest
        finally:
            with self.lock:
                self.active -= 1

    def request(self, method, path, body=None, token="studio-test-token", lane="nsfw"):
        headers = {"X-Studio-Token": token, "X-Studio-Lane": lane}
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(
            "http://127.0.0.1:%d%s" % (self.port, path), data=data, headers=headers, method=method
        )
        try:
            with urllib.request.urlopen(req, timeout=10) as response:
                payload = response.read()
                try:
                    payload = json.loads(payload)
                except (json.JSONDecodeError, UnicodeDecodeError):
                    pass
                return response.status, payload
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    def convert(self, data=b"synthetic-motion", options=None, name="private.mp4", mime="video/mp4"):
        import base64
        return self.request("POST", "/convert", {
            "name": name,
            "mime": mime,
            "dataBase64": base64.b64encode(data).decode("ascii"),
            "lane": "nsfw",
            "options": {"mode": "motion", "chunkFrames": 128, "device": "cuda", **(options or {})},
        })

    def wait_job(self, job_id, expected="done"):
        deadline = time.time() + 10
        while time.time() < deadline:
            status, payload = self.request("GET", "/jobs/" + job_id)
            self.assertEqual(status, 200)
            job = payload["job"]
            if job["status"] in {"done", "failed"}:
                self.assertEqual(job["status"], expected, job)
                return job
            time.sleep(0.03)
        self.fail("job did not settle")

    def test_motion_submit_poll_pending_and_explicit_release(self):
        status, response = self.convert()
        self.assertEqual(status, 202)
        self.assertEqual(response["kind"], "motion_glb")
        self.assertEqual(response["status"], "queued")
        job = self.wait_job(response["id"])
        self.assertEqual(job["progress"], 100)
        self.assertEqual(job["motion"]["decodedFrames"], 2)
        self.assertEqual(job["motion"]["processedFrames"], 2)
        self.assertEqual(job["motion"]["chunkFrames"], 128)
        self.assertEqual(job["motion"]["dinoBatchSize"], 1)
        self.assertEqual(job["motion"]["rig"], "Bear")
        self.assertFalse(job["motion"]["stitched"])
        self.assertEqual(len(job["artifacts"]), 6)
        self.assertTrue(all(artifact["pending"] for artifact in job["artifacts"]))
        names = [artifact["name"] for artifact in job["artifacts"]]
        for name in names:
            self.assertEqual(self.request("GET", "/files/" + name)[0], 404)
            self.assertEqual(self.request("GET", "/pending/" + name)[0], 200)
        status, released = self.request("POST", "/release", {"names": names, "lane": "nsfw"})
        self.assertEqual(status, 200)
        self.assertEqual(len(released["released"]), 6)
        settled = self.wait_job(response["id"])
        self.assertTrue(all(not artifact["pending"] for artifact in settled["artifacts"]))
        for name in names:
            self.assertEqual(self.request("GET", "/files/" + name)[0], 200)

    def test_motion_jobs_run_one_at_a_time(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(lambda _: self.convert(), range(2)))
        self.assertEqual([response[0] for response in responses], [202, 202])
        jobs = [self.wait_job(response[1]["id"]) for response in responses]
        self.assertTrue(all(job["status"] == "done" for job in jobs))
        self.assertEqual(self.max_active, 1)
        all_names = [artifact["name"] for job in jobs for artifact in job["artifacts"]]
        self.assertEqual(len(all_names), len(set(all_names)))

    def test_motion_rejects_non_video_and_unbounded_options(self):
        status, body = self.convert(data=b"text", name="note.txt", mime="text/plain")
        self.assertEqual(status, 415)
        self.assertIn("MP4", body["error"])
        self.assertEqual(self.convert(options={"chunkFrames": 64})[0], 400)
        self.assertEqual(self.convert(options={"device": "gpu"})[0], 400)
        self.assertEqual(self.convert(options={"dinoBatchSize": 2})[0], 400)

    def test_failed_partial_motion_stays_pending_and_redacts_private_paths(self):
        status, response = self.convert(data=b"fail-private")
        self.assertEqual(status, 202)
        job = self.wait_job(response["id"], expected="failed")
        self.assertNotIn("PRIVATE-SENTINEL", job["error"])
        self.assertNotIn(str(Path(self.temp.name)), job["error"])
        self.assertGreater(len(job["artifacts"]), 0)
        self.assertTrue(all(artifact["pending"] for artifact in job["artifacts"]))
        names = [artifact["name"] for artifact in job["artifacts"]]
        status, body = self.request("POST", "/release", {"names": names})
        self.assertEqual(status, 409)
        self.assertIn("successfully completed", body["error"])
        for name in names:
            self.assertEqual(self.request("GET", "/files/" + name)[0], 404)
            self.assertEqual(self.request("GET", "/pending/" + name)[0], 200)

    def test_default_card_conversion_remains_synchronous_201(self):
        import base64
        status, body = self.request("POST", "/convert", {
            "name": "note.txt", "mime": "text/plain",
            "dataBase64": base64.b64encode(b"synthetic card").decode("ascii"),
            "options": {"mode": "card"},
        })
        self.assertEqual(status, 201)
        self.assertEqual(body["input"]["kind"], "text")
        self.assertNotIn("job", body)


if __name__ == "__main__":
    unittest.main()
