#!/usr/bin/env python3
"""Verify the real local motion product path with private-media redaction."""
from __future__ import annotations

import base64
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
PRIVATE_MANIFEST = ROOT / ".tmp" / "mocap-spike" / "all-inputs.json"
RUN_ROOT = ROOT / ".tmp" / "task-4-product-verification"
DANCE_ROOT = ROOT / ".tmp" / "DANCE"
MOTION_PYTHON = ROOT / ".tmp" / "mocap-spike" / "venv" / "Scripts" / "python.exe"
MAX_BASE64 = 48 * 1024 * 1024


class VerificationError(RuntimeError):
    pass


def require(condition, message):
    if not condition:
        raise VerificationError(message)


def numeric(value):
    try:
        return float(str(value).strip())
    except (TypeError, ValueError):
        return None


def select_source():
    """Select internally; never emit the source path, identifier, hash, or content."""
    try:
        entries = json.loads(PRIVATE_MANIFEST.read_text(encoding="utf-8"))
    except Exception:
        raise VerificationError("The supplied private-input manifest is unavailable.") from None
    require(isinstance(entries, list) and entries, "The supplied private-input manifest is empty.")
    candidates = []
    for entry in entries:
        if not isinstance(entry, dict) or entry.get("duplicate_of"):
            continue
        duration = numeric(entry.get("duration"))
        frames = numeric(entry.get("frames"))
        if duration is None or duration <= 0:
            continue
        try:
            source = Path(entry["path"])
            if not source.is_absolute():
                source = PRIVATE_MANIFEST.parent / source
            source = source.resolve()
        except Exception:
            continue
        if source.is_file() and source.suffix.lower() == ".mp4":
            candidates.append((duration, frames or 0, source.stat().st_size, entry, source))
    require(candidates, "No unique supplied MP4 is available for real verification.")
    duration, declared_frames, _, entry, source = min(candidates, key=lambda item: item[:3])
    try:
        with source.open("rb") as handle:
            header = handle.read(16)
        size = source.stat().st_size
    except OSError:
        raise VerificationError("The selected private MP4 could not be read.") from None
    require(size > 16 and header[4:8] == b"ftyp", "The selected private input is not a valid MP4 container.")
    encoded_size = 4 * ((size + 2) // 3)
    require(encoded_size + 4096 <= MAX_BASE64, "The shortest supplied MP4 exceeds the product request limit.")
    return source, {
        "duration": duration,
        "declared_frames": int(declared_frames) if declared_frames > 0 else None,
        "bytes": size,
        "private_tokens": [str(source), source.name, str(entry.get("id") or ""), str(entry.get("sha256") or "")],
    }


def free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", 0))
        return int(listener.getsockname()[1])


def request(port, method, route, cookie=None, payload=None, timeout=30):
    data = None
    headers = {"Connection": "close"}
    if cookie:
        headers["Cookie"] = cookie
    if payload is not None:
        data = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(
        "http://127.0.0.1:%d%s" % (port, route), data=data, headers=headers, method=method
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            return response.status, response.headers, response.read()
    except urllib.error.HTTPError as error:
        return error.code, error.headers, error.read()
    except (OSError, urllib.error.URLError):
        raise VerificationError("A local product HTTP request could not be completed.") from None


def json_body(raw):
    try:
        value = json.loads(raw.decode("utf-8"))
    except Exception:
        raise VerificationError("The local product returned invalid JSON.") from None
    require(isinstance(value, (dict, list)), "The local product returned an unexpected JSON shape.")
    return value


def create_session(port, lane):
    status, headers, raw = request(
        port, "POST", "/api/session", payload={"dob": "1980-01-01", "lane": lane}
    )
    body = json_body(raw)
    require(status == 200 and body.get("verified") is True and body.get("lane") == lane,
            "The 21+ %s session could not be created." % lane)
    cookie = headers.get("Set-Cookie", "").split(";", 1)[0]
    require(cookie.startswith("hm_session="), "The local product did not issue a session cookie.")
    return cookie


def start_process(command, cwd, env):
    flags = subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0
    return subprocess.Popen(
        command,
        cwd=str(cwd),
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=flags,
    )


def stop_process(process):
    if process is None or process.poll() is not None:
        return
    try:
        process.terminate()
        process.wait(timeout=15)
    except Exception:
        try:
            process.kill()
            process.wait(timeout=5)
        except Exception:
            pass


def wait_for_app(process, port):
    deadline = time.monotonic() + 45
    while time.monotonic() < deadline:
        require(process.poll() is None, "The isolated app server exited during startup.")
        try:
            status, _, raw = request(port, "GET", "/api/me", timeout=3)
            if status == 200 and isinstance(json_body(raw), dict):
                return
        except VerificationError:
            pass
        time.sleep(0.25)
    raise VerificationError("The isolated app server did not become ready.")


def wait_for_node(process, app_port, cookie):
    deadline = time.monotonic() + 45
    while time.monotonic() < deadline:
        require(process.poll() is None, "The isolated studio node exited during startup.")
        try:
            status, _, raw = request(app_port, "GET", "/api/studio/health", cookie=cookie, timeout=5)
            body = json_body(raw)
            if status == 200 and body.get("node", {}).get("up") is True:
                return
        except VerificationError:
            pass
        time.sleep(0.5)
    raise VerificationError("The isolated studio node did not become ready.")


def read_glb(path):
    try:
        raw = path.read_bytes()
        require(len(raw) >= 20 and raw[:4] == b"glTF", "A motion GLB has an invalid header.")
        version, declared = struct.unpack_from("<II", raw, 4)
        json_length, json_type = struct.unpack_from("<II", raw, 12)
        require(version == 2 and declared == len(raw) and json_type == 0x4E4F534A,
                "A motion GLB has an invalid container.")
        document = json.loads(raw[20:20 + json_length].decode("utf-8"))
    except VerificationError:
        raise
    except Exception:
        raise VerificationError("A motion GLB could not be parsed.") from None
    require(isinstance(document, dict), "A motion GLB has an invalid document.")
    animations = document.get("animations")
    require(isinstance(animations, list) and animations, "A motion GLB has no animation.")
    for animation in animations:
        channels = animation.get("channels") if isinstance(animation, dict) else None
        samplers = animation.get("samplers") if isinstance(animation, dict) else None
        require(isinstance(channels, list) and channels and isinstance(samplers, list) and samplers,
                "A motion GLB animation is incomplete.")
        for channel in channels:
            require(isinstance(channel, dict) and isinstance(channel.get("sampler"), int)
                    and 0 <= channel["sampler"] < len(samplers)
                    and isinstance(channel.get("target"), dict)
                    and isinstance(channel["target"].get("node"), int)
                    and 0 <= channel["target"]["node"] < len(document.get("nodes", [])),
                    "A motion GLB animation has invalid channel references.")
    return document, len(animations)


def chunk_artifact(chunk, by_name, kind, suffix):
    matches = [by_name[name] for name in chunk.get("outputs", [])
               if name in by_name and by_name[name].get("kind") == kind and name.endswith(suffix)]
    require(len(matches) == 1, "A motion chunk is missing a required artifact.")
    return matches[0]


def validate_outputs(job, pending, source_info):
    import numpy as np

    motion = job.get("motion") or {}
    decoded = motion.get("decodedFrames")
    require(job.get("status") == "done" and isinstance(decoded, int) and decoded > 0,
            "The completed motion job has invalid frame accounting.")
    require(motion.get("processedFrames") == decoded
            and motion.get("chunkFrames") == 128
            and motion.get("dinoBatchSize") == 1
            and motion.get("rig") == "Bear"
            and motion.get("stitched") is False,
            "The completed motion job has invalid production settings.")
    artifacts = job.get("artifacts")
    require(isinstance(artifacts, list) and artifacts, "The motion job has no artifacts.")
    require(all(item.get("pending") is True for item in artifacts),
            "Motion artifacts were released before explicit approval.")
    by_name = {item.get("name"): item for item in artifacts}
    require(len(by_name) == len(artifacts), "Motion artifact names are not unique.")
    for name, artifact in by_name.items():
        require(isinstance(name, str) and re.fullmatch(r"[A-Za-z0-9._-]+", name) and ".." not in name,
                "A motion artifact name is unsafe.")
        path = pending / name
        require(path.is_file() and path.stat().st_size == artifact.get("bytes"),
                "A pending motion artifact is missing or incomplete.")
    manifests = [item for item in artifacts if item.get("kind") == "motion_manifest"]
    require(len(manifests) == 1, "The motion result manifest is missing.")
    try:
        manifest = json.loads((pending / manifests[0]["name"]).read_text(encoding="utf-8"))
    except Exception:
        raise VerificationError("The motion result manifest could not be read.") from None
    serialized = json.dumps({"job": job, "manifest": manifest})
    require(not any(token and token in serialized for token in source_info["private_tokens"]),
            "Private source identifiers leaked into product metadata.")
    require(manifest.get("status") == "done"
            and manifest.get("decoded_frames") == decoded
            and manifest.get("processed_frames") == decoded
            and manifest.get("chunk_frames") == 128
            and manifest.get("dino_batch_size") == 1
            and manifest.get("rig") == "Bear"
            and manifest.get("stitched") is False
            and manifest.get("human_retargeting") is False,
            "The motion manifest has invalid production metadata.")
    chunks = manifest.get("chunks")
    require(isinstance(chunks, list) and len(chunks) == (decoded + 127) // 128
            and motion.get("chunks") == len(chunks),
            "The motion chunk count does not account for every decoded frame.")
    require(len(artifacts) == 5 * len(chunks) + 1, "The motion artifact count is incomplete.")
    summaries = []
    expected_start = 0
    for index, chunk in enumerate(chunks):
        require(isinstance(chunk, dict) and chunk.get("index") == index
                and chunk.get("start") == expected_start
                and chunk.get("frames") == min(128, decoded - expected_start)
                and chunk.get("valid") is True and chunk.get("rig") == "Bear",
                "A motion chunk has invalid frame accounting.")
        frames = chunk["frames"]
        pose_item = chunk_artifact(chunk, by_name, "motion_pose", "-pose.npy")
        rotation_item = chunk_artifact(chunk, by_name, "motion_rotation", "-rotation.npy")
        bvh_item = chunk_artifact(chunk, by_name, "motion_bvh", "-motion.bvh")
        mesh_item = chunk_artifact(chunk, by_name, "motion_glb", "-mesh.glb")
        skeleton_item = chunk_artifact(chunk, by_name, "motion_skeleton_glb", "-skeleton.glb")
        try:
            pose = np.load(pending / pose_item["name"], allow_pickle=False)
            rotation = np.load(pending / rotation_item["name"], allow_pickle=False)
        except Exception:
            raise VerificationError("Motion prediction arrays could not be read.") from None
        require(pose.ndim >= 2 and rotation.ndim >= 2 and pose.size and rotation.size
                and pose.shape[0] == frames and rotation.shape[0] == frames,
                "Motion prediction arrays do not match the chunk frame count.")
        require(bool(np.isfinite(pose).all() and np.isfinite(rotation).all()),
                "Motion prediction arrays contain non-finite values.")
        try:
            bvh = (pending / bvh_item["name"]).read_text(encoding="utf-8", errors="strict")
        except Exception:
            raise VerificationError("A motion BVH could not be read.") from None
        match = re.search(r"(?m)^\s*Frames:\s*(\d+)\s*$", bvh)
        lines = bvh.splitlines()
        frame_time_index = next(
            (index for index, line in enumerate(lines)
             if re.fullmatch(r"\s*Frame Time:\s*\S+\s*", line)),
            None,
        )
        motion_lines = lines[frame_time_index + 1:] if frame_time_index is not None else []
        while motion_lines and not motion_lines[-1].strip():
            motion_lines.pop()
        try:
            motion_values = np.asarray(
                [[float(value) for value in line.split()] for line in motion_lines],
                dtype=np.float64,
            )
            valid_motion = (len(motion_lines) == frames and motion_values.size > 0
                            and motion_values.shape[0] == frames
                            and bool(np.isfinite(motion_values).all()))
        except (TypeError, ValueError):
            valid_motion = False
        require(bvh.strip() and "HIERARCHY" in bvh and "MOTION" in bvh and match
                and int(match.group(1)) == frames and frame_time_index is not None and valid_motion,
                "A motion BVH is empty or has incomplete frames.")
        mesh, mesh_animations = read_glb(pending / mesh_item["name"])
        skeleton, skeleton_animations = read_glb(pending / skeleton_item["name"])
        require(mesh.get("meshes") and mesh.get("skins"), "The Bear mesh GLB is not skinned.")
        require(skeleton.get("nodes"), "The Bear skeleton GLB has no skeleton nodes.")
        summaries.append({
            "index": index,
            "start": expected_start,
            "frames": frames,
            "pose_shape": list(pose.shape),
            "rotation_shape": list(rotation.shape),
            "finite_arrays": True,
            "bvh_frames": int(match.group(1)),
            "mesh_animations": mesh_animations,
            "skeleton_animations": skeleton_animations,
        })
        expected_start += frames
    require(expected_start == decoded, "Motion chunks do not account for every decoded frame.")
    return summaries


def safe_job_failure(job, source_info):
    detail = str(job.get("error") or "Motion conversion failed.")
    if (len(detail) > 300 or re.search(r"(?:[A-Za-z]:\\|\\\\|/)", detail)
            or any(token and token in detail for token in source_info["private_tokens"])):
        return "Motion conversion failed; private detail suppressed."
    return detail


def run():
    source, source_info = select_source()
    require(MOTION_PYTHON.is_file(), "The ignored DANCE Python environment is unavailable.")
    require((DANCE_ROOT / "checkpoints" / "video2pos2rot_epoch60.pt").is_file(),
            "The ignored DANCE checkpoint is unavailable.")
    node_binary = shutil.which("node")
    require(node_binary is not None, "Node.js is unavailable for product verification.")
    RUN_ROOT.mkdir(parents=True, exist_ok=True)
    run_dir = RUN_ROOT / ("run-%s-%d" % (
        datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ"), os.getpid()
    ))
    run_dir.mkdir(parents=True, exist_ok=False)
    pending = run_dir / "pending"
    artifacts = run_dir / "artifacts"
    motion_work = run_dir / "motion-work"
    data_dir = run_dir / "app-data"
    for directory in (pending, artifacts, motion_work, data_dir):
        directory.mkdir(parents=True, exist_ok=True)
    app_port = free_port()
    node_port = free_port()
    token = secrets.token_urlsafe(32)
    base_env = os.environ.copy()
    base_env.update({
        "STUDIO_TOKEN": token,
        "STUDIO_HOST": "127.0.0.1",
        "STUDIO_PORT": str(node_port),
        "STUDIO_ARTIFACT_DIR": str(artifacts),
        "STUDIO_PENDING_DIR": str(pending),
        "STUDIO_MOTION_WORK_DIR": str(motion_work),
        "MOCAP_PYTHON": str(MOTION_PYTHON),
        "DANCE_ROOT": str(DANCE_ROOT),
        "PYTHONUNBUFFERED": "1",
    })
    app_env = base_env.copy()
    app_env.update({
        "PORT": str(app_port),
        "HM_HOST": "127.0.0.1",
        "HM_DATA_DIR": str(data_dir),
        "HM_HER_IMAGE_DIR": str(data_dir / "her-images"),
        "HM_SECRET": secrets.token_hex(32),
        "STUDIO_NODE_DIR": str(ROOT / "studio_node"),
        "STUDIO_NODE_URL": "http://127.0.0.1:%d" % node_port,
    })
    node_process = None
    app_process = None
    started = time.monotonic()
    try:
        node_process = start_process([sys.executable, str(ROOT / "studio_node" / "server.py")], ROOT, base_env)
        app_process = start_process([node_binary, "server/index.mjs"], ROOT / "app", app_env)
        wait_for_app(app_process, app_port)
        nsfw_cookie = create_session(app_port, "nsfw")
        sfw_cookie = create_session(app_port, "sfw")
        wait_for_node(node_process, app_port, nsfw_cookie)
        status, _, raw = request(app_port, "GET", "/api/assets", cookie=nsfw_cookie)
        assets_before = json_body(raw)
        require(status == 200, "The initial asset store could not be read.")
        try:
            encoded = base64.b64encode(source.read_bytes()).decode("ascii")
        except OSError:
            raise VerificationError("The selected private MP4 could not be prepared.") from None
        status, _, raw = request(app_port, "POST", "/api/convert", cookie=nsfw_cookie, payload={
            "name": "private-input.mp4",
            "mime": "video/mp4",
            "title": "Private motion verification",
            "dataBase64": encoded,
            "mode": "motion",
            "chunkFrames": 128,
            "device": "cuda",
        }, timeout=330)
        del encoded
        response = json_body(raw)
        require(status == 202 and isinstance(response.get("job"), dict),
            "Motion submission did not return HTTP 202 with a StudioJob.")
        job = response["job"]
        require(job.get("kind") == "motion_glb" and isinstance(job.get("id"), str)
                and job.get("status") in ("queued", "running"),
                "Motion submission returned an invalid StudioJob.")
        job_id = job["id"]
        status, _, _ = request(app_port, "GET", "/api/studio/jobs/" + job_id, cookie=sfw_cookie)
        require(status == 404, "The SFW lane could read the private motion job.")
        deadline = time.monotonic() + 3600
        last_progress = -1
        progress_updates = 0
        while time.monotonic() < deadline:
            status, _, raw = request(app_port, "GET", "/api/studio/jobs/" + job_id, cookie=nsfw_cookie)
            job = json_body(raw).get("job") if status == 200 else None
            require(isinstance(job, dict), "The private motion job disappeared while polling.")
            progress = job.get("progress")
            require(isinstance(progress, int) and last_progress <= progress <= 100,
                    "Motion job progress was invalid or regressed.")
            if progress != last_progress:
                progress_updates += 1
                last_progress = progress
            if job.get("status") == "done":
                break
            if job.get("status") == "failed":
                partial = job.get("artifacts") or []
                require(all(item.get("pending") is True for item in partial),
                        "Failed motion outputs were not pending.")
                for item in partial:
                    artifact_status, _, _ = request(
                        app_port, "GET", "/api/studio/files/" + item["name"], cookie=nsfw_cookie
                    )
                    require(artifact_status == 404, "Failed motion output was downloadable before release.")
                release_status, _, _ = request(
                    app_port, "POST", "/api/studio/jobs/" + job_id + "/release", cookie=nsfw_cookie, payload={}
                )
                require(release_status == 409, "A failed motion job could be explicitly released.")
                raise VerificationError(safe_job_failure(job, source_info))
            require(job.get("status") in ("queued", "running"), "The motion job entered an unknown state.")
            time.sleep(2)
        else:
            raise VerificationError("The real motion job did not complete within one hour.")
        require(job.get("progress") == 100 and job.get("error") is None,
                "The completed motion job did not reach a clean success state.")
        chunk_summaries = validate_outputs(job, pending, source_info)
        names = [item["name"] for item in job["artifacts"]]
        for name in names:
            artifact_status, _, _ = request(app_port, "GET", "/api/studio/files/" + name, cookie=nsfw_cookie)
            require(artifact_status == 404, "A motion artifact was downloadable before explicit release.")
        status, _, raw = request(
            app_port, "POST", "/api/studio/jobs/" + job_id + "/release", cookie=nsfw_cookie, payload={}
        )
        released = json_body(raw).get("job") if status == 200 else None
        require(isinstance(released, dict) and released.get("status") == "done"
                and len(released.get("artifacts", [])) == len(names)
                and all(item.get("pending") is False for item in released["artifacts"]),
                "Explicit release did not settle every motion artifact.")
        for artifact in released["artifacts"]:
            name = artifact["name"]
            artifact_status, _, content = request(
                app_port, "GET", "/api/studio/files/" + name, cookie=nsfw_cookie, timeout=120
            )
            require(artifact_status == 200 and len(content) == artifact["bytes"],
                    "A released motion artifact could not be downloaded intact.")
            sfw_status, _, _ = request(app_port, "GET", "/api/studio/files/" + name, cookie=sfw_cookie, timeout=120)
            require(sfw_status == 404, "The SFW lane could download a private motion artifact.")
            require((artifacts / name).is_file() and not (pending / name).exists(),
                    "Explicit release did not move the artifact out of pending storage.")
        status, _, raw = request(app_port, "GET", "/api/assets", cookie=nsfw_cookie)
        assets_after = json_body(raw)
        require(status == 200 and assets_after == assets_before,
                "Motion conversion changed the asset store; no upload is permitted.")
        result = {
            "ok": True,
            "selection": "shortest unique supplied MP4",
            "source_bytes": source_info["bytes"],
            "source_duration_seconds": round(source_info["duration"], 3),
            "source_declared_frames": source_info["declared_frames"],
            "http_status": 202,
            "job_status": job["status"],
            "progress": job["progress"],
            "progress_updates": progress_updates,
            "decoded_frames": job["motion"]["decodedFrames"],
            "processed_frames": job["motion"]["processedFrames"],
            "chunk_frames": job["motion"]["chunkFrames"],
            "dino_batch_size": job["motion"]["dinoBatchSize"],
            "chunks": chunk_summaries,
            "artifact_count": len(names),
            "rig": job["motion"]["rig"],
            "stitched": job["motion"]["stitched"],
            "human_retargeting": False,
            "pending_before_release": True,
            "explicit_release": True,
            "pending_after_release": False,
            "sfw_job_denied": True,
            "sfw_artifacts_denied": True,
            "assets_unchanged": True,
            "asset_count": len(assets_after.get("assets", [])),
            "private_metadata_leak": False,
            "elapsed_seconds": round(time.monotonic() - started, 1),
        }
        print(json.dumps(result, indent=2), flush=True)
    finally:
        stop_process(app_process)
        stop_process(node_process)


if __name__ == "__main__":
    try:
        run()
    except VerificationError as error:
        print(json.dumps({"ok": False, "error": str(error)}, indent=2), flush=True)
        raise SystemExit(1)
    except Exception as error:
        print(json.dumps({
            "ok": False,
            "error": "Unexpected verification failure (%s); private detail suppressed." % type(error).__name__,
        }, indent=2), flush=True)
        raise SystemExit(1)
