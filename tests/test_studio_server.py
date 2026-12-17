"""Synthetic motion-job tests; private-looking sentinels must never leak."""

from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
from types import SimpleNamespace
import unittest
from unittest import mock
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


class RacingDict(dict):
    def __init__(self):
        super().__init__()
        self.barrier = threading.Barrier(2)

    def __len__(self):
        value = super().__len__()
        try:
            self.barrier.wait(timeout=1)
        except threading.BrokenBarrierError:
            pass
        return value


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
        assert input_path.read_bytes() in {
            b"synthetic-motion", b"fail-private", b"fail-empty", b"partial-private", b"extra-output",
            b"sfw-motion", b"nsfw-motion",
        }
        assert chunk_frames == 128
        assert dino_batch_size == 1
        with self.lock:
            self.active += 1
            self.max_active = max(self.max_active, self.active)
        try:
            time.sleep(0.12)
            output_dir.mkdir(parents=True, exist_ok=True)
            input_bytes = input_path.read_bytes()
            if input_bytes == b"fail-empty":
                raise RuntimeError("synthetic conversion failure")
            failed = input_bytes in {b"fail-private", b"partial-private"}
            names = [name for name, _, _ in OUTPUTS]
            for name, _, _ in OUTPUTS[: (1 if failed else len(OUTPUTS))]:
                (output_dir / name).write_bytes(input_bytes)
            manifest = {
                "status": "partial" if failed else "done",
                "human_retargeting": False,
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
            if input_bytes == b"extra-output":
                manifest["outputs"].append({"name": "extra.txt", "kind": "file", "mime": "text/plain"})
                (output_dir / "extra.txt").write_text("unexpected", encoding="utf-8")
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

    def convert(self, data=b"synthetic-motion", options=None, name="private.mp4", mime="video/mp4", lane="nsfw"):
        import base64
        return self.request("POST", "/convert", {
            "name": name,
            "mime": mime,
            "dataBase64": base64.b64encode(data).decode("ascii"),
            "lane": lane,
            "options": {"mode": "motion", "chunkFrames": 128, "device": "cuda", **(options or {})},
        }, lane=lane)

    def wait_job(self, job_id, expected="done", lane="nsfw"):
        deadline = time.time() + 10
        while time.time() < deadline:
            status, payload = self.request("GET", "/jobs/" + job_id, lane=lane)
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

    def test_forced_same_time_mixed_lane_jobs_have_unique_ids_and_exact_bindings(self):
        server.JOBS.jobs = RacingDict()
        frozen_time = SimpleNamespace(
            time=lambda: 1700000000.123,
            strftime=time.strftime,
            gmtime=time.gmtime,
            monotonic=time.monotonic,
            sleep=time.sleep,
        )
        with mock.patch.object(server, "time", frozen_time):
            with ThreadPoolExecutor(max_workers=2) as pool:
                futures = [
                    pool.submit(self.convert, b"sfw-motion", lane="sfw"),
                    pool.submit(self.convert, b"nsfw-motion", lane="nsfw"),
                ]
                responses = [future.result(timeout=5) for future in futures]
        time.sleep(0.7)
        self.assertTrue(all(status == 202 for status, _ in responses), responses)
        ids = [response["id"] for _, response in responses]
        self.assertEqual(len(set(ids)), 2, responses)
        for lane, job_id in zip(("sfw", "nsfw"), ids):
            job = self.wait_job(job_id, lane=lane)
            self.assertEqual(job["lane"], lane)
            self.assertEqual(len(job["artifacts"]), 6)
            for artifact in job["artifacts"]:
                name = artifact["name"]
                self.assertEqual(server._artifact_lane(server.PENDING, name), lane)
                if not name.endswith("motion-manifest.json"):
                    self.assertEqual((server.PENDING / name).read_bytes(), (lane + "-motion").encode())
                status, _ = self.request("GET", "/pending/" + name, lane="nsfw" if lane == "sfw" else "sfw")
                self.assertEqual(status, 404)

    def test_restart_before_release_recovers_valid_done_job(self):
        status, response = self.convert()
        self.assertEqual(status, 202)
        job = self.wait_job(response["id"])
        names = [artifact["name"] for artifact in job["artifacts"]]
        server.JOBS = server.JobRunner()
        status, recovered = self.request("GET", "/jobs/" + response["id"])
        self.assertEqual(status, 200)
        self.assertEqual(recovered["job"]["status"], "done")
        self.assertTrue(recovered["job"]["releaseEligible"])
        status, released = self.request("POST", "/release", {"names": names})
        self.assertEqual(status, 200, released)
        self.assertEqual(len(released["released"]), 6)

    def test_restart_recovers_failed_and_partial_jobs_fail_closed(self):
        status, response = self.convert(b"fail-empty")
        self.assertEqual(status, 202)
        failed = self.wait_job(response["id"], expected="failed")
        self.assertFalse(failed.get("releaseEligible", False))
        server.JOBS = server.JobRunner()
        status, recovered = self.request("GET", "/jobs/" + response["id"])
        self.assertEqual(status, 200)
        self.assertEqual(recovered["job"]["status"], "failed")
        self.assertFalse(recovered["job"]["releaseEligible"])

        status, response = self.convert(b"partial-private")
        self.assertEqual(status, 202)
        partial = self.wait_job(response["id"], expected="failed")
        names = [artifact["name"] for artifact in partial["artifacts"]]
        server.JOBS = server.JobRunner()
        status, released = self.request("POST", "/release", {"names": names})
        self.assertEqual(status, 409)
        self.assertFalse(any((server.ARTIFACTS / name).exists() for name in names))

    def test_missing_recovered_pending_output_fails_closed(self):
        status, response = self.convert()
        self.assertEqual(status, 202)
        job = self.wait_job(response["id"])
        names = [artifact["name"] for artifact in job["artifacts"]]
        (server.PENDING / names[0]).unlink()
        server.JOBS = server.JobRunner()
        status, released = self.request("POST", "/release", {"names": names})
        self.assertEqual(status, 409)
        self.assertFalse(any((server.ARTIFACTS / name).exists() for name in names))

    def test_unknown_motion_artifact_never_becomes_releasable_after_restart(self):
        name = "motion-unknown-mesh.glb"
        server.PENDING.mkdir(parents=True, exist_ok=True)
        (server.PENDING / name).write_bytes(b"synthetic")
        server._remember_lane(server.PENDING, name, "nsfw")
        server.JOBS = server.JobRunner()
        status, _ = self.request("POST", "/release", {"names": [name]})
        self.assertIn(status, {404, 409})
        self.assertFalse((server.ARTIFACTS / name).exists())

    def test_stored_output_reconciliation_rejects_missing_and_extra_files(self):
        original = server.execute_motion_conversion

        def missing(*args, **kwargs):
            manifest = original(*args, **kwargs)
            manifest["outputs"].pop()
            return manifest

        server.execute_motion_conversion = missing
        try:
            status, response = self.convert()
            self.assertEqual(status, 202)
            job = self.wait_job(response["id"], expected="failed")
            self.assertFalse(job["releaseEligible"])
            self.assertEqual(job["artifacts"], [])
        finally:
            server.execute_motion_conversion = original

        status, response = self.convert(b"extra-output")
        self.assertEqual(status, 202)
        job = self.wait_job(response["id"], expected="failed")
        self.assertFalse(job["releaseEligible"])
        self.assertEqual(job["artifacts"], [])

    def test_motion_artifact_storage_never_reads_whole_output_files(self):
        output_dir = server.MOTION_WORK / "stream-test"
        output_dir.mkdir(parents=True)
        manifest = {"outputs": []}
        for name, kind, mime in OUTPUTS:
            (output_dir / name).write_bytes((name * 20).encode())
            manifest["outputs"].append({"name": name, "kind": kind, "mime": mime})
        (output_dir / "motion-manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        job = {"id": "stream-test", "lane": "nsfw", "artifacts": []}
        original_read = Path.read_bytes
        reads = []

        def tracked_read(path):
            reads.append(path.name)
            return original_read(path)

        with mock.patch.object(Path, "read_bytes", tracked_read):
            server.JOBS._store_motion_outputs(job, output_dir, manifest)
        self.assertEqual(len(job["artifacts"]), 6)
        self.assertFalse(set(reads) & {name for name, _, _ in OUTPUTS}, reads)

    def test_posix_leader_exit_still_escalates_for_live_owned_group(self):
        import signal

        process = mock.Mock()
        process.pid = 4242
        process.wait.return_value = 0
        process.poll.return_value = 0
        killpg = mock.Mock(side_effect=[None, ProcessLookupError()])
        sigkill = getattr(signal, "SIGKILL", 9)
        with mock.patch.object(server.os, "name", "posix"), \
                mock.patch.object(server.os, "killpg", killpg, create=True), \
                mock.patch.object(signal, "SIGKILL", 9, create=True), \
                mock.patch.object(server, "_process_group_alive", return_value=True, create=True), \
                mock.patch.object(server, "MOTION_SHUTDOWN_TIMEOUT", 0.01), \
                mock.patch.object(server.time, "sleep"):
            server._stop_owned_process(process, None)
        self.assertEqual(killpg.call_args_list, [
            mock.call(4242, signal.SIGTERM),
            mock.call(4242, sigkill),
        ])

    def test_malformed_recovery_state_fails_closed_without_crashing(self):
        server.PENDING.mkdir(parents=True, exist_ok=True)
        record = {
            "id": "a" * 32,
            "kind": "motion_glb",
            "status": "failed",
            "lane": "nsfw",
            "artifacts": None,
            "logs": None,
        }
        for state in ([], {"version": 1, "jobs": [record]}):
            with self.subTest(state=type(state).__name__):
                (server.PENDING / server.MOTION_STATE).write_text(json.dumps(state), encoding="utf-8")
                runner = server.JobRunner()
                self.assertNotIn("a" * 32, runner.jobs)

    def test_motion_binding_is_rechecked_immediately_before_storage(self):
        original_assert = server.JOBS._assert_motion_binding
        calls = 0

        def mutate_binding(job, world):
            nonlocal calls
            original_assert(job, world)
            calls += 1
            if calls == 1:
                world["lane"] = "sfw"

        with mock.patch.object(server.JOBS, "_assert_motion_binding", side_effect=mutate_binding) as binding:
            status, response = self.convert()
            self.assertEqual(status, 202)
            job = self.wait_job(response["id"], expected="failed")
        self.assertGreaterEqual(binding.call_count, 2)
        self.assertEqual(job["artifacts"], [])
        self.assertFalse(job["releaseEligible"])

    def test_job_scoped_release_supports_every_valid_chunk_count(self):
        for chunks in (19, 20, 32):
            with self.subTest(chunks=chunks):
                job_id = ("%032x" % chunks)[-32:]
                server.PENDING.mkdir(parents=True, exist_ok=True)
                names = [
                    "%s-chunk-%03d-%s" % (job_id, index, suffix)
                    for index in range(chunks)
                    for suffix in ("pose.npy", "rotation.npy", "motion.bvh", "mesh.glb", "skeleton.glb")
                ] + ["%s-motion-manifest.json" % job_id]
                decoded = chunks * 128
                chunk_records = [{
                    "index": index, "start": index * 128, "frames": 128, "valid": True,
                    "rig": "Bear", "outputs": names[index * 5:(index + 1) * 5],
                } for index in range(chunks)]
                manifest = {
                    "status": "done", "human_retargeting": False,
                    "decoded_frames": decoded, "processed_frames": decoded,
                    "chunk_frames": 128, "dino_batch_size": 1, "rig": "Bear", "stitched": False,
                    "chunks": chunk_records,
                    "outputs": [{"name": name} for name in names[:-1]],
                }
                manifest_payload = json.dumps(manifest).encode("utf-8")
                artifacts = []
                for name in names:
                    payload = manifest_payload if name == names[-1] else name.encode("ascii")
                    (server.PENDING / name).write_bytes(payload)
                    server._remember_lane(server.PENDING, name, "nsfw")
                    artifacts.append({
                        "name": name, "kind": "motion_data", "mime": "application/octet-stream",
                        "bytes": len(payload), "url": "/files/" + name, "pending": True,
                        "sha256": __import__("hashlib").sha256(payload).hexdigest(), "lane": "nsfw",
                    })
                server.JOBS.jobs[job_id] = {
                    "id": job_id, "kind": "motion_glb", "status": "done", "lane": "nsfw",
                    "releaseEligible": True, "artifacts": artifacts, "logs": [],
                    "motion": {"chunks": chunks, "decodedFrames": decoded},
                }
                status, released = self.request("POST", "/jobs/%s/release" % job_id, {"lane": "nsfw"})
                self.assertEqual(status, 200, released)
                self.assertEqual(len(released["released"]), 5 * chunks + 1)
                self.assertTrue(all((server.ARTIFACTS / name).is_file() for name in names))
                if chunks == 32:
                    self.assertEqual(decoded, 4096)
                    released_manifest = json.loads((server.ARTIFACTS / names[-1]).read_text(encoding="utf-8"))
                    self.assertEqual(released_manifest["status"], "done")
                    self.assertIs(released_manifest["human_retargeting"], False)

    def test_legacy_motion_release_reconciles_the_complete_job(self):
        response = self.convert()[1]
        job = self.wait_job(response["id"])
        with server.JOBS.lock:
            stored = server.JOBS.jobs[response["id"]]
            removed = stored["artifacts"].pop(0)
            remaining = [artifact["name"] for artifact in stored["artifacts"]]
        status, body = self.request("POST", "/jobs/%s/release" % response["id"], {"lane": "nsfw"})
        self.assertEqual(status, 409, body)
        status, body = self.request("POST", "/release", {"names": remaining, "lane": "nsfw"})
        self.assertEqual(status, 409, body)
        self.assertTrue((server.PENDING / removed["name"]).is_file())
        self.assertFalse(any((server.ARTIFACTS / name).exists() for name in [removed["name"], *remaining]))

    def test_partial_or_retargeted_live_results_fail_closed_on_every_release_route(self):
        original = server.execute_motion_conversion
        for field, value in (("status", "partial"), ("human_retargeting", True)):
            with self.subTest(field=field):
                def invalid_result(input_path, output_dir, *args):
                    result = original(input_path, output_dir, *args)
                    result[field] = value
                    (output_dir / "motion-manifest.json").write_text(json.dumps(result), encoding="utf-8")
                    return result

                server.execute_motion_conversion = invalid_result
                try:
                    response = self.convert()[1]
                    job = self.wait_job(response["id"], expected="failed")
                finally:
                    server.execute_motion_conversion = original
                self.assertFalse(job["releaseEligible"])
                names = ["%s-%s" % (response["id"], name) for name, _, _ in OUTPUTS]
                names.append("%s-motion-manifest.json" % response["id"])
                status, _ = self.request("POST", "/jobs/%s/release" % response["id"], {"lane": "nsfw"})
                self.assertEqual(status, 409)
                status, _ = self.request("POST", "/release", {"names": names, "lane": "nsfw"})
                self.assertEqual(status, 409)
                self.assertFalse(any((server.ARTIFACTS / name).exists() for name in names))

    def test_deep_recovery_record_is_rejected_without_losing_valid_jobs(self):
        server.PENDING.mkdir(parents=True, exist_ok=True)
        valid_id = "a" * 32
        deep_id = "b" * 32
        valid = json.dumps({
            "id": valid_id, "kind": "motion_glb", "status": "failed", "lane": "nsfw",
            "createdAt": "2026-01-01T00:00:00Z", "artifacts": [], "logs": [],
        })
        deep = (
            '{"id":"' + deep_id + '","kind":"motion_glb","status":"failed","lane":"nsfw",'
            '"createdAt":"2026-01-01T00:00:00Z","artifacts":[],"logs":[],"nested":'
            + "[" * 10000 + "0" + "]" * 10000 + "}"
        )
        (server.PENDING / server.MOTION_STATE).write_text(
            '{"version":1,"jobs":[' + valid + "," + deep + "]}", encoding="utf-8"
        )
        runner = server.JobRunner()
        self.assertIn(valid_id, runner.jobs)
        self.assertNotIn(deep_id, runner.jobs)
        self.assertEqual([job["id"] for job in runner.recent()], [valid_id])

    def test_recovery_defaults_invalid_created_at_and_jobs_listing_stays_available(self):
        server.PENDING.mkdir(parents=True, exist_ok=True)
        records = []
        for index, created in enumerate((None, {"invalid": True}, "2026-01-01T00:00:00Z")):
            record = {
                "id": "%032x" % (index + 1), "kind": "motion_glb", "status": "failed",
                "lane": "nsfw", "artifacts": [], "logs": [],
            }
            if created is not None:
                record["createdAt"] = created
            records.append(record)
        (server.PENDING / server.MOTION_STATE).write_text(
            json.dumps({"version": 1, "jobs": records}), encoding="utf-8"
        )
        server.JOBS = server.JobRunner()
        status, payload = self.request("GET", "/jobs")
        self.assertEqual(status, 200, payload)
        self.assertEqual(len(payload["jobs"]), 3)
        self.assertTrue(all(isinstance(job.get("createdAt"), str) for job in payload["jobs"]))

    def test_nonfinite_recovery_scalars_cannot_poison_jobs_or_hide_valid_siblings(self):
        server.PENDING.mkdir(parents=True, exist_ok=True)
        valid_id = "a" * 32
        poisoned_id = "b" * 32
        records = [{
            "id": valid_id, "kind": "motion_glb", "status": "failed", "lane": "nsfw",
            "createdAt": "2026-01-01T00:00:00Z", "artifacts": [], "logs": [],
        }, {
            "id": poisoned_id, "kind": "motion_glb", "status": "failed", "lane": "nsfw",
            "createdAt": float("nan"), "startedAt": float("inf"), "finishedAt": float("-inf"),
            "progress": float("nan"), "error": float("nan"), "artifacts": [], "logs": [],
            "options": {"frames": float("nan"), "size": float("inf"), "mode": "motion"},
            "motion": {"decodedFrames": float("nan"), "chunks": 1, "rig": "Bear"},
        }]
        (server.PENDING / server.MOTION_STATE).write_text(
            json.dumps({"version": 1, "jobs": records}), encoding="utf-8"
        )
        server.JOBS = server.JobRunner()
        request = urllib.request.Request(
            "http://127.0.0.1:%s/jobs" % self.port, headers={"x-studio-lane": "nsfw"},
        )
        with urllib.request.urlopen(request, timeout=10) as response:
            self.assertEqual(response.status, 200)
            raw = response.read().decode("utf-8")
        payload = json.loads(raw, parse_constant=lambda value: self.fail("nonstandard JSON: " + value))
        self.assertIn(valid_id, {job["id"] for job in payload["jobs"]})
        self.assertNotIn("NaN", raw)
        self.assertNotIn("Infinity", raw)

    def test_finalized_motion_files_roll_back_when_a_later_rename_fails(self):
        output_dir = server.MOTION_WORK / "rename-rollback"
        output_dir.mkdir(parents=True)
        job = {"id": "1" * 32, "lane": "nsfw", "artifacts": []}
        manifest = {"status": "failed", "outputs": []}
        for name, kind, mime in OUTPUTS:
            (output_dir / name).write_bytes(("synthetic-" + name).encode("ascii"))
            manifest["outputs"].append({"name": name, "kind": kind, "mime": mime})
        (output_dir / "motion-manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        server.PENDING.mkdir(parents=True, exist_ok=True)
        unknown = server.PENDING / "unknown-sentinel"
        unknown.write_bytes(b"do-not-delete")
        final_names = {"%s-%s" % (job["id"], name) for name, _, _ in OUTPUTS}
        final_names.add("%s-motion-manifest.json" % job["id"])
        original_replace = server.os.replace
        final_renames = []

        def fail_second_rename(source, target):
            if Path(target).name in final_names:
                final_renames.append(Path(target).name)
                if len(final_renames) == 2:
                    raise OSError("synthetic second rename failure")
            return original_replace(source, target)

        with mock.patch.object(server.os, "replace", side_effect=fail_second_rename):
            with self.assertRaises(OSError):
                server.JOBS._store_motion_outputs(job, output_dir, manifest)
        self.assertEqual(job["artifacts"], [])
        self.assertFalse(any((server.PENDING / name).exists() for name in final_names))
        self.assertEqual(unknown.read_bytes(), b"do-not-delete")
        self.assertEqual(list(server.PENDING.glob("*.tmp")), [])

    def test_rename_then_raise_rolls_back_the_in_flight_final_target(self):
        output_dir = server.MOTION_WORK / "rename-then-raise"
        output_dir.mkdir(parents=True)
        job = {"id": "3" * 32, "lane": "nsfw", "artifacts": []}
        manifest = {"status": "failed", "outputs": []}
        for name, kind, mime in OUTPUTS:
            (output_dir / name).write_bytes(("synthetic-" + name).encode("ascii"))
            manifest["outputs"].append({"name": name, "kind": kind, "mime": mime})
        (output_dir / "motion-manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        server.PENDING.mkdir(parents=True, exist_ok=True)
        unknown = server.PENDING / "unknown-sentinel"
        unknown.write_bytes(b"do-not-delete")
        final_names = {"%s-%s" % (job["id"], name) for name, _, _ in OUTPUTS}
        final_names.add("%s-motion-manifest.json" % job["id"])
        original_replace = server.os.replace
        raised = False

        def rename_then_raise(source, target):
            nonlocal raised
            result = original_replace(source, target)
            if not raised and Path(target).name in final_names:
                raised = True
                raise OSError("synthetic post-rename failure")
            return result

        with mock.patch.object(server.os, "replace", side_effect=rename_then_raise):
            with self.assertRaises(OSError):
                server.JOBS._store_motion_outputs(job, output_dir, manifest)
        self.assertEqual(job["artifacts"], [])
        self.assertFalse(any((server.PENDING / name).exists() for name in final_names))
        self.assertEqual(unknown.read_bytes(), b"do-not-delete")
        self.assertEqual(list(server.PENDING.glob("*.tmp")), [])

    def test_finalized_motion_files_and_lanes_roll_back_when_lane_write_fails(self):
        output_dir = server.MOTION_WORK / "lane-rollback"
        output_dir.mkdir(parents=True)
        job = {"id": "2" * 32, "lane": "nsfw", "artifacts": []}
        manifest = {"status": "failed", "outputs": []}
        for name, kind, mime in OUTPUTS:
            (output_dir / name).write_bytes(("synthetic-" + name).encode("ascii"))
            manifest["outputs"].append({"name": name, "kind": kind, "mime": mime})
        (output_dir / "motion-manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        server.PENDING.mkdir(parents=True, exist_ok=True)
        unknown = server.PENDING / "unknown-sentinel"
        unknown.write_bytes(b"do-not-delete")
        server._remember_lane(server.PENDING, unknown.name, "nsfw")
        original_remember = server._remember_lane
        calls = []

        def fail_second_lane(root, name, lane):
            calls.append(name)
            if len(calls) == 2:
                raise OSError("synthetic lane write failure")
            return original_remember(root, name, lane)

        with mock.patch.object(server, "_remember_lane", side_effect=fail_second_lane):
            with self.assertRaises(OSError):
                server.JOBS._store_motion_outputs(job, output_dir, manifest)
        final_names = {"%s-%s" % (job["id"], name) for name, _, _ in OUTPUTS}
        final_names.add("%s-motion-manifest.json" % job["id"])
        self.assertEqual(job["artifacts"], [])
        self.assertFalse(any((server.PENDING / name).exists() for name in final_names))
        self.assertTrue(all(server._artifact_lane(server.PENDING, name) is None for name in final_names))
        self.assertEqual(unknown.read_bytes(), b"do-not-delete")
        self.assertEqual(server._artifact_lane(server.PENDING, unknown.name), "nsfw")

    def test_motion_result_rejects_more_than_maximum_decoded_frames(self):
        decoded = 4097
        chunks = []
        outputs = []
        for index in range(33):
            start = index * 128
            frames = min(128, decoded - start)
            names = ["chunk-%03d-%s" % (index, suffix) for suffix in (
                "pose.npy", "rotation.npy", "motion.bvh", "mesh.glb", "skeleton.glb",
            )]
            chunks.append({
                "index": index, "start": start, "frames": frames, "valid": True,
                "rig": "Bear", "outputs": names,
            })
            for name, suffix in zip(names, ("pose.npy", "rotation.npy", "motion.bvh", "mesh.glb", "skeleton.glb")):
                kind, mime = server.MOTION_OUTPUT_KINDS[suffix]
                outputs.append({"name": name, "kind": kind, "mime": mime})
        result = {
            "decoded_frames": decoded, "processed_frames": decoded, "chunk_frames": 128,
            "dino_batch_size": 1, "rig": "Bear", "stitched": False,
            "chunks": chunks, "outputs": outputs,
        }
        job = {"id": "e" * 32, "kind": "motion_glb", "motion": {}}
        with self.assertRaisesRegex(RuntimeError, "frame|resource|limit"):
            server.JOBS._validate_motion_result(job, result)

    def test_job_scoped_release_rejects_incomplete_valid_looking_job(self):
        response = self.convert()[1]
        job = self.wait_job(response["id"])
        with server.JOBS.lock:
            stored = server.JOBS.jobs[response["id"]]
            removed = stored["artifacts"].pop(0)
        status, body = self.request("POST", "/jobs/%s/release" % response["id"], {"lane": "nsfw"})
        self.assertEqual(status, 409, body)
        self.assertTrue((server.PENDING / removed["name"]).is_file())
        self.assertFalse((server.ARTIFACTS / removed["name"]).exists())
        self.assertTrue(all(item["pending"] for item in server.JOBS.jobs[response["id"]]["artifacts"]))

    def test_nested_malformed_recovery_marks_only_affected_job_failed(self):
        first = self.convert()[1]
        second = self.convert()[1]
        self.wait_job(first["id"])
        self.wait_job(second["id"])
        manifest_name = "%s-motion-manifest.json" % first["id"]
        manifest_path = server.PENDING / manifest_name
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        manifest["chunks"][0]["outputs"] = None
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        state_path = server.PENDING / server.MOTION_STATE
        state = json.loads(state_path.read_text(encoding="utf-8"))
        record = next(item for item in state["jobs"] if item["id"] == first["id"])
        manifest_artifact = next(item for item in record["artifacts"] if item["name"] == manifest_name)
        manifest_artifact["bytes"] = manifest_path.stat().st_size
        manifest_artifact["sha256"] = __import__("hashlib").sha256(manifest_path.read_bytes()).hexdigest()
        state_path.write_text(json.dumps(state), encoding="utf-8")
        runner = server.JobRunner()
        self.assertEqual(runner.jobs[first["id"]]["status"], "failed")
        self.assertFalse(runner.jobs[first["id"]]["releaseEligible"])
        self.assertEqual(runner.jobs[second["id"]]["status"], "done")
        self.assertTrue(runner.jobs[second["id"]]["releaseEligible"])

    def test_same_lane_workspace_swap_is_rejected_before_storage(self):
        original_assert = server.JOBS._assert_motion_binding
        calls = 0

        def swap_workspace(job, world):
            nonlocal calls
            calls += 1
            if calls == 2:
                replacement = server.MOTION_WORK / ("f" * 32)
                replacement.mkdir(parents=True, exist_ok=True)
                world["workspace"] = str(replacement)
            original_assert(job, world)

        with mock.patch.object(server.JOBS, "_assert_motion_binding", side_effect=swap_workspace):
            status, response = self.convert()
            self.assertEqual(status, 202)
            job = self.wait_job(response["id"], expected="failed")
        self.assertEqual(job["artifacts"], [])
        self.assertFalse(job["releaseEligible"])

    def test_recovery_reclaims_only_record_owned_motion_workspaces(self):
        owned_id = "a" * 32
        unknown_id = "b" * 32
        owned = server.MOTION_WORK / owned_id
        unknown = server.MOTION_WORK / unknown_id
        owned.mkdir(parents=True)
        unknown.mkdir(parents=True)
        (owned / "partial.tmp").write_bytes(b"synthetic")
        (unknown / "partial.tmp").write_bytes(b"synthetic")
        server.PENDING.mkdir(parents=True, exist_ok=True)
        (server.PENDING / server.MOTION_STATE).write_text(json.dumps({
            "version": 1,
            "jobs": [{
                "id": owned_id, "kind": "motion_glb", "status": "running", "lane": "nsfw",
                "artifacts": [], "logs": [],
            }],
        }), encoding="utf-8")
        runner = server.JobRunner()
        self.assertEqual(runner.jobs[owned_id]["status"], "failed")
        self.assertFalse(owned.exists())
        self.assertTrue(unknown.is_dir())

    def test_first_copy_failure_cleans_immediately_registered_temporary_file(self):
        output_dir = server.MOTION_WORK / "copy-failure"
        output_dir.mkdir(parents=True)
        name, kind, mime = OUTPUTS[0]
        (output_dir / name).write_bytes(b"synthetic-output")
        manifest = {"status": "failed", "outputs": [{"name": name, "kind": kind, "mime": mime}]}
        (output_dir / "motion-manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        job = {"id": "c" * 32, "lane": "nsfw", "artifacts": []}
        original_open = Path.open

        class FailingStream:
            def __init__(self, stream):
                self.stream = stream

            def read(self, *args):
                raise OSError("synthetic first-copy failure")

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return self.stream.__exit__(*args)

        def failing_open(self, *args, **kwargs):
            stream = original_open(self, *args, **kwargs)
            if self == output_dir / name and args and args[0] == "rb":
                return FailingStream(stream)
            return stream

        with mock.patch.object(Path, "open", failing_open):
            with self.assertRaises(OSError):
                server.JOBS._store_motion_outputs(job, output_dir, manifest)
        self.assertEqual(list(server.PENDING.glob("*.tmp")), [])

    def test_aggregate_motion_storage_budget_fails_before_publishing(self):
        output_dir = server.MOTION_WORK / "aggregate-budget"
        output_dir.mkdir(parents=True)
        manifest = {"status": "failed", "outputs": []}
        for name, kind, mime in OUTPUTS:
            (output_dir / name).write_bytes(b"x" * 32)
            manifest["outputs"].append({"name": name, "kind": kind, "mime": mime})
        (output_dir / "motion-manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        job = {"id": "d" * 32, "lane": "nsfw", "artifacts": []}
        with mock.patch.object(server, "MAX_MOTION_JOB_BYTES", 100, create=True):
            with self.assertRaisesRegex(RuntimeError, "aggregate|budget|storage"):
                server.JOBS._store_motion_outputs(job, output_dir, manifest)
        self.assertEqual(job["artifacts"], [])
        self.assertEqual(list(server.PENDING.glob("*.tmp")), [])

    def test_pending_artifact_response_streams_without_path_read_bytes(self):
        response = self.convert()[1]
        job = self.wait_job(response["id"])
        name = job["artifacts"][0]["name"]
        target = server.PENDING / name
        original_read = Path.read_bytes

        def no_whole_read(self):
            if self == target:
                raise AssertionError("whole artifact read")
            return original_read(self)

        try:
            with mock.patch.object(Path, "read_bytes", no_whole_read):
                status, payload = self.request("GET", "/pending/" + name)
        except Exception as error:
            self.fail("streaming artifact request failed: %s" % type(error).__name__)
        self.assertEqual(status, 200)
        self.assertEqual(payload, b"synthetic-motion")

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


def process_alive(pid):
    if os.name == "nt":
        import ctypes
        handle = ctypes.windll.kernel32.OpenProcess(0x1000, False, pid)
        if not handle:
            return False
        try:
            code = ctypes.c_ulong()
            if not ctypes.windll.kernel32.GetExitCodeProcess(handle, ctypes.byref(code)):
                return False
            return code.value == 259
        finally:
            ctypes.windll.kernel32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False


class MotionSubprocessTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="studio-motion-subprocess-")
        self.root = Path(self.temp.name)
        (self.root / "mocap.py").write_text("raise SystemExit(1)\n", encoding="utf-8")
        self.patches = [
            mock.patch.object(server, "ROOT", self.root),
            mock.patch.object(server, "REPO_ROOT", self.root),
            mock.patch.object(server, "_motion_python", lambda: sys.executable),
        ]
        for patch in self.patches:
            patch.start()

    def tearDown(self):
        for patch in reversed(self.patches):
            patch.stop()
        self.temp.cleanup()

    def write_script(self, source):
        (self.root / "mocap.py").write_text(source, encoding="utf-8")

    def execute(self):
        return server.execute_motion_conversion(
            self.root / "input.mp4", self.root / "output", 128, "cuda", 1,
        )

    def test_subprocess_environment_is_allowlisted(self):
        self.write_script(
            "import json, os, sys\n"
            "from pathlib import Path\n"
            "output = Path(sys.argv[sys.argv.index('--output') + 1])\n"
            "output.mkdir(parents=True, exist_ok=True)\n"
            "(output / 'env.json').write_text(json.dumps(sorted(os.environ)), encoding='utf-8')\n"
            "print('MOCAP_RESULT ' + json.dumps({'ok': True, 'result': {}}))\n"
        )
        with mock.patch.dict(os.environ, {"SYNTHETIC_SECRET": "must-not-cross"}):
            self.execute()
        environment = set(json.loads((self.root / "output" / "env.json").read_text(encoding="utf-8")))
        self.assertNotIn("SYNTHETIC_SECRET", environment)
        self.assertIn("DANCE_ROOT", environment)
        self.assertIn("HF_HUB_OFFLINE", environment)
        self.assertIn("TRANSFORMERS_OFFLINE", environment)

    def test_hung_subprocess_kills_only_its_owned_descendant_and_returns(self):
        self.write_script(
            "import subprocess, sys, time\n"
            "from pathlib import Path\n"
            "output = Path(sys.argv[sys.argv.index('--output') + 1])\n"
            "output.mkdir(parents=True, exist_ok=True)\n"
            "child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)'])\n"
            "(output / 'child.pid').write_text(str(child.pid), encoding='ascii')\n"
            "print('synthetic child started', flush=True)\n"
            "time.sleep(2)\n"
        )
        child_pid = None
        started = time.monotonic()
        try:
            with mock.patch.object(server, "MOTION_EXECUTION_TIMEOUT", 0.2, create=True), \
                    mock.patch.object(server, "MOTION_SHUTDOWN_TIMEOUT", 0.2, create=True):
                with self.assertRaises(server.MotionJobError):
                    self.execute()
            child_pid = int((self.root / "output" / "child.pid").read_text(encoding="ascii"))
            self.assertLess(time.monotonic() - started, 1.5)
            deadline = time.monotonic() + 1
            while process_alive(child_pid) and time.monotonic() < deadline:
                time.sleep(0.02)
            self.assertFalse(process_alive(child_pid), "owned descendant survived subprocess timeout")
        finally:
            if child_pid is not None and process_alive(child_pid):
                os.kill(child_pid, 15)


if __name__ == "__main__":
    unittest.main()
