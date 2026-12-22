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


def _recovered_timestamp(value, *, optional=False):
    if optional and value is None:
        return None
    if isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z", value):
        return value
    return None if optional else time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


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
MOTION_STATE = ".motion-jobs.json"
MOTION_EXECUTION_TIMEOUT = 6 * 60 * 60
MOTION_SHUTDOWN_TIMEOUT = 10
MOTION_PROTOCOL_LINE_BYTES = 1024 * 1024
MOTION_MANIFEST_BYTES = 8 * 1024 * 1024
MOTION_OUTPUT_SUFFIXES = ("pose.npy", "rotation.npy", "motion.bvh", "mesh.glb", "skeleton.glb")
MOTION_OUTPUT_KINDS = {
    "pose.npy": ("motion_pose", "application/octet-stream"),
    "rotation.npy": ("motion_rotation", "application/octet-stream"),
    "motion.bvh": ("motion_bvh", "text/plain"),
    "mesh.glb": ("motion_glb", "model/gltf-binary"),
    "skeleton.glb": ("motion_skeleton_glb", "model/gltf-binary"),
}
MAX_MOTION_OUTPUT_BYTES = 4 * 1024 * 1024 * 1024
MAX_MOTION_JOB_BYTES = 8 * 1024 * 1024 * 1024
MAX_MOTION_CHUNKS = 32


def _remove_owned_motion_workspace(job_id):
    """Remove only a real directory whose name and parent match a recovered job."""
    if not isinstance(job_id, str) or not re.fullmatch(r"[0-9a-f]{32}", job_id):
        return False
    root = MOTION_WORK.resolve()
    candidate = root / job_id
    try:
        if candidate.is_symlink() or not candidate.exists():
            return False
        resolved = candidate.resolve()
        if resolved.parent != root or resolved.name != job_id or not resolved.is_dir():
            return False
        shutil.rmtree(resolved)
        return True
    except OSError:
        return False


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


def _stream_sha256(path):
    digest = hashlib.sha256()
    size = 0
    with Path(path).open("rb") as stream:
        while True:
            chunk = stream.read(1024 * 1024)
            if not chunk:
                break
            size += len(chunk)
            digest.update(chunk)
    return size, digest.hexdigest()


def _bounded_bytes(path, limit):
    path = Path(path)
    if not path.is_file() or path.stat().st_size > limit:
        raise ValueError("JSON metadata is missing or too large")
    with path.open("rb") as stream:
        raw = stream.read(limit + 1)
    if len(raw) > limit:
        raise ValueError("JSON metadata is too large")
    return raw


def _bounded_json(path, limit=MOTION_MANIFEST_BYTES):
    raw = _bounded_bytes(path, limit)
    try:
        value = json.loads(raw.decode("utf-8"))
    except RecursionError as error:
        raise ValueError("JSON metadata nesting is too deep") from error
    if not isinstance(value, dict):
        raise ValueError("JSON metadata must be an object")
    return value


def _json_space(text, index):
    while index < len(text) and text[index] in " \t\r\n":
        index += 1
    return index


def _json_string_end(text, index):
    if index >= len(text) or text[index] != '"':
        raise ValueError("JSON string expected")
    index += 1
    while index < len(text):
        character = text[index]
        if character == '"':
            return index + 1
        if character == "\\":
            index += 2
            continue
        if ord(character) < 0x20:
            raise ValueError("invalid JSON string")
        index += 1
    raise ValueError("unterminated JSON string")


def _json_value_end(text, index):
    """Find one JSON value without recursively decoding nested records."""
    if index >= len(text):
        raise ValueError("JSON value expected")
    if text[index] == '"':
        return _json_string_end(text, index)
    if text[index] not in "[{":
        end = index
        while end < len(text) and text[end] not in ",]} \t\r\n":
            end += 1
        if end == index:
            raise ValueError("JSON value expected")
        return end
    stack = []
    index += 1
    stack.append(text[index - 1])
    while index < len(text):
        character = text[index]
        if character == '"':
            index = _json_string_end(text, index)
            continue
        if character in "[{":
            stack.append(character)
        elif character in "]}":
            if not stack or (character == "]" and stack[-1] != "[") or (character == "}" and stack[-1] != "{"):
                raise ValueError("unbalanced JSON value")
            stack.pop()
            if not stack:
                return index + 1
        index += 1
    raise ValueError("unterminated JSON value")


def _json_object_members(text):
    index = _json_space(text, 0)
    if index >= len(text) or text[index] != "{":
        raise ValueError("JSON object expected")
    index = _json_space(text, index + 1)
    members = {}
    if index < len(text) and text[index] == "}":
        return members, index + 1
    while index < len(text):
        key_end = _json_string_end(text, index)
        key = json.loads(text[index:key_end])
        index = _json_space(text, key_end)
        if index >= len(text) or text[index] != ":":
            raise ValueError("JSON object colon expected")
        value_start = _json_space(text, index + 1)
        value_end = _json_value_end(text, value_start)
        if key in members:
            raise ValueError("duplicate JSON object key")
        members[key] = text[value_start:value_end]
        index = _json_space(text, value_end)
        if index < len(text) and text[index] == ",":
            index = _json_space(text, index + 1)
            continue
        if index < len(text) and text[index] == "}":
            return members, index + 1
        raise ValueError("JSON object separator expected")
    raise ValueError("unterminated JSON object")


