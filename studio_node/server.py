#!/usr/bin/env python3
"""Her-Me's Studio Node.

Local compute service for the studio app. It builds GLB assets in-process, and
uses a local Blender install (headless, through bpy) for renders, turntables and
VRM export when Blender is present.

Run:  python3 studio_node/server.py
Bound to 127.0.0.1 only. Every POST needs the shared token in studio_node/.token.
"""

import base64
import hashlib
import json
import math
import os
import queue
import re
import shutil
import struct
import subprocess
import sys
import threading
import time
import traceback
import urllib.request
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import convert as converter
import mannequin as mannequin_pipeline
import tts as narration

VERSION = "1.0.0"
ROOT = Path(__file__).resolve().parent
REPO_ROOT = ROOT.parent
ARTIFACTS = Path(os.environ.get("STUDIO_ARTIFACT_DIR", str(ROOT / "artifacts")))
PENDING = Path(os.environ.get("STUDIO_PENDING_DIR", str(ROOT / "pending")))
MOTION_WORK = Path(os.environ.get("STUDIO_MOTION_WORK_DIR", str(PENDING / "motion-work")))
SAFETY = ROOT / "safety"
HOST = os.environ.get("STUDIO_HOST", "127.0.0.1")
PORT = int(os.environ.get("STUDIO_PORT", "4311"))
TOKEN_FILE = ROOT / ".token"
_BLENDER_ROOT = Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Blender Foundation"
BLENDER_CANDIDATES = sorted(_BLENDER_ROOT.glob("Blender */blender.exe"), reverse=True)


def discover_blender():
    """Find an executable without requiring Blender to be on PATH."""
    configured = os.environ.get("BLENDER_PATH", "").strip()
    if configured and Path(configured).is_file():
        return configured
    on_path = shutil.which("blender")
    if on_path and Path(on_path).is_file():
        return on_path
    for candidate in BLENDER_CANDIDATES:
        if Path(candidate).is_file():
            return str(candidate)
    return ""


BLENDER = discover_blender()
OLLAMA = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434")
SHAPES = ("box", "sphere", "cylinder", "torus", "cone", "plane")

ARTIFACTS.mkdir(parents=True, exist_ok=True)
SAFETY.mkdir(parents=True, exist_ok=True)


def token():
    if os.environ.get("STUDIO_TOKEN"):
        return os.environ["STUDIO_TOKEN"].strip()
    if TOKEN_FILE.exists():
        return TOKEN_FILE.read_text(encoding="utf-8").strip()
    value = base64.urlsafe_b64encode(os.urandom(24)).decode().rstrip("=")
    TOKEN_FILE.write_text(value, encoding="utf-8")
    try:
        TOKEN_FILE.chmod(0o600)
    except OSError:
        pass
    return value


TOKEN = token()
LANE_MANIFEST = ".artifact-lanes.json"
LANE_LOCK = threading.RLock()


def normalize_lane(value):
    return "nsfw" if value == "nsfw" else "sfw"