def _json_array_elements(text):
    index = _json_space(text, 0)
    if index >= len(text) or text[index] != "[":
        raise ValueError("JSON array expected")
    index = _json_space(text, index + 1)
    elements = []
    if index < len(text) and text[index] == "]":
        return elements, index + 1
    while index < len(text):
        value_end = _json_value_end(text, index)
        elements.append(text[index:value_end])
        if len(elements) > 10000:
            raise ValueError("too many recovery records")
        index = _json_space(text, value_end)
        if index < len(text) and text[index] == ",":
            index = _json_space(text, index + 1)
            continue
        if index < len(text) and text[index] == "]":
            return elements, index + 1
        raise ValueError("JSON array separator expected")
    raise ValueError("unterminated JSON array")


def _recovery_records(path, limit=32 * 1024 * 1024):
    try:
        text = _bounded_bytes(path, limit).decode("utf-8")
        members, end = _json_object_members(text)
        if _json_space(text, end) != len(text):
            raise ValueError("trailing recovery state")
        if json.loads(members.get("version", "null")) != 1:
            return None
        elements, end = _json_array_elements(members["jobs"])
        if _json_space(members["jobs"], end) != len(members["jobs"]):
            raise ValueError("trailing recovery jobs")
    except (OSError, ValueError, TypeError, UnicodeDecodeError, json.JSONDecodeError, KeyError, RecursionError):
        return None
    records = []
    for raw_record in elements:
        try:
            records.append(json.loads(raw_record))
        except (ValueError, TypeError, json.JSONDecodeError, RecursionError):
            continue
    return records


def _motion_python():
    configured = os.environ.get("MOCAP_PYTHON", "").strip()
    if configured:
        return configured
    environment = REPO_ROOT / ".tmp" / "mocap-spike" / "venv"
    candidate = environment / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    return str(candidate)


def _motion_environment():
    allowed = {
        "PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "COMSPEC", "TEMP", "TMP",
        "USERPROFILE", "LOCALAPPDATA", "APPDATA", "PROGRAMDATA", "PROGRAMFILES",
        "PROGRAMFILES(X86)", "PROGRAMW6432", "COMMONPROGRAMFILES", "COMMONPROGRAMFILES(X86)",
        "COMMONPROGRAMW6432", "PYTHONHOME", "PYTHONPATH", "PYTHONIOENCODING",
        "LD_LIBRARY_PATH", "LIBRARY_PATH", "CPATH", "CUDA_PATH", "CUDA_VISIBLE_DEVICES",
        "NVIDIA_VISIBLE_DEVICES", "HF_HOME", "TORCH_HOME", "TRANSFORMERS_CACHE",
        "XDG_CACHE_HOME", "HOME", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE",
        "PROCESSOR_IDENTIFIER", "PROCESSOR_LEVEL", "PROCESSOR_REVISION", "OS",
    }
    environment = {key: value for key, value in os.environ.items() if key.upper() in allowed}
    environment.update({
        "DANCE_ROOT": os.environ.get("DANCE_ROOT", str(REPO_ROOT / ".tmp" / "DANCE")),
        "MOCAP_DINO_BATCH_SIZE": "1",
        "HF_HUB_OFFLINE": "1",
        "TRANSFORMERS_OFFLINE": "1",
        "HF_DATASETS_OFFLINE": "1",
        "HF_HUB_DISABLE_TELEMETRY": "1",
        "TRANSFORMERS_NO_ADVISORY_WARNINGS": "1",
        "PYTHONUNBUFFERED": "1",
    })
    if os.environ.get("MOCAP_CHECKPOINT"):
        environment["MOCAP_CHECKPOINT"] = os.environ["MOCAP_CHECKPOINT"]
    return environment


def _windows_job_for(process):
    if os.name != "nt":
        return None
    import ctypes

    kernel = ctypes.windll.kernel32
    kernel.CreateJobObjectW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p]
    kernel.CreateJobObjectW.restype = ctypes.c_void_p
    kernel.SetInformationJobObject.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p, ctypes.c_uint32]
    kernel.AssignProcessToJobObject.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    kernel.CloseHandle.argtypes = [ctypes.c_void_p]

    class BasicLimit(ctypes.Structure):
        _fields_ = [
            ("perProcessTime", ctypes.c_longlong), ("perJobTime", ctypes.c_longlong),
            ("limitFlags", ctypes.c_uint32), ("minimumWorkingSet", ctypes.c_size_t),
            ("maximumWorkingSet", ctypes.c_size_t), ("activeProcessLimit", ctypes.c_uint32),
            ("affinity", ctypes.c_size_t), ("priorityClass", ctypes.c_uint32),
            ("schedulingClass", ctypes.c_uint32),
        ]

    class IoCounters(ctypes.Structure):
        _fields_ = [(name, ctypes.c_uint64) for name in (
            "readOperationCount", "writeOperationCount", "otherOperationCount",
            "readTransferCount", "writeTransferCount", "otherTransferCount",
        )]

    class ExtendedLimit(ctypes.Structure):
        _fields_ = [
            ("basic", BasicLimit), ("io", IoCounters),
            ("processMemoryLimit", ctypes.c_size_t), ("jobMemoryLimit", ctypes.c_size_t),
            ("peakProcessMemoryUsed", ctypes.c_size_t), ("peakJobMemoryUsed", ctypes.c_size_t),
        ]

    handle = kernel.CreateJobObjectW(None, None)
    if not handle:
        raise OSError("Could not create an owned motion job object")
    try:
        limits = ExtendedLimit()
        limits.basic.limitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if not kernel.SetInformationJobObject(handle, 9, ctypes.byref(limits), ctypes.sizeof(limits)):
            raise OSError("Could not configure the owned motion job object")
        if not kernel.AssignProcessToJobObject(handle, ctypes.c_void_p(process._handle)):
            raise OSError("Could not assign the motion process to its owned job object")
        return handle
    except Exception:
        kernel.CloseHandle(handle)
        raise


def _close_windows_job(handle):
    if handle is not None:
        import ctypes
        ctypes.windll.kernel32.CloseHandle(handle)


def _process_group_alive(pgid):
    """Probe only the owned process group; signal 0 never terminates a process."""
    try:
        os.killpg(pgid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False


def _stop_owned_process(process, job_handle):
    """Stop only the process group/job created for this conversion."""
    import signal

    if os.name == "nt":
        try:
            if job_handle is not None:
                import ctypes
                kernel = ctypes.windll.kernel32
                kernel.TerminateJobObject.argtypes = [ctypes.c_void_p, ctypes.c_uint]
                kernel.TerminateJobObject(job_handle, 1)
            elif process.poll() is None:
                process.terminate()
            process.wait(timeout=MOTION_SHUTDOWN_TIMEOUT)
        except Exception:
            try:
                if job_handle is not None:
                    import ctypes
                    ctypes.windll.kernel32.TerminateJobObject(job_handle, 1)
                elif process.poll() is None:
                    process.kill()
                process.wait(timeout=MOTION_SHUTDOWN_TIMEOUT)
            except Exception:
                pass
        return

    try:
        os.killpg(process.pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    deadline = time.monotonic() + MOTION_SHUTDOWN_TIMEOUT
    try:
        process.wait(timeout=MOTION_SHUTDOWN_TIMEOUT)
    except Exception:
        pass
    while _process_group_alive(process.pid):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            break
        time.sleep(min(0.05, remaining))
    try:
        process.wait(timeout=MOTION_SHUTDOWN_TIMEOUT)
    except Exception:
        pass


def execute_motion_conversion(
    input_path, output_dir, chunk_frames, device, dino_batch_size, progress_callback=None
):
    """Run one bounded, owned process tree and retain only safe protocol lines."""
    python = _motion_python()
    if not Path(python).is_file():
        raise MotionJobError("The local motion Python environment is not installed on this node.")
    command = [
        python, str(ROOT / "mocap.py"), "--input", str(input_path),
        "--output", str(output_dir), "--chunk-frames", str(chunk_frames),
        "--device", device, "--dino-batch-size", str(dino_batch_size),
    ]
    process = None
    job_handle = None
    reader = None
    protocol = []
    try:
        options = {}
        if os.name == "nt":
            options["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
        else:
            options["start_new_session"] = True
        process = subprocess.Popen(
            command,
            cwd=str(REPO_ROOT),
            env=_motion_environment(),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            bufsize=0,
            **options,
        )
        job_handle = _windows_job_for(process)

        def consume(line):
            if len(line) > MOTION_PROTOCOL_LINE_BYTES:
                return
            try:
                text = line.decode("utf-8", "strict").rstrip("\r\n")
            except UnicodeDecodeError:
                return
            if text.startswith("MOCAP_PROGRESS ") and progress_callback:
                try:
                    progress_callback(max(0, min(99, int(text.split()[1]))))
                except (ValueError, IndexError):
                    pass
            elif text.startswith("MOCAP_RESULT "):
                try:
                    value = json.loads(text[len("MOCAP_RESULT "):])
                    if isinstance(value, dict):
                        protocol[:] = [value]
                except json.JSONDecodeError:
                    pass

        def read_output():
            pending = bytearray()
            try:
                while True:
                    chunk = process.stdout.read(4096)
                    if not chunk:
                        break
                    pending.extend(chunk)
                    while b"\n" in pending:
                        line, _, remainder = pending.partition(b"\n")
                        pending = bytearray(remainder)
                        consume(bytes(line))
                    if len(pending) > MOTION_PROTOCOL_LINE_BYTES:
                        pending.clear()
                if pending:
                    consume(bytes(pending))
            except (OSError, ValueError):
                pass

        reader = threading.Thread(target=read_output, daemon=True)
        reader.start()
        try:
            code = process.wait(timeout=MOTION_EXECUTION_TIMEOUT)
        except Exception:
            raise MotionJobError("Motion conversion exceeded its execution time limit.") from None
    except MotionJobError:
        raise
    except Exception:
        raise MotionJobError("Motion conversion failed; partial outputs remain pending.") from None
    finally:
        if process is not None:
            _stop_owned_process(process, job_handle)
            if reader is not None:
                reader.join(timeout=MOTION_SHUTDOWN_TIMEOUT)
            if process.stdout is not None:
                process.stdout.close()
        _close_windows_job(job_handle)
    result = protocol[0].get("result") if protocol else None
    if code != 0 or not protocol or not protocol[0].get("ok"):
        error_code = str(protocol[0].get("error", {}).get("code", "")) if protocol else ""
        message = MOTION_ERRORS.get(error_code, "Motion conversion failed; partial outputs remain pending.")
        raise MotionJobError(message, result)
    if not isinstance(result, dict):
        raise MotionJobError("Motion conversion returned no valid result.")
    return result


# ---------------------------------------------------------------------------
# Jobs
# ---------------------------------------------------------------------------


class JobRunner:
    JOB_FIELDS = (
        "id", "kind", "status", "progress", "createdAt", "startedAt", "finishedAt",
        "error", "logs", "artifacts", "options", "lane", "motion", "releaseEligible",
    )

    def __init__(self):
        self.jobs = {}
        self.queue = queue.Queue()
        self.lock = threading.RLock()
        recovered = self._recover()
        if recovered:
            with self.lock:
                self._persist_locked()
        threading.Thread(target=self._worker, daemon=True).start()

    @classmethod
    def _snapshot(cls, job):
        return json.loads(json.dumps(
            {key: job.get(key) for key in cls.JOB_FIELDS if key in job}, allow_nan=False,
        ))

    @staticmethod
    def _finite_scalar(value):
        return (
            value is None or type(value) in (str, int, bool)
            or (type(value) is float and math.isfinite(value))
        )

    def _persist_locked(self):
        records = [
            self._snapshot(job) for job in self.jobs.values()
            if job.get("kind") == "motion_glb"
        ]
        PENDING.mkdir(parents=True, exist_ok=True)
        temporary = PENDING / ("%s.%d.%d.tmp" % (MOTION_STATE, os.getpid(), threading.get_ident()))
        with temporary.open("w", encoding="utf-8") as stream:
            json.dump({"version": 1, "jobs": records}, stream, separators=(",", ":"), sort_keys=True, allow_nan=False)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(str(temporary), str(PENDING / MOTION_STATE))

    @staticmethod
    def _recovered_artifact(item, lane):
        if not isinstance(item, dict):
            return None
        name = item.get("name")
        if (
            not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9._-]+", name)
            or type(item.get("bytes")) is not int or item["bytes"] < 0
            or not isinstance(item.get("sha256"), str)
            or not re.fullmatch(r"[0-9a-f]{64}", item["sha256"])
            or type(item.get("pending")) is not bool
            or item.get("lane") != lane
        ):
            return None
        return {
            "name": name,
            "kind": str(item.get("kind") or "file")[:80],
            "mime": str(item.get("mime") or "application/octet-stream")[:120],
            "bytes": item["bytes"],
            "url": "/files/%s" % name,
            "pending": item["pending"],
            "sha256": item["sha256"],
            "lane": lane,
        }

    @staticmethod
    def _artifact_matches(artifact, lane):
        root = PENDING if artifact["pending"] else ARTIFACTS
        path = root / artifact["name"]
        try:
            if _artifact_lane(root, path.name) != lane or path.stat().st_size != artifact["bytes"]:
                return False
            size, digest = _stream_sha256(path)
            return size == artifact["bytes"] and digest == artifact["sha256"]
        except OSError:
            return False

    def _complete_recovered_job(self, job):
        motion = job.get("motion")
        chunks = motion.get("chunks") if isinstance(motion, dict) else None
        artifacts = job.get("artifacts")
        if (
            type(chunks) is not int or not 1 <= chunks <= MAX_MOTION_CHUNKS
            or not isinstance(artifacts, list) or len(artifacts) > 5 * MAX_MOTION_CHUNKS + 1
        ):
            return False
        decoded = motion.get("decodedFrames")
        if type(decoded) is not int or not 1 <= decoded <= 4096 or chunks != (decoded + 127) // 128:
            return False
        expected = {
            "%s-chunk-%03d-%s" % (job["id"], index, suffix)
            for index in range(chunks) for suffix in MOTION_OUTPUT_SUFFIXES
        }
        manifest_name = "%s-motion-manifest.json" % job["id"]
        expected.add(manifest_name)
        if (
            len(artifacts) != len(expected)
            or any(not isinstance(item, dict) or not isinstance(item.get("name"), str) for item in artifacts)
            or {item["name"] for item in artifacts} != expected
            or sum(item["bytes"] for item in artifacts) > MAX_MOTION_JOB_BYTES
        ):
            return False
        if any(not self._artifact_matches(item, job["lane"]) for item in artifacts):
            return False
        manifest_item = next(item for item in artifacts if item["name"] == manifest_name)
        try:
            root = PENDING if manifest_item["pending"] else ARTIFACTS
            manifest = _bounded_json(root / manifest_name)
        except (OSError, ValueError, TypeError, UnicodeDecodeError, json.JSONDecodeError):
            return False
        chunk_records = manifest.get("chunks")
        if (
            manifest.get("status") != "done" or manifest.get("human_retargeting") is not False
            or manifest.get("decoded_frames") != decoded
            or manifest.get("processed_frames") != decoded
            or manifest.get("chunk_frames") != 128 or manifest.get("dino_batch_size") != 1
            or manifest.get("rig") != "Bear" or manifest.get("stitched") is not False
            or not isinstance(chunk_records, list) or len(chunk_records) != chunks
        ):
            return False
        manifest_outputs = manifest.get("outputs")
        if (
            not isinstance(manifest_outputs, list)
            or len(manifest_outputs) != 5 * chunks
            or any(not isinstance(item, dict) or not isinstance(item.get("name"), str) for item in manifest_outputs)
            or {item["name"] for item in manifest_outputs} != expected - {manifest_name}
        ):
            return False
        expected_start = 0
        for index, chunk in enumerate(chunk_records):
            required = {
                "%s-chunk-%03d-%s" % (job["id"], index, suffix)
                for suffix in MOTION_OUTPUT_SUFFIXES
            }
            if not isinstance(chunk, dict):
                return False
            outputs = chunk.get("outputs")
            frames = chunk.get("frames")
            if (
                not isinstance(outputs, list) or len(outputs) != 5
                or any(not isinstance(name, str) for name in outputs) or set(outputs) != required
                or chunk.get("index") != index or chunk.get("start") != expected_start
                or chunk.get("valid") is not True or chunk.get("rig") != "Bear"
                or type(frames) is not int or frames != min(128, decoded - expected_start)
            ):
                return False
            expected_start += frames
        return expected_start == decoded

    def _recover(self):
        path = PENDING / MOTION_STATE
        records = _recovery_records(path)
        if records is None:
            return False
        recovered = False
        for record in records:
            if (
                not isinstance(record, dict) or record.get("kind") != "motion_glb"
                or not isinstance(record.get("id"), str)
                or not re.fullmatch(r"[0-9a-f]{32}", record["id"])
                or record.get("lane") not in ("sfw", "nsfw")
                or record.get("status") not in ("queued", "running", "done", "failed")
            ):
                continue
            if (
                record["id"] in self.jobs
                or not isinstance(record.get("artifacts", []), list)
                or not isinstance(record.get("logs", []), list)
            ):
                continue
            job = None
            try:
                candidate = {key: record.get(key) for key in self.JOB_FIELDS if key in record}
                candidate["createdAt"] = _recovered_timestamp(candidate.get("createdAt"))
                candidate["startedAt"] = _recovered_timestamp(candidate.get("startedAt"), optional=True)
                candidate["finishedAt"] = _recovered_timestamp(candidate.get("finishedAt"), optional=True)
                if candidate.get("error") is not None and not isinstance(candidate.get("error"), str):
                    candidate["error"] = "Stored motion state contained an invalid error field."
                if type(candidate.get("progress")) not in (int, float) or not math.isfinite(candidate["progress"]):
                    candidate["progress"] = 0
                raw_options = candidate.get("options")
                candidate["options"] = {
                    key: value for key, value in raw_options.items()
                    if key in ("frames", "size", "mode", "chunkFrames", "device")
                    and self._finite_scalar(value)
                } if isinstance(raw_options, dict) else {}
                raw_motion = candidate.get("motion")
                candidate["motion"] = {
                    key: value for key, value in raw_motion.items()
                    if key in ("decodedFrames", "processedFrames", "chunkFrames", "dinoBatchSize", "chunks", "rig", "stitched")
                    and self._finite_scalar(value)
                } if isinstance(raw_motion, dict) else {}
                candidate["releaseEligible"] = False
                job = self._snapshot(candidate)
                job["artifacts"] = []
                job["logs"] = [item for item in job.get("logs", []) if isinstance(item, str)][-80:]
                if job["status"] in ("queued", "running"):
                    job.update({
                        "status": "failed",
                        "error": "Motion conversion was interrupted; partial outputs remain pending.",
                        "finishedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                    })
                for item in record.get("artifacts", []):
                    artifact = self._recovered_artifact(item, job["lane"])
                    if artifact is not None and self._artifact_matches(artifact, job["lane"]):
                        job["artifacts"].append(artifact)
                if job["status"] == "done":
                    complete = self._complete_recovered_job(job)
                    job["releaseEligible"] = complete and any(
                        artifact.get("pending") is True for artifact in job["artifacts"]
                    )
                    if not complete:
                        job.update({
                            "status": "failed",
                            "error": "Stored motion completion state is invalid; artifacts remain pending.",
                            "finishedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                        })
            except (OSError, TypeError, ValueError, KeyError, IndexError, OverflowError, RecursionError):
                if job is None:
                    continue
                job.update({
                    "status": "failed",
                    "releaseEligible": False,
                    "error": "Stored motion state is invalid; artifacts remain pending.",
                    "finishedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                })
            self.jobs[job["id"]] = job
            _remove_owned_motion_workspace(job["id"])
            recovered = True
        return recovered

    def submit(self, kind, world, options, job_id=None):
        lane = normalize_lane(world.get("lane") if isinstance(world, dict) else None)
        binding = dict(world or {})
        binding["lane"] = lane
        with self.lock:
            if job_id is not None:
                if not re.fullmatch(r"[0-9a-f]{32}", job_id) or job_id in self.jobs:
                    raise RuntimeError("Motion job identity is unavailable.")
            else:
                job_id = uuid.uuid4().hex
                while job_id in self.jobs:
                    job_id = uuid.uuid4().hex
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
                    and self._finite_scalar(v)
                },
                "lane": lane,
            }
            if kind == "motion_glb":
                job["releaseEligible"] = False
                job["motion"] = {
                    "decodedFrames": 0,
                    "processedFrames": 0,
                    "chunkFrames": 128,
                    "dinoBatchSize": 1,
                    "chunks": 0,
                    "rig": "Bear",
                    "stitched": False,
                }
            self.jobs[job_id] = job
            if kind == "motion_glb":
                self._persist_locked()
        self.queue.put((job, binding, dict(options or {})))
        return job

    def get(self, job_id, lane=None):
        with self.lock:
            job = self.jobs.get(job_id)
            if job is not None and lane is not None and job.get("lane", "sfw") != normalize_lane(lane):
                return None
            return job

    def recent(self, limit=30, lane=None):
        with self.lock:
            items = [job for job in self.jobs.values() if lane is None or job.get("lane", "sfw") == normalize_lane(lane)]
            items = sorted(
                items,
                key=lambda job: job.get("createdAt") if isinstance(job.get("createdAt"), str) else "",
                reverse=True,
            )
            return items[:limit]

    def _update(self, job, **fields):
        with self.lock:
            job.update(fields)
            if job.get("kind") == "motion_glb":
                self._persist_locked()

    def _log(self, job, message):
        with self.lock:
            job["logs"].append(message)
            job["logs"] = job["logs"][-80:]

    def mark_released(self, names):
        selected = set(names)
        with self.lock:
            for job in self.jobs.values():
                changed = False
                for artifact in job.get("artifacts", []):
                    if artifact.get("name") in selected:
                        artifact["pending"] = False
                        changed = True
                if changed and job.get("kind") == "motion_glb":
                    job["releaseEligible"] = bool(
                        job.get("status") == "done"
                        and any(artifact.get("pending") for artifact in job.get("artifacts", []))
                    )
            self._persist_locked()

    def _assert_motion_binding(self, job, world):
        with self.lock:
            if (
                self.jobs.get(job.get("id")) is not job
                or job.get("kind") != "motion_glb"
                or not isinstance(world, dict)
                or job.get("lane") != normalize_lane(world.get("lane"))
            ):
                raise RuntimeError("Motion job identity or lane binding changed before execution.")
            expected = (MOTION_WORK / job["id"]).resolve()
            try:
                workspace = Path(world["workspace"]).resolve()
            except (KeyError, TypeError, ValueError, OSError):
                raise RuntimeError("Motion job workspace binding is invalid.") from None
            if workspace != expected or workspace.parent != MOTION_WORK.resolve():
                raise RuntimeError("Motion job workspace binding is invalid.")

    def _worker(self):
        while True:
            job, world, options = self.queue.get()
            try:
                if job["kind"] == "motion_glb":
                    self._assert_motion_binding(job, world)
                self._update(job, status="running", startedAt=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
                self._log(job, "started %s" % job["kind"])
                self._run(job, world, options)
                self._update(
                    job,
                    status="done",
                    progress=100,
                    releaseEligible=True if job["kind"] == "motion_glb" else job.get("releaseEligible"),
                    error=None,
                    finishedAt=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                )
                self._log(job, "done")
            except Exception as error:  # noqa: BLE001 - job errors go to the UI
                message = str(error)
                if job["kind"] == "motion_glb" and not isinstance(error, (MotionJobError, RuntimeError)):
                    message = "Motion conversion failed; partial outputs remain pending."
                try:
                    self._update(
                        job,
                        status="failed",
                        releaseEligible=False if job["kind"] == "motion_glb" else job.get("releaseEligible"),
                        error=message,
                        finishedAt=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                    )
                except OSError:
                    job.update({"status": "failed", "releaseEligible": False, "error": message})
                self._log(job, "failed: %s" % message)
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

    @staticmethod
    def _required_result_outputs(result):
        chunks = result.get("chunks")
        outputs = result.get("outputs")
        if not isinstance(chunks, list) or not isinstance(outputs, list):
            raise RuntimeError("Motion output reconciliation failed; partial outputs remain pending.")
        expected = set()
        for index, chunk in enumerate(chunks):
            required = {"chunk-%03d-%s" % (index, suffix) for suffix in MOTION_OUTPUT_SUFFIXES}
            names = chunk.get("outputs") if isinstance(chunk, dict) else None
            if not isinstance(names, list) or len(names) != 5 or set(names) != required:
                raise RuntimeError("Motion output reconciliation failed; partial outputs remain pending.")
            expected.update(required)
        names = [item.get("name") for item in outputs if isinstance(item, dict)]
        if len(names) != len(outputs) or len(names) != len(expected) or set(names) != expected:
            raise RuntimeError("Motion output reconciliation failed; partial outputs remain pending.")
        return expected

    def _store_motion_outputs(self, job, output_dir, result):
        if result is None:
            try:
                result = _bounded_json(output_dir / "motion-manifest.json")
            except (OSError, ValueError, TypeError, UnicodeDecodeError, json.JSONDecodeError):
                return
        if not isinstance(result, dict):
            return
        complete = result.get("status") == "done"
        if complete:
            self._required_result_outputs(result)
        listed = result.get("outputs", [])
        if not isinstance(listed, list) or len(listed) > 5 * MAX_MOTION_CHUNKS:
            raise RuntimeError("Motion returned invalid output metadata.")
        sources = {}
        descriptors = []
        declared_total = 0
        for output in listed:
            if not isinstance(output, dict):
                raise RuntimeError("Motion returned invalid output metadata.")
            name = output.get("name")
            match = re.fullmatch(r"chunk-(\d{3})-(pose\.npy|rotation\.npy|motion\.bvh|mesh\.glb|skeleton\.glb)", name or "")
            if not match or name in sources:
                raise RuntimeError("Motion returned an invalid or duplicate artifact name.")
            suffix = name[len(match.group(0)) - len(match.group(2)):]
            expected_kind, expected_mime = MOTION_OUTPUT_KINDS[match.group(2)]
            if output.get("kind") != expected_kind or output.get("mime") != expected_mime:
                raise RuntimeError("Motion returned inconsistent artifact metadata.")
            source = output_dir / name
            if not source.is_file():
                raise RuntimeError("Motion output storage is incomplete or exceeds its limit.")
            source_size = source.stat().st_size
            if source_size > MAX_MOTION_OUTPUT_BYTES:
                raise RuntimeError("Motion output storage is incomplete or exceeds its limit.")
            declared_total += source_size
            sources[name] = source
            descriptors.append({
                "name": name, "bytes": b"", "kind": expected_kind, "mime": expected_mime,
            })
        manifest_path = output_dir / "motion-manifest.json"
        if not manifest_path.is_file() or manifest_path.stat().st_size > MOTION_MANIFEST_BYTES:
            if descriptors or complete:
                raise RuntimeError("Motion output manifest is missing or too large.")
            return
        with manifest_path.open("rb") as stream:
            manifest_bytes = stream.read(MOTION_MANIFEST_BYTES + 1)
        if len(manifest_bytes) > MOTION_MANIFEST_BYTES:
            raise RuntimeError("Motion output manifest is too large.")
        descriptors.append({
            "name": "motion-manifest.json", "bytes": manifest_bytes,
            "kind": "motion_manifest", "mime": "application/json",
        })
        declared_total += len(manifest_bytes)
        if declared_total > MAX_MOTION_JOB_BYTES:
            raise RuntimeError("Motion outputs exceed the aggregate job storage budget.")
        finalized = converter.finalize_output_names(descriptors, job["id"])
        PENDING.mkdir(parents=True, exist_ok=True)
        with LANE_LOCK:
            original_lanes = _read_lanes(PENDING)
        if original_lanes is None:
            raise RuntimeError("Artifact lane metadata is unavailable.")
        staged = []
        entries = []
        finalized_files = []
        stored_total = 0
        artifact_count = len(job.get("artifacts", []))
        lanes_changed = False
        try:
            for output in finalized:
                final_name = output["name"]
                target = PENDING / final_name
                if target.exists():
                    raise RuntimeError("A pending motion artifact already exists.")
                temporary = PENDING / (".%s.%s.tmp" % (final_name, uuid.uuid4().hex))
                digest = hashlib.sha256()
                size = 0
                destination = temporary.open("xb")
                staged.append((temporary, target))
                with destination:
                    if output["kind"] == "motion_manifest":
                        if stored_total + len(output["bytes"]) > MAX_MOTION_JOB_BYTES:
                            raise RuntimeError("Motion outputs exceed the aggregate job storage budget.")
                        destination.write(output["bytes"])
                        digest.update(output["bytes"])
                        size = len(output["bytes"])
                        stored_total += size
                    else:
                        original_name = final_name[len(job["id"]) + 1:]
                        with sources[original_name].open("rb") as source:
                            while True:
                                chunk = source.read(1024 * 1024)
                                if not chunk:
                                    break
                                if (
                                    size + len(chunk) > MAX_MOTION_OUTPUT_BYTES
                                    or stored_total + len(chunk) > MAX_MOTION_JOB_BYTES
                                ):
                                    raise RuntimeError("Motion output exceeds its storage limit or aggregate budget.")
                                size += len(chunk)
                                stored_total += len(chunk)
                                digest.update(chunk)
                                destination.write(chunk)
                    destination.flush()
                    os.fsync(destination.fileno())
                entries.append({
                    "name": final_name,
                    "kind": output["kind"],
                    "mime": output["mime"],
                    "bytes": size,
                    "url": "/files/%s" % final_name,
                    "pending": True,
                    "sha256": digest.hexdigest(),
                    "lane": normalize_lane(job.get("lane")),
                })
            for index, (temporary, target) in enumerate(staged):
                if target.exists():
                    raise RuntimeError("A pending motion artifact appeared during storage.")
                finalized_files.append((target, entries[index]))
                os.replace(str(temporary), str(target))
            for entry in entries:
                lanes_changed = True
                _remember_lane(PENDING, entry["name"], entry["lane"])
            with self.lock:
                job["artifacts"].extend(entries)
                if job.get("kind") == "motion_glb":
                    self._persist_locked()
        except Exception:
            for target, entry in reversed(finalized_files):
                try:
                    if target.is_symlink() or not target.is_file():
                        continue
                    size, digest = _stream_sha256(target)
                    if size == entry["bytes"] and digest == entry["sha256"]:
                        target.unlink()
                except OSError:
                    pass
            for temporary, _target in staged:
                try:
                    temporary.unlink(missing_ok=True)
                except OSError:
                    pass
            if lanes_changed:
                try:
                    with LANE_LOCK:
                        current_lanes = _read_lanes(PENDING)
                        if current_lanes is not None:
                            restored_lanes = dict(current_lanes)
                            for entry in entries:
                                name = entry["name"]
                                if name in original_lanes:
                                    restored_lanes[name] = original_lanes[name]
                                else:
                                    restored_lanes.pop(name, None)
                            _write_lanes(PENDING, restored_lanes)
                except (OSError, ValueError, TypeError):
                    pass
            with self.lock:
                if isinstance(job.get("artifacts"), list):
                    del job["artifacts"][artifact_count:]
                try:
                    if job.get("kind") == "motion_glb":
                        self._persist_locked()
                except (OSError, ValueError, TypeError):
                    pass
            raise

    def _validate_motion_result(self, job, result):
        if not isinstance(result, dict):
            raise RuntimeError("Motion conversion returned no valid result.")
        decoded = result.get("decoded_frames")
        processed = result.get("processed_frames")
        chunks = result.get("chunks")
        if (
            type(decoded) is not int
            or not 1 <= decoded <= 4096
            or type(processed) is not int
            or processed != decoded
            or result.get("status") != "done"
            or result.get("human_retargeting") is not False
            or result.get("chunk_frames") != 128
            or result.get("dino_batch_size") != 1
            or result.get("rig") != "Bear"
            or result.get("stitched") is not False
            or not isinstance(chunks, list)
            or len(chunks) > MAX_MOTION_CHUNKS
            or len(chunks) != (decoded + 127) // 128
            or sum(chunk.get("frames", 0) for chunk in chunks if isinstance(chunk, dict)) != decoded
        ):
            raise RuntimeError("Motion output did not account for every decoded frame.")
        self._required_result_outputs(result)
        outputs = {item["name"]: item for item in result["outputs"]}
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
            for suffix in required:
                item = outputs["chunk-%03d-%s" % (index, suffix)]
                kind, mime = MOTION_OUTPUT_KINDS[suffix]
                if item.get("kind") != kind or item.get("mime") != mime:
                    raise RuntimeError("Motion artifact metadata is inconsistent.")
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
            if failure is None:
                self._validate_motion_result(job, result)
            self._assert_motion_binding(job, world)
            try:
                self._store_motion_outputs(job, output_dir, result)
            except Exception:
                raise RuntimeError("Motion outputs could not be stored; no artifacts were released.") from None
            if failure:
                raise RuntimeError(failure)

    def _run(self, job, world, options):
        stamp = time.strftime("%Y%m%d-%H%M%S")
        title = world.get("title", "world") if isinstance(world, dict) else "world"
        kind = job["kind"]
        self._update(job, progress=15)

        if kind == "motion_glb":
            try:
                self._run_motion(job, world, options)
            finally:
                _remove_owned_motion_workspace(job["id"])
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

    def _send_file(self, target, content_type="application/octet-stream"):
        try:
            size = target.stat().st_size
            source = target.open("rb")
        except OSError:
            return self._error(404, "File not found.")
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(size))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            with source:
                while True:
                    chunk = source.read(1024 * 1024)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError, OSError):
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
            job_id = uuid.uuid4().hex
            workspace = MOTION_WORK / job_id
            try:
                workspace.mkdir(parents=True, exist_ok=False)
                (workspace / "input.mp4").write_bytes(data)
                job = JOBS.submit(
                    "motion_glb",
                    {"workspace": str(workspace), "lane": body.get("lane")},
                    {"mode": "motion", "chunkFrames": 128, "device": options.get("device", "cuda")},
                    job_id=job_id,
                )
            except Exception:
                _remove_owned_motion_workspace(job_id)
                return self._error(400, "Could not create the local motion workspace.")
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
        lane = normalize_lane(body.get("lane", self.headers.get("x-studio-lane")))
        if isinstance(names, list) and names:
            motion_job = None
            motion_selected = False
            with JOBS.lock:
                for name in names:
                    if not isinstance(name, str):
                        continue
                    looks_like_motion = bool(re.search(
                        r"(?:^|-)(?:chunk-\d{3}-(?:pose\.npy|rotation\.npy|motion\.bvh|mesh\.glb|skeleton\.glb)|motion-manifest\.json)$",
                        name,
                    )) or name.startswith("motion-")
                    owners = [
                        job for job in JOBS.jobs.values()
                        if job.get("kind") == "motion_glb"
                        and isinstance(job.get("artifacts"), list)
                        and any(isinstance(item, dict) and item.get("name") == name for item in job["artifacts"])
                    ]
                    if not looks_like_motion and not owners:
                        continue
                    motion_selected = True
                    if len(owners) != 1 or (motion_job is not None and owners[0] is not motion_job):
                        return self._error(409, "Motion artifact release eligibility could not be verified.")
                    motion_job = owners[0]
            if motion_selected:
                if (
                    motion_job is None
                    or any(not isinstance(name, str) for name in names)
                    or len(set(names)) != len(names)
                    or set(names) != {
                        item.get("name") for item in motion_job.get("artifacts", [])
                        if isinstance(item, dict)
                    }
                ):
                    return self._error(409, "Motion releases must include the complete job artifact set.")
                return self._release_job(motion_job["id"], lane=lane)
        if isinstance(names, list) and len(names) > 100:
            return self._error(400, "Send the pending artifact names to release.")
        return self._release_names(names, lane)

    def _release_job(self, job_id, lane=None):
        lane = normalize_lane(self.headers.get("x-studio-lane") if lane is None else lane)
        job = JOBS.get(job_id, lane=lane)
        if not job or job.get("kind") != "motion_glb":
            return self._error(404, "Job not found.")
        artifacts = job.get("artifacts")
        if (
            job.get("status") != "done"
            or job.get("releaseEligible") is not True
            or not isinstance(artifacts, list)
            or not artifacts
            or len(artifacts) > 5 * MAX_MOTION_CHUNKS + 1
        ):
            return self._error(409, "Motion artifacts cannot be released until the job has successfully completed.")
        if not JOBS._complete_recovered_job(job) or any(artifact.get("pending") is not True for artifact in artifacts):
            return self._error(409, "Motion artifact release eligibility could not be verified.")
        names = []
        for artifact in artifacts:
            if not isinstance(artifact, dict) or not isinstance(artifact.get("name"), str):
                return self._error(409, "Motion artifact release eligibility could not be verified.")
            names.append(artifact["name"])
        return self._release_names(names, lane)

    def _release_names(self, names, lane):
        if not isinstance(names, list) or not names or len(names) > 5 * MAX_MOTION_CHUNKS + 1 or any(not isinstance(name, str) for name in names):
            return self._error(400, "Send the pending artifact names to release.")
        if len(set(names)) != len(names):
            return self._error(400, "Duplicate artifact names are not allowed.")
        selected = set(names)
        with JOBS.lock:
            motion_artifacts = {
                artifact.get("name"): (job, artifact)
                for job in JOBS.jobs.values()
                if job.get("kind") == "motion_glb"
                for artifact in job.get("artifacts", [])
            }
            for name in selected:
                owned = motion_artifacts.get(name)
                looks_like_motion = bool(re.search(
                    r"(?:^|-)(?:chunk-\d{3}-(?:pose\.npy|rotation\.npy|motion\.bvh|mesh\.glb|skeleton\.glb)|motion-manifest\.json)$",
                    name,
                )) or name.startswith("motion-")
                if owned is None:
                    if looks_like_motion:
                        return self._error(409, "Motion artifact release eligibility could not be verified.")
                    continue
                job, artifact = owned
                if (
                    job.get("status") != "done"
                    or job.get("releaseEligible") is not True
                    or normalize_lane(job.get("lane")) != lane
                    or normalize_lane(artifact.get("lane", job.get("lane"))) != lane
                    or artifact.get("pending") is not True
                ):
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
            self._send_file(target)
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
        match = re.fullmatch(r"/jobs/([0-9a-f]{32})/release", path)
        if match:
            return self._release_job(match.group(1))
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