def _read_lanes(root):
    try:
        value = json.loads((root / LANE_MANIFEST).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except (OSError, ValueError, TypeError):
        return None
    return value if isinstance(value, dict) else None


def _write_lanes(root, lanes):
    root.mkdir(parents=True, exist_ok=True)
    temporary = root / (LANE_MANIFEST + ".%d.tmp" % os.getpid())
    temporary.write_text(json.dumps(lanes, sort_keys=True), encoding="utf-8")
    os.replace(str(temporary), str(root / LANE_MANIFEST))


def _remember_lane(root, name, lane):
    with LANE_LOCK:
        lanes = _read_lanes(root)
        if lanes is None:
            raise ValueError("Artifact lane metadata is unavailable")
        lanes[name] = normalize_lane(lane)
        _write_lanes(root, lanes)


def _forget_lane(root, name):
    with LANE_LOCK:
        lanes = _read_lanes(root)
        if lanes is None:
            raise ValueError("Artifact lane metadata is unavailable")
        if name in lanes:
            del lanes[name]
            _write_lanes(root, lanes)


def _artifact_lane(root, name):
    with LANE_LOCK:
        lanes = _read_lanes(root)
        if lanes is None:
            return None
        lane = lanes.get(name)
        return lane if lane in ("sfw", "nsfw") else None


def slug(text, limit=40):
    cleaned = re.sub(r"[^a-z0-9]+", "-", (text or "world").lower()).strip("-")
    return (cleaned or "world")[:limit]


def hex_rgb(value):
    raw = (value or "#888888").lstrip("#")
    if len(raw) != 6:
        raw = "888888"
    return [int(raw[i : i + 2], 16) / 255.0 for i in (0, 2, 4)] + [1.0]


# ---------------------------------------------------------------------------
# In-house GLB writer (glTF 2.0 binary). No third-party libraries.
# ---------------------------------------------------------------------------


class GLB:
    def __init__(self, generator="Her-Me's Studio Node"):
        self.doc = {
            "asset": {"version": "2.0", "generator": generator},
            "scene": 0,
            "scenes": [{"nodes": []}],
            "nodes": [],
            "meshes": [],
            "materials": [],
            "accessors": [],
            "bufferViews": [],
            "buffers": [{"byteLength": 0}],
        }
        self.bin = bytearray()

    def _view(self, raw, target=None):
        while len(self.bin) % 4:
            self.bin += b"\x00"
        offset = len(self.bin)
        self.bin += raw
        view = {"buffer": 0, "byteOffset": offset, "byteLength": len(raw)}
        if target is not None:
            view["target"] = target
        self.doc["bufferViews"].append(view)
        return len(self.doc["bufferViews"]) - 1

    def _accessor(self, view, component, count, kind, limits=None):
        accessor = {
            "bufferView": view,
            "componentType": component,
            "count": count,
            "type": kind,
        }
        if limits:
            accessor.update(limits)
        self.doc["accessors"].append(accessor)
        return len(self.doc["accessors"]) - 1

    def material(self, color, rough=0.42, metal=0.35, double=False, emissive=None):
        entry = {
            "name": color,
            "pbrMetallicRoughness": {
                "baseColorFactor": hex_rgb(color),
                "metallicFactor": metal,
                "roughnessFactor": rough,
            },
        }
        if emissive:
            entry["emissiveFactor"] = hex_rgb(emissive)[:3]
        if double:
            entry["doubleSided"] = True
        self.doc["materials"].append(entry)
        return len(self.doc["materials"]) - 1

    def mesh(self, positions, normals, indices, material):
        pos = struct.pack("<%df" % len(positions), *positions)
        nrm = struct.pack("<%df" % len(normals), *normals)
        idx = struct.pack("<%dI" % len(indices), *indices)
        pos_view = self._view(pos, 34962)
        nrm_view = self._view(nrm, 34962)
        idx_view = self._view(idx, 34963)
        xs = positions[0::3]
        ys = positions[1::3]
        zs = positions[2::3]
        pos_acc = self._accessor(
            pos_view, 5126, len(positions) // 3, "VEC3",
            {"min": [min(xs), min(ys), min(zs)], "max": [max(xs), max(ys), max(zs)]},
        )
        nrm_acc = self._accessor(nrm_view, 5126, len(normals) // 3, "VEC3")
        idx_acc = self._accessor(idx_view, 5125, len(indices), "SCALAR")
        self.doc["meshes"].append(
            {
                "primitives": [
                    {
                        "attributes": {"POSITION": pos_acc, "NORMAL": nrm_acc},
                        "indices": idx_acc,
                        "material": material,
                    }
                ]
            }
        )
        return len(self.doc["meshes"]) - 1

    def node(self, mesh=None, translation=None, scale=None, children=None, name=None, extras=None):
        entry = {}
        if name:
            entry["name"] = name
        if mesh is not None:
            entry["mesh"] = mesh
        if translation:
            entry["translation"] = translation
        if scale:
            s = scale if isinstance(scale, list) else [scale, scale, scale]
            entry["scale"] = s
        if children:
            entry["children"] = children
        if extras:
            entry["extras"] = extras
        self.doc["nodes"].append(entry)
        return len(self.doc["nodes"]) - 1

    def camera(self, name="StudioCamera"):
        self.doc.setdefault("cameras", []).append(
            {
                "type": "perspective",
                "perspective": {"yfov": 0.7, "znear": 0.1, "zfar": 200},
            }
        )
        index = len(self.doc["cameras"]) - 1
        node = self.node(name=name)
        self.doc["nodes"][node]["camera"] = index
        self.doc["nodes"][node]["translation"] = [6.4, 4.2, 7.4]
        return node

    def save(self, path):
        doc = self.doc
        doc["buffers"][0]["byteLength"] = len(self.bin)
        json_bytes = json.dumps(doc, separators=(",", ":")).encode("utf-8")
        while len(json_bytes) % 4:
            json_bytes += b" "
        bin_bytes = bytes(self.bin)
        while len(bin_bytes) % 4:
            bin_bytes += b"\x00"
        total = 12 + 8 + len(json_bytes) + (8 + len(bin_bytes) if bin_bytes else 0)
        with open(path, "wb") as handle:
            handle.write(struct.pack("<III", 0x46546C67, 2, total))
            handle.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
            handle.write(json_bytes)
            if bin_bytes:
                handle.write(struct.pack("<II", len(bin_bytes), 0x004E4942))
                handle.write(bin_bytes)
        return path


def _box():
    faces = [
        ((1, 0, 0), [(1, -1, 1), (1, -1, -1), (1, 1, -1), (1, 1, 1)]),
        ((-1, 0, 0), [(-1, -1, -1), (-1, -1, 1), (-1, 1, 1), (-1, 1, -1)]),
        ((0, 1, 0), [(-1, 1, 1), (1, 1, 1), (1, 1, -1), (-1, 1, -1)]),
        ((0, -1, 0), [(-1, -1, -1), (1, -1, -1), (1, -1, 1), (-1, -1, 1)]),
        ((0, 0, 1), [(-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)]),
        ((0, 0, -1), [(1, -1, -1), (-1, -1, -1), (-1, 1, -1), (1, 1, -1)]),
    ]
    positions, normals, indices = [], [], []
    for normal, quad in faces:
        base = len(positions) // 3
        for vertex in quad:
            positions.extend([vertex[0] * 0.5, vertex[1] * 0.5, vertex[2] * 0.5])
            normals.extend(normal)
        indices.extend([base, base + 1, base + 2, base, base + 2, base + 3])
    return positions, normals, indices


def _sphere(radius=0.5, segments=20, rings=12):
    positions, normals, indices = [], [], []
    for ring in range(rings + 1):
        v = ring / rings
        phi = v * math.pi
        for seg in range(segments + 1):
            u = seg / segments
            theta = u * math.tau
            x = math.sin(phi) * math.cos(theta)
            y = math.cos(phi)
            z = math.sin(phi) * math.sin(theta)
            positions.extend([x * radius, y * radius, z * radius])
            normals.extend([x, y, z])
    for ring in range(rings):
        for seg in range(segments):
            a = ring * (segments + 1) + seg
            b = a + segments + 1
            indices.extend([a, b, a + 1, a + 1, b, b + 1])
    return positions, normals, indices


def _cylinder(radius=0.4, height=1.6, segments=24):
    positions, normals, indices = [], [], []
    half = height / 2
    for seg in range(segments + 1):
        theta = seg / segments * math.tau
        x, z = math.cos(theta) * radius, math.sin(theta) * radius
        positions.extend([x, -half, z, x, half, z])
        normals.extend([math.cos(theta), 0, math.sin(theta), math.cos(theta), 0, math.sin(theta)])
    for seg in range(segments):
        a = seg * 2
        indices.extend([a, a + 2, a + 1, a + 1, a + 2, a + 3])
    for sign in (-1, 1):
        center = len(positions) // 3
        positions.extend([0, sign * half, 0])
        normals.extend([0, sign, 0])
        start = len(positions) // 3
        for seg in range(segments + 1):
            theta = seg / segments * math.tau
            positions.extend([math.cos(theta) * radius, sign * half, math.sin(theta) * radius])
            normals.extend([0, sign, 0])
        for seg in range(segments):
            a = start + seg
            if sign > 0:
                indices.extend([center, a, a + 1])
            else:
                indices.extend([center, a + 1, a])
    return positions, normals, indices


def _cone(radius=0.6, height=1.8, segments=24):
    positions, normals, indices = [], [], []
    half = height / 2
    slope = radius / height
    for seg in range(segments + 1):
        theta = seg / segments * math.tau
        x, z = math.cos(theta), math.sin(theta)
        positions.extend([x * radius, -half, z * radius, 0, half, 0])
        normals.extend([x, slope, z, x, slope, z])
    for seg in range(segments):
        a = seg * 2
        indices.extend([a, a + 2, a + 1])
    center = len(positions) // 3
    positions.extend([0, -half, 0])
    normals.extend([0, -1, 0])
    start = len(positions) // 3
    for seg in range(segments + 1):
        theta = seg / segments * math.tau
        positions.extend([math.cos(theta) * radius, -half, math.sin(theta) * radius])
        normals.extend([0, -1, 0])
    for seg in range(segments):
        indices.extend([center, start + seg + 1, start + seg])
    return positions, normals, indices


def _torus(radius=0.55, tube=0.18, segments=28, sides=14):
    positions, normals, indices = [], [], []
    for seg in range(segments + 1):
        u = seg / segments * math.tau
        for side in range(sides + 1):
            v = side / sides * math.tau
            x = (radius + tube * math.cos(v)) * math.cos(u)
            y = tube * math.sin(v)
            z = (radius + tube * math.cos(v)) * math.sin(u)
            nx = math.cos(v) * math.cos(u)
            ny = math.sin(v)
            nz = math.cos(v) * math.sin(u)
            positions.extend([x, y, z])
            normals.extend([nx, ny, nz])
    for seg in range(segments):
        for side in range(sides):
            a = seg * (sides + 1) + side
            b = a + sides + 1
            indices.extend([a, b, a + 1, a + 1, b, b + 1])
    return positions, normals, indices


def _plane(size=2.0):
    return (
        [-size / 2, 0, -size / 2, size / 2, 0, -size / 2, size / 2, 0, size / 2, -size / 2, 0, size / 2],
        [0, 1, 0] * 4,
        [0, 2, 1, 0, 3, 2],
    )


GEOMETRY = {
    "box": _box,
    "sphere": _sphere,
    "cylinder": _cylinder,
    "cone": _cone,
    "torus": _torus,
    "plane": _plane,
}


def scene_glb(world, out_path, options=None):
    options = options or {}
    glb = GLB()
    nodes = []
    materials = {}
    meshes = {}

    def mesh_for(shape, color):
        key = (shape, color)
        if key not in meshes:
            positions, normals, indices = GEOMETRY.get(shape, _box)()
            material = materials.get(color)
            if material is None:
                material = glb.material(color, double=(shape == "plane"))
                materials[color] = material
            meshes[key] = glb.mesh(positions, normals, indices, material)
        return meshes[key]

    for obj in world.get("objects", []):
        shape = obj.get("shape") if obj.get("shape") in SHAPES else "box"
        position = obj.get("position") or [0, 0.5, 0]
        nodes.append(
            glb.node(
                mesh=mesh_for(shape, obj.get("color", "#888888")),
                translation=[float(position[0]), float(position[1]), float(position[2])],
                scale=float(obj.get("scale", 1)),
                name=obj.get("name", "Object"),
                extras={"shape": shape, "note": obj.get("note", "")},
            )
        )

    cast = world.get("characters", [])
    total = max(len(cast), 1)
    for index, character in enumerate(cast):
        angle = index / total * math.tau - math.pi / 2
        radius = 4.1 if len(cast) > 4 else 3.3
        x, z = math.cos(angle) * radius, math.sin(angle) * radius
        color = character.get("color", "#ff8a3d")
        parts = [
            glb.node(mesh=mesh_for("cylinder", color), translation=[0, 0.95, 0], scale=[0.52, 1.15, 0.52], name="Body"),
            glb.node(mesh=mesh_for("sphere", "#dedee6"), translation=[0, 1.66, 0], scale=[0.46, 0.46, 0.46], name="Head"),
            glb.node(mesh=mesh_for("torus", color), translation=[0, 0.02, 0], scale=[0.8, 0.8, 0.8], name="Mark"),
        ]
        nodes.append(
            glb.node(
                children=parts,
                translation=[round(x, 3), 0, round(z, 3)],
                name=character.get("name", "Cast"),
                extras={"age": character.get("age"), "role": character.get("role", "")},
            )
        )

    floor_mesh = glb.mesh(*_plane(18.0), glb.material("#0b0b0f", rough=0.85))
    nodes.append(glb.node(mesh=floor_mesh, translation=[0, -0.01, 0], name="Ground"))
    camera_node = glb.camera()
    nodes.append(camera_node)

    glb.doc["nodes"].append(
        {
            "name": world.get("title", "World"),
            "children": nodes,
            "extras": {
                "lane": world.get("lane", "sfw"),
                "logline": world.get("logline", ""),
                "castAges": [c.get("age") for c in cast],
                "agent": "studio-node",
            },
        }
    )
    glb.doc["scenes"][0]["nodes"] = [len(glb.doc["nodes"]) - 1]
    return glb.save(out_path)


# ---------------------------------------------------------------------------
# Avatar blockout (glTF 2.0, Y-up, named humanoid parts).
# ---------------------------------------------------------------------------


def avatar_glb(spec, out_path):
    body = spec.get("bodyColor", "#ff5470")
    accent = spec.get("accentColor", "#ffe3a3")
    glb = GLB(generator="Her-Me's Studio Node — avatar")

    def part(shape, color, translation, scale, name):
        positions, normals, indices = GEOMETRY[shape]()
        mesh = glb.mesh(positions, normals, indices, glb.material(color, rough=0.5, metal=0.2))
        return glb.node(mesh=mesh, translation=translation, scale=scale, name=name)

    hips = glb.node(children=[
        part("cylinder", body, [0, 0.92, 0], [0.62, 0.42, 0.42], "Hips"),
        part("cylinder", body, [0, 1.18, 0], [0.55, 0.5, 0.36], "Spine"),
        part("cylinder", body, [0, 1.45, 0], [0.62, 0.44, 0.38], "Chest"),
        part("cylinder", accent, [0, 1.74, 0], [0.18, 0.2, 0.18], "Neck"),
        part("sphere", body, [0, 1.94, 0], [0.42, 0.5, 0.44], "Head"),
        part("box", accent, [-0.02, 1.94, 0.2], [0.34, 0.16, 0.1], "Face"),
        part("cylinder", body, [-0.34, 1.4, 0], [0.17, 0.86, 0.17], "LeftArm"),
        part("cylinder", body, [0.34, 1.4, 0], [0.17, 0.86, 0.17], "RightArm"),
        part("cylinder", body, [-0.17, 0.46, 0], [0.21, 0.92, 0.21], "LeftLeg"),
        part("cylinder", body, [0.17, 0.46, 0], [0.21, 0.92, 0.21], "RightLeg"),
        part("torus", accent, [0, 0.02, 0], [0.9, 0.9, 0.9], "Base"),
    ], name="AvatarRoot", extras={"name": spec.get("name", "Avatar"), "kind": "blockout"})
    glb.doc["nodes"][hips]["extras"]["note"] = (
        "Blockout only: no skin weights and no VRM humanoid mapping. "
        "Rig it, then export VRM from Blender with the VRM addon."
    )
    glb.doc["scenes"][0]["nodes"] = [hips]
    return glb.save(out_path)


# ---------------------------------------------------------------------------
# Local capability detection
# ---------------------------------------------------------------------------


def run(cmd, timeout=8):
    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        return result.returncode, result.stdout.strip(), result.stderr.strip()
    except Exception as error:  # noqa: BLE001 - report any probe failure as text
        return -1, "", str(error)


def blender_info():
    if not BLENDER:
        return {"found": False, "path": "", "version": ""}
    code, out, err = run([BLENDER, "--version"], timeout=12)
    version = (out or err).splitlines()[0] if (out or err) else ""
    return {"found": code == 0, "path": BLENDER, "version": version}


def ffmpeg_info():
    path = shutil.which("ffmpeg") or ""
    return {"found": bool(path), "path": path}


def ollama_info():
    try:
        with urllib.request.urlopen(OLLAMA + "/api/tags", timeout=2) as response:
            data = json.load(response)
        models = [m.get("name") for m in data.get("models", []) if m.get("name")]
        return {"reachable": True, "url": OLLAMA, "models": models[:40]}
    except Exception:  # noqa: BLE001 - a missing daemon is a normal state
        return {"reachable": False, "url": OLLAMA, "models": []}


def gpu_info():
    code, out, _ = run(
        ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader"], timeout=4
    )
    if code != 0 or not out:
        return []
    return [line.strip() for line in out.splitlines() if line.strip()]


# ---------------------------------------------------------------------------
# Motion subprocess
# ---------------------------------------------------------------------------


MOTION_LOCK = threading.Lock()
MOTION_ERRORS = {
    "missing_checkpoints": "Motion checkpoints are not installed on this node.",
    "missing_runtime": "The local DANCE runtime is not installed on this node.",
    "cuda_unavailable": "CUDA was requested but is not available on this node.",
    "decode_failed": "The MP4 could not be decoded locally.",
    "incomplete_decode": "Motion decoded-frame accounting failed; no output was released.",
    "incomplete_chunks": "Motion output did not account for every decoded frame.",
    "invalid_features": "Motion preprocessing frame accounting or finite-value validation failed.",
    "non_finite": "Motion prediction arrays must contain only finite values.",
    "invalid_bvh": "The motion BVH is empty or has incomplete frames.",
    "invalid_mesh_glb": "The Bear mesh GLB must be a valid animated mesh.",
    "invalid_skeleton_glb": "The Bear skeleton GLB must be valid and animated.",
}


class MotionJobError(RuntimeError):
    def __init__(self, message, result=None):
        super().__init__(message)
        self.result = result


def _motion_python():
    configured = os.environ.get("MOCAP_PYTHON", "").strip()
    if configured:
        return configured
    environment = REPO_ROOT / ".tmp" / "mocap-spike" / "venv"
    candidate = environment / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    return str(candidate)


def execute_motion_conversion(
    input_path, output_dir, chunk_frames, device, dino_batch_size, progress_callback=None
):
    """Run DANCE out of process; discard all runtime output except safe protocol lines."""
    python = _motion_python()
    if not Path(python).is_file():
        raise MotionJobError("The local motion Python environment is not installed on this node.")
    environment = os.environ.copy()
    environment.update({
        "MOCAP_DINO_BATCH_SIZE": "1",
        "HF_HUB_OFFLINE": "1",
        "TRANSFORMERS_OFFLINE": "1",
        "HF_DATASETS_OFFLINE": "1",
        "HF_HUB_DISABLE_TELEMETRY": "1",
        "TRANSFORMERS_NO_ADVISORY_WARNINGS": "1",
        "PYTHONUNBUFFERED": "1",
    })
    command = [
        python,
        str(ROOT / "mocap.py"),
        "--input",
        str(input_path),
        "--output",
        str(output_dir),
        "--chunk-frames",
        str(chunk_frames),
        "--device",
        device,
        "--dino-batch-size",
        str(dino_batch_size),
    ]
    process = None
    protocol = None
    try:
        process = subprocess.Popen(
            command,
            cwd=str(REPO_ROOT),
            env=environment,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )
        for line in process.stdout:
            if line.startswith("MOCAP_PROGRESS ") and progress_callback:
                try:
                    progress_callback(max(0, min(99, int(line.split()[1]))))
                except (ValueError, IndexError):
                    pass
            elif line.startswith("MOCAP_RESULT "):
                try:
                    protocol = json.loads(line[len("MOCAP_RESULT ") :])
                except json.JSONDecodeError:
                    protocol = None
        code = process.wait()
    except Exception:
        if process is not None and process.poll() is None:
            process.terminate()
            process.wait()
        raise MotionJobError("Motion conversion failed; partial outputs remain pending.") from None
    result = protocol.get("result") if isinstance(protocol, dict) else None
    if code != 0 or not isinstance(protocol, dict) or not protocol.get("ok"):
        error_code = str(protocol.get("error", {}).get("code", "")) if isinstance(protocol, dict) else ""
        message = MOTION_ERRORS.get(error_code, "Motion conversion failed; partial outputs remain pending.")
        raise MotionJobError(message, result)
    if not isinstance(result, dict):
        raise MotionJobError("Motion conversion returned no valid result.")
    return result


# ---------------------------------------------------------------------------
# Jobs
# ---------------------------------------------------------------------------


class JobRunner:
    def __init__(self):
        self.jobs = {}
        self.queue = queue.Queue()
        self.lock = threading.Lock()
        threading.Thread(target=self._worker, daemon=True).start()

    def submit(self, kind, world, options):
        job_id = "job-%d-%d" % (int(time.time() * 1000) % 100000000, len(self.jobs) + 1)
        job = {
            "id": job_id,
            "kind": kind,
            "status": "queued",
            "progress": 0,
            "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "startedAt": None,
            "finishedAt": None,
            "error": None,
            "logs": [],
            "artifacts": [],
            "options": {
                k: v for k, v in (options or {}).items()
                if k in ("frames", "size", "mode", "chunkFrames", "device")
            },
            "lane": normalize_lane(world.get("lane") if isinstance(world, dict) else None),
        }
        if kind == "motion_glb":
            job["motion"] = {
                "decodedFrames": 0,
                "processedFrames": 0,
                "chunkFrames": 128,
                "dinoBatchSize": 1,
                "chunks": 0,
                "rig": "Bear",
                "stitched": False,
            }
        with self.lock:
            self.jobs[job_id] = job
        self.queue.put((job_id, world or {}, options or {}))
        return job

    def get(self, job_id, lane=None):
        job = self.jobs.get(job_id)
        if job is not None and lane is not None and job.get("lane", "sfw") != normalize_lane(lane):
            return None
        return job

    def recent(self, limit=30, lane=None):
        items = [job for job in self.jobs.values() if lane is None or job.get("lane", "sfw") == normalize_lane(lane)]
        items = sorted(items, key=lambda j: j["createdAt"], reverse=True)
        return items[:limit]

    def _update(self, job, **fields):
        with self.lock:
            job.update(fields)

    def _log(self, job, message):
        with self.lock:
            job["logs"].append(message)
            job["logs"] = job["logs"][-80:]

    def mark_released(self, names):
        selected = set(names)
        with self.lock:
            for job in self.jobs.values():
                for artifact in job.get("artifacts", []):
                    if artifact.get("name") in selected:
                        artifact["pending"] = False

    def _worker(self):
        while True:
            job_id, world, options = self.queue.get()
            job = self.jobs[job_id]
            self._update(job, status="running", startedAt=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
            self._log(job, "started %s" % job["kind"])
            try:
                self._run(job, world, options)
                self._update(
                    job,
                    status="done",
                    progress=100,
                    finishedAt=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                )
                self._log(job, "done")
            except Exception as error:  # noqa: BLE001 - job errors go to the UI
                self._update(
                    job,
                    status="failed",
                    error=str(error),
                    finishedAt=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                )
                self._log(job, "failed: %s" % error)
                if os.environ.get("STUDIO_DEBUG"):
                    traceback.print_exc()

    def _artifact(self, job, path, kind, extra=None):
        size = os.path.getsize(path)
        name = os.path.basename(path)
        entry = {
            "name": name,
            "kind": kind,
            "bytes": size,
            "url": "/files/%s" % name,
            "sha256": hashlib.sha256(Path(path).read_bytes()).hexdigest()[:16],
        }
        if extra:
            entry.update(extra)
        _remember_lane(ARTIFACTS, name, job.get("lane"))
        with self.lock:
            job["artifacts"].append(entry)
        return entry

    def _store_motion_outputs(self, job, output_dir, result):
        if result is None:
            try:
                result = json.loads((output_dir / "motion-manifest.json").read_text(encoding="utf-8"))
            except (OSError, ValueError, TypeError):
                return
        if not isinstance(result, dict):
            return
        artifacts = []
        for output in result.get("outputs", []):
            if not isinstance(output, dict):
                continue
            name = output.get("name")
            if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9._-]+", name):
                raise RuntimeError("Motion returned an invalid artifact name.")
            source = output_dir / name
            if not source.is_file():
                raise RuntimeError("Motion output storage is incomplete.")
            artifacts.append({
                "name": name,
                "bytes": source.read_bytes(),
                "kind": output.get("kind", "file"),
                "mime": output.get("mime", "application/octet-stream"),
            })
        manifest_path = output_dir / "motion-manifest.json"
        if manifest_path.is_file():
            artifacts.append({
                "name": "motion-manifest.json",
                "bytes": manifest_path.read_bytes(),
                "kind": "motion_manifest",
                "mime": "application/json",
            })
        if not artifacts:
            return
        PENDING.mkdir(parents=True, exist_ok=True)
        for output in converter.finalize_output_names(artifacts, job["id"]):
            target = PENDING / output["name"]
            with target.open("xb") as handle:
                handle.write(output["bytes"])
            _remember_lane(PENDING, output["name"], job.get("lane"))
            entry = {
                "name": output["name"],
                "kind": output.get("kind", "file"),
                "mime": output.get("mime", "application/octet-stream"),
                "bytes": len(output["bytes"]),
                "url": "/files/%s" % output["name"],
                "pending": True,
                "sha256": hashlib.sha256(output["bytes"]).hexdigest(),
            }
            with self.lock:
                job["artifacts"].append(entry)

    def _validate_motion_result(self, job, result):
        if not isinstance(result, dict):
            raise RuntimeError("Motion conversion returned no valid result.")
        decoded = result.get("decoded_frames")
        processed = result.get("processed_frames")
        chunks = result.get("chunks")
        if (
            not isinstance(decoded, int)
            or decoded <= 0
            or processed != decoded
            or result.get("chunk_frames") != 128
            or result.get("dino_batch_size") != 1
            or result.get("rig") != "Bear"
            or result.get("stitched") is not False
            or not isinstance(chunks, list)
            or len(chunks) != (decoded + 127) // 128
            or sum(chunk.get("frames", 0) for chunk in chunks if isinstance(chunk, dict)) != decoded
        ):
            raise RuntimeError("Motion output did not account for every decoded frame.")
        required = ("pose.npy", "rotation.npy", "motion.bvh", "mesh.glb", "skeleton.glb")
        expected_start = 0
        for index, chunk in enumerate(chunks):
            names = chunk.get("outputs", []) if isinstance(chunk, dict) else []
            if (
                not isinstance(chunk, dict)
                or chunk.get("index") != index
                or chunk.get("start") != expected_start
                or chunk.get("valid") is not True
                or chunk.get("rig") != "Bear"
                or chunk.get("frames") != min(128, decoded - expected_start)
                or any(not any(name.endswith(suffix) for name in names) for suffix in required)
            ):
                raise RuntimeError("Motion chunk validation failed; partial outputs remain pending.")
            expected_start += chunk["frames"]
        self._update(job, motion={
            "decodedFrames": decoded,
            "processedFrames": processed,
            "chunkFrames": 128,
            "dinoBatchSize": 1,
            "chunks": len(chunks),
            "rig": "Bear",
            "stitched": False,
        }, progress=99)

    def _run_motion(self, job, world, options):
        with MOTION_LOCK:
            workspace = Path(world["workspace"])
            output_dir = workspace / "outputs"
            input_path = workspace / "input.mp4"
            result = None
            failure = None
            try:
                def report(value):
                    self._update(job, progress=max(int(job.get("progress", 0)), int(value)))

                result = execute_motion_conversion(
                    input_path,
                    output_dir,
                    128,
                    options.get("device", "cuda"),
                    1,
                    report,
                )
            except MotionJobError as error:
                result = error.result
                failure = str(error)
            except Exception:
                failure = "Motion conversion failed; partial outputs remain pending."
            try:
                self._store_motion_outputs(job, output_dir, result)
            except Exception:
                raise RuntimeError("Motion outputs could not be stored; no artifacts were released.") from None
            if failure:
                raise RuntimeError(failure)
            self._validate_motion_result(job, result)

    def _run(self, job, world, options):
        stamp = time.strftime("%Y%m%d-%H%M%S")
        title = world.get("title", "world") if isinstance(world, dict) else "world"
        kind = job["kind"]
        self._update(job, progress=15)

        if kind == "motion_glb":
            try:
                self._run_motion(job, world, options)
            finally:
                shutil.rmtree(world["workspace"], ignore_errors=True)
            return

        if kind == "scene_glb":
            out = ARTIFACTS / ("%s-scene-%s.glb" % (slug(title), stamp))
            scene_glb(world, out, options)
            self._update(job, progress=90)
            self._artifact(job, out, "model", {"format": "glb"})
            return

        if kind == "avatar_glb":
            spec = options.get("avatar") or {}
            if spec.get("preset") == "mannequin":
                lod = int(spec.get("lod") or 0)
                data = mannequin_pipeline.read(lod)
                out = ARTIFACTS / ("%s-mannequin-lod%d-%s.glb" % (slug(title), lod, stamp))
                out.write_bytes(data)
                self._log(job, "ANTIGRAVITY mannequin LOD%d, %d bytes" % (lod, len(data)))
                self._update(job, progress=90)
                self._artifact(job, out, "model", {"format": "glb", "pipeline": "antigravity", "lod": lod})
                return
            out = ARTIFACTS / ("%s-avatar-%s.glb" % (slug(spec.get("name") or title), stamp))
            avatar_glb(spec, out)
            self._update(job, progress=90)
            self._artifact(job, out, "model", {"format": "glb"})
            return

        if kind in ("render_still", "turntable", "vrm"):
            if not blender_info()["found"]:
                raise RuntimeError(
                    "Blender was not found on this machine. Set BLENDER_PATH to blender.exe, "
                    "then run this job again."
                )
            if kind == "render_still" and options.get("preset") == "mannequin":
                folder = ARTIFACTS / ("mannequin-%s" % job["id"])
                folder.mkdir(parents=True, exist_ok=True)
                script = ROOT / "vendor" / "antigravity" / "blender" / "render_mannequin.py"
                glb_dir = ROOT / "vendor" / "antigravity" / "mannequin"
                code, out, err = run(
                    [
                        BLENDER,
                        "--background",
                        "--python",
                        str(script),
                        "--",
                        "--glb",
                        str(glb_dir),
                        "--out",
                        str(folder),
                        "--only",
                        "turntable",
                    ],
                    timeout=900,
                )
                self._log(job, (out or "")[-2000:])
                if code != 0:
                    raise RuntimeError((err or out or "Blender failed").strip()[-600:])
                files = sorted(folder.glob("*.png"))
                if not files:
                    raise RuntimeError("Blender produced no mannequin render. Check the Blender log.")
                for file in files:
                    target = ARTIFACTS / ("mannequin-%s-%s-%s" % (slug(title), stamp, file.name))
                    shutil.move(str(file), str(target))
                    self._artifact(job, target, "render", {"pipeline": "antigravity"})
                shutil.rmtree(folder, ignore_errors=True)
                self._update(job, progress=95)
                return

            spec_path = ARTIFACTS / ("%s-job-%s.json" % (slug(title), job["id"]))
            spec = {"kind": kind, "world": world, "options": options}
            spec_path.write_text(json.dumps(spec), encoding="utf-8")
            _remember_lane(ARTIFACTS, spec_path.name, job.get("lane"))
            self._log(job, "blender: %s" % BLENDER)
            self._update(job, progress=30)
            script = ROOT / "blender_ops.py"
            code, out, err = run([BLENDER, "--background", "--python-exit-code", "1", "--python", str(script), "--", str(spec_path), str(ARTIFACTS)], timeout=900)
            self._log(job, (out or "")[-2000:])
            if code != 0:
                raise RuntimeError((err or out or "Blender failed").strip()[-600:])
            result = {}
            for line in out.splitlines():
                if line.startswith("STUDIO_RESULT "):
                    result = json.loads(line[len("STUDIO_RESULT ") :])
            if not result.get("files"):
                raise RuntimeError("Blender produced no file. Check the Blender log.")
            for file in result["files"]:
                self._artifact(job, file, "render" if file.endswith((".png", ".mp4", ".webm")) else "model")
            self._update(job, progress=95)
            return

        raise RuntimeError("Unknown job kind: %s" % kind)


JOBS = JobRunner()
TTS = narration.Narrator()


# ---------------------------------------------------------------------------
# HTTP
# ---------------------------------------------------------------------------


class Handler(BaseHTTPRequestHandler):
    server_version = "HerMesStudioNode/" + VERSION
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        message = fmt % args
        if self.path.startswith(("/files/", "/pending/")):
            message = "%s [artifact] %s" % (self.command, self.path.split("?", 1)[0].split("/", 2)[1])
        sys.stderr.write("studio-node %s\n" % message)

    def handle_one_request(self):
        try:
            super().handle_one_request()
        except ConnectionError:
            self.close_connection = True

    def _send(self, code, payload, content_type="application/json"):
        body = payload if isinstance(payload, bytes) else json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(body)
        except BrokenPipeError:
            pass

    def _error(self, code, message):
        self._send(code, {"error": message})

    def _authorised(self):
        return self.headers.get("x-studio-token", "") == TOKEN

    def _body(self, limit=8 * 1024 * 1024):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > limit:
            return {}
        try:
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except json.JSONDecodeError:
            return {}

    def _convert(self):
        body = self._body(limit=48 * 1024 * 1024)
        name = str(body.get("name") or "file")[:200]
        mime = str(body.get("mime") or "")[:120]
        raw = body.get("dataBase64") or ""
        if not body:
            return self._error(413, "That request is too large. The studio node accepts up to 48 MiB.")
        if not isinstance(raw, str) or not raw:
            return self._error(400, "Send dataBase64 with the file.")
        try:
            data = base64.b64decode(raw, validate=False)
        except (ValueError, TypeError):
            return self._error(400, "The file is not valid base64.")
        if not data:
            return self._error(400, "The file is empty.")
        options = body.get("options") if isinstance(body.get("options"), dict) else {}
        if options.get("mode") == "motion":
            if Path(name).suffix.lower() != ".mp4" or mime not in ("video/mp4", "application/octet-stream"):
                return self._error(415, "Motion conversion requires an MP4 upload.")
            if options.get("chunkFrames") != 128 or type(options.get("chunkFrames")) is not int:
                return self._error(400, "Motion conversion requires 128-frame chunks.")
            if options.get("device", "cuda") not in {"cuda", "cpu"}:
                return self._error(400, "Motion conversion requires a CUDA or CPU device.")
            if options.get("dinoBatchSize", 1) != 1:
                return self._error(400, "Production motion conversion requires dino_batch_size=1.")
            job_id = uuid.uuid4().hex[:12]
            workspace = MOTION_WORK / job_id
            try:
                workspace.mkdir(parents=True, exist_ok=False)
                (workspace / "input.mp4").write_bytes(data)
            except Exception:
                shutil.rmtree(workspace, ignore_errors=True)
                return self._error(400, "Could not create the local motion workspace.")
            job = JOBS.submit(
                "motion_glb",
                {"workspace": str(workspace), "lane": body.get("lane")},
                {"mode": "motion", "chunkFrames": 128, "device": options.get("device", "cuda")},
            )
            return self._send(202, job)

        convert_options = {"title": options.get("title"), "stamp": time.strftime("%Y%m%d-%H%M%S")}
        for key in ("provenance", "license", "tags"):
            if key in options:
                convert_options[key] = options[key]
        try:
            outputs, notes, world = converter.convert(name, mime, data, convert_options)
        except converter.ConvertError as error:
            return self._error(error.status, str(error))
        except Exception as error:  # noqa: BLE001 - converter failures go to the UI
            if os.environ.get("STUDIO_DEBUG"):
                traceback.print_exc()
            return self._error(500, "Converter failed: %s" % error)

        saved = []
        lane = normalize_lane(body.get("lane"))
        conversion_id = uuid.uuid4().hex
        PENDING.mkdir(parents=True, exist_ok=True)
        try:
            outputs = converter.finalize_output_names(outputs, conversion_id)
            for output in outputs:
                filename = output["name"]
                target = PENDING / filename
                with target.open("xb") as handle:
                    handle.write(output["bytes"])
                _remember_lane(PENDING, filename, lane)
                saved.append(
                    {
                        "name": filename,
                        "kind": output.get("kind", "file"),
                        "mime": output.get("mime", "application/octet-stream"),
                        "bytes": len(output["bytes"]),
                        "url": "/files/%s" % filename,
                        "pending": True,
                        "sha256": hashlib.sha256(output["bytes"]).hexdigest(),
                    }
                )
        except Exception:
            if os.environ.get("STUDIO_DEBUG"):
                traceback.print_exc()
            return self._error(500, "Could not store conversion outputs.")
        return self._send(
            201,
            {
                "conversionId": conversion_id,
                "input": {"name": name, "kind": converter.detect(name, mime), "bytes": len(data)},
                "outputs": saved,
                "notes": notes,
                "world": world,
            },
        )

    def _artifact_path(self, root, name):
        if name == LANE_MANIFEST or (isinstance(name, str) and name.startswith(LANE_MANIFEST + ".")):
            return None
        if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9._-]+", name):
            return None
        target = (root / name).resolve()
        if target.parent != root.resolve() or not target.is_file():
            return None
        return target

    def _release(self):
        body = self._body()
        names = body.get("names")
        lane = normalize_lane(body.get("lane"))
        if not isinstance(names, list) or not names or len(names) > 100 or any(not isinstance(name, str) for name in names):
            return self._error(400, "Send the pending artifact names to release.")
        if len(set(names)) != len(names):
            return self._error(400, "Duplicate artifact names are not allowed.")
        selected = set(names)
        with JOBS.lock:
            incomplete_motion = any(
                job.get("kind") == "motion_glb"
                and job.get("status") != "done"
                and any(artifact.get("name") in selected for artifact in job.get("artifacts", []))
                for job in JOBS.jobs.values()
            )
        if incomplete_motion:
            return self._error(409, "Motion artifacts cannot be released until the job has successfully completed.")
        with LANE_LOCK:
            pending_lanes = _read_lanes(PENDING)
            released_lanes = _read_lanes(ARTIFACTS)
            if pending_lanes is None or released_lanes is None:
                return self._error(409, "Artifact lane metadata is unavailable.")
            sources = []
            for name in names:
                source = self._artifact_path(PENDING, name)
                target = ARTIFACTS / name if re.fullmatch(r"[A-Za-z0-9._-]+", name) else None
                if source is None or target is None or pending_lanes.get(name) != lane:
                    return self._error(404, "Pending artifact not found.")
                if target.exists():
                    return self._error(409, "An artifact with that name already exists.")
                sources.append((source, target))

            next_released = dict(released_lanes)
            next_released.update({name: lane for name in names})
            next_pending = dict(pending_lanes)
            for name in names:
                next_pending.pop(name, None)
            attempted = []
            try:
                _write_lanes(ARTIFACTS, next_released)
                for source, target in sources:
                    attempted.append((source, target))
                    shutil.move(str(source), str(target))
                _write_lanes(PENDING, next_pending)
            except Exception:
                for source, target in reversed(attempted):
                    try:
                        if target.exists():
                            if source.exists():
                                target.unlink()
                            else:
                                shutil.move(str(target), str(source))
                    except OSError:
                        try:
                            target.unlink(missing_ok=True)
                        except OSError:
                            pass
                try:
                    _write_lanes(ARTIFACTS, released_lanes)
                except OSError:
                    pass
                try:
                    _write_lanes(PENDING, pending_lanes)
                except OSError:
                    pass
                return self._error(500, "Release failed; no artifacts were published.")
            JOBS.mark_released(names)
            return self._send(200, {"released": names})

    def _tts(self):
        body = self._body(limit=256 * 1024)
        try:
            audio = TTS.synthesize(body.get("text"), body.get("voiceId"))
        except narration.TTSError as error:
            return self._error(error.status, str(error))
        except Exception:
            if os.environ.get("STUDIO_DEBUG"):
                traceback.print_exc()
            return self._error(500, "Local narration failed.")
        return self._send(200, audio, "audio/wav")

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/health":
            return self._send(
                200,
                {
                    "ok": True,
                    "service": "hermes-studio-node",
                    "version": VERSION,
                    "python": sys.version.split()[0],
                    "blender": blender_info(),
                    "ffmpeg": ffmpeg_info(),
                    "ollama": ollama_info(),
                    "gpu": gpu_info(),
                    "jobs": len(JOBS.jobs),
                    "artifacts": len([item for item in ARTIFACTS.glob("*") if item.name != LANE_MANIFEST]),
                    "generator": "in-house GLB writer",
                    "vrm": "requires Blender + VRM addon + a rigged avatar",
                    "mannequin": mannequin_pipeline.brief(),
                    "converter": {
                        "version": converter.VERSION,
                        "input": ["text", "markdown", "json", "png", "jpeg", "webp", "gif", "mp4", "webm", "mov", "mkv", "glb"],
                        "output": ["world-json", "lore-card-svg", "card-glb", "book-glb", "brief-md"],
                    },
                },
            )
        if path == "/tts/voices":
            if not self._authorised():
                return self._error(401, "Bad studio token.")
            return self._send(200, {"voices": narration.list_voices()})
        if path == "/jobs":
            return self._send(200, {"jobs": JOBS.recent(lane=normalize_lane(self.headers.get("x-studio-lane")))})
        if path == "/mannequin":
            return self._send(200, {"mannequin": mannequin_pipeline.report()})
        if path.startswith("/jobs/"):
            job = JOBS.get(path.split("/")[-1], lane=normalize_lane(self.headers.get("x-studio-lane")))
            if not job:
                return self._error(404, "Job not found.")
            return self._send(200, {"job": job})
        if path.startswith("/files/") or path.startswith("/pending/"):
            if not self._authorised():
                return self._error(401, "Bad studio token.")
            pending = path.startswith("/pending/")
            name = path.split("/")[-1]
            if not re.match(r"^[A-Za-z0-9._-]+$", name):
                return self._error(400, "Bad file name.")
            root = PENDING if pending else ARTIFACTS
            target = self._artifact_path(root, name)
            lane = normalize_lane(self.headers.get("x-studio-lane"))
            if target is None or _artifact_lane(root, name) != lane:
                return self._error(404, "File not found.")
            self._send(200, target.read_bytes(), "application/octet-stream")
            return
        return self._error(404, "Not found.")

    def do_POST(self):
        if not self._authorised():
            return self._error(401, "Bad studio token.")
        path = self.path.split("?")[0]
        if path == "/tts":
            return self._tts()
        if path == "/convert":
            return self._convert()
        if path == "/release":
            return self._release()
        if path != "/jobs":
            return self._error(404, "Not found.")
        body = self._body()
        kind = body.get("kind")
        if kind not in ("scene_glb", "avatar_glb", "render_still", "turntable", "vrm"):
            return self._error(400, "Unknown job kind.")
        world = body.get("world") or {}
        if isinstance(world, dict) and world.get("lane") == "nsfw" and not body.get("ageVerified"):
            return self._error(403, "Adult-lane jobs need ageVerified: true.")
        job = JOBS.submit(kind, world, body.get("options") or {})
        return self._send(201, {"job": job})


def main():
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print("Her-Me's Studio Node %s on http://%s:%d" % (VERSION, HOST, PORT))
    print("blender: %s" % (BLENDER or "not found"))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("stopping")


if __name__ == "__main__":
    main()
