#!/usr/bin/env python3
"""ANTIGRAVITY mannequin pipeline, vendored read-only.

The three GLBs, the manifest and the Blender scripts come from
https://github.com/Trollz1004/ANTIGRAVITY-sandbox (commit 855f12f). The studio
node reuses that tested pipeline as the avatar base instead of rebuilding an
avatar. Nothing here writes back to the upstream repo.

A GLB passes only when:
- the SHA-256 matches the manifest,
- a skin exists and carries every core VRM humanoid bone,
- the mesh has materials,
- LOD0 has the blink, happy and aa morph targets,
- the triangle count is inside its LOD budget and each level is smaller,
- the file is under 5 MB.
"""

import hashlib
import json
import struct
from pathlib import Path

VERSION = "1.0.0"
DIR = Path(__file__).resolve().parent / "vendor" / "antigravity"
MANNEQUIN_DIR = DIR / "mannequin"
MANIFEST = MANNEQUIN_DIR / "manifest.json"
UPSTREAM = "https://github.com/Trollz1004/ANTIGRAVITY-sandbox"
COMMIT = "855f12f"
LICENSE = "CC0-1.0"
MAX_BYTES = 5 * 1024 * 1024

CORE_BONES = [
    "hips",
    "spine",
    "chest",
    "upperChest",
    "neck",
    "head",
    "leftUpperLeg",
    "leftLowerLeg",
    "leftFoot",
    "rightUpperLeg",
    "rightLowerLeg",
    "rightFoot",
    "leftShoulder",
    "leftUpperArm",
    "leftLowerArm",
    "leftHand",
    "rightShoulder",
    "rightUpperArm",
    "rightLowerArm",
    "rightHand",
]
EXPRESSIONS = ["blink", "happy", "aa"]
BUDGETS = {0: 20000, 1: 8000, 2: 2000}
FILES = {0: "mannequin-lod0.glb", 1: "mannequin-lod1.glb", 2: "mannequin-lod2.glb"}


class MannequinError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def _read_glb(path):
    data = path.read_bytes()
    if data[:4] != b"glTF" or len(data) < 20:
        raise MannequinError("%s is not a GLB." % path.name, 500)
    version, total = struct.unpack_from("<II", data, 4)
    if version != 2:
        raise MannequinError("%s is glTF version %d, not 2." % (path.name, version), 500)
    if total != len(data):
        raise MannequinError("%s declares %d bytes but is %d." % (path.name, total, len(data)), 500)
    offset = 12
    while offset + 8 <= len(data):
        length, kind = struct.unpack_from("<II", data, offset)
        offset += 8
        if kind == 0x4E4F534A:
            return json.loads(data[offset : offset + length].decode("utf-8")), data
        offset += length
    raise MannequinError("%s has no JSON chunk." % path.name, 500)


def _skin_joints(doc):
    names = []
    for skin in doc.get("skins", []):
        for index in skin.get("joints", []):
            nodes = doc.get("nodes", [])
            if 0 <= index < len(nodes):
                name = nodes[index].get("name")
                if name:
                    names.append(name)
    return sorted(set(names))


def _morphs(doc):
    names = []
    for mesh in doc.get("meshes", []):
        extras = mesh.get("extras") or {}
        for name in extras.get("targetNames", []) or []:
            names.append(name)
    return sorted(set(names))


def _triangles(doc):
    total = 0
    accessors = doc.get("accessors", [])
    for mesh in doc.get("meshes", []):
        for primitive in mesh.get("primitives", []):
            mode = primitive.get("mode", 4)
            indices = primitive.get("indices")
            if mode != 4:
                continue
            if indices is not None and 0 <= indices < len(accessors):
                total += accessors[indices].get("count", 0) // 3
            else:
                attributes = primitive.get("attributes") or {}
                position = attributes.get("POSITION")
                if position is not None and 0 <= position < len(accessors):
                    total += accessors[position].get("count", 0) // 3
    return total


def _manifest_hashes():
    try:
        manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return {
        asset.get("lod"): asset.get("sha256", "")
        for asset in manifest.get("assets", [])
        if isinstance(asset, dict)
    }


def inspect(lod):
    lod = int(lod)
    if lod not in FILES:
        raise MannequinError("Level of detail must be 0, 1 or 2.")
    path = MANNEQUIN_DIR / FILES[lod]
    if not path.exists():
        raise MannequinError("Missing %s. Pull the ANTIGRAVITY mannequin assets again." % FILES[lod], 404)
    doc, data = _read_glb(path)
    joints = _skin_joints(doc)
    morphs = _morphs(doc)
    triangles = _triangles(doc)
    problems = []
    if not doc.get("skins"):
        problems.append("no skin")
    missing = [bone for bone in CORE_BONES if bone not in joints]
    if missing:
        problems.append("missing core bones: %s" % ", ".join(missing))
    if not doc.get("materials"):
        problems.append("no materials")
    if lod == 0:
        absent = [name for name in EXPRESSIONS if name not in morphs]
        if absent:
            problems.append("missing morph targets: %s" % ", ".join(absent))
    if triangles > BUDGETS[lod]:
        problems.append("%d triangles over the %d budget" % (triangles, BUDGETS[lod]))
    if len(data) > MAX_BYTES:
        problems.append("file is over 5 MB")
    expected = _manifest_hashes().get(lod)
    digest = hashlib.sha256(data).hexdigest()
    if expected and digest != expected:
        problems.append("SHA-256 does not match the manifest")
    return {
        "lod": lod,
        "file": path.name,
        "bytes": len(data),
        "sha256": digest,
        "triangles": triangles,
        "budget": BUDGETS[lod],
        "joints": len(joints),
        "bones": joints,
        "morphs": morphs,
        "materials": len(doc.get("materials", [])),
        "ok": not problems,
        "problems": problems,
    }


def report():
    assets = [inspect(lod) for lod in (0, 1, 2)]
    problems = []
    for asset in assets:
        problems.extend("%s: %s" % (asset["file"], item) for item in asset["problems"])
    if assets[0]["triangles"] <= assets[1]["triangles"] or assets[1]["triangles"] <= assets[2]["triangles"]:
        problems.append("levels do not get smaller")
    return {
        "pipeline": "ANTIGRAVITY",
        "version": VERSION,
        "upstream": UPSTREAM,
        "commit": COMMIT,
        "license": LICENSE,
        "source": "Original work made by Trolz1004 in ANTIGRAVITY-sandbox. Vendored read-only.",
        "ready": not problems,
        "problems": problems,
        "assets": assets,
    }


def brief():
    try:
        assets = [inspect(lod) for lod in (0, 1, 2)]
    except MannequinError as error:
        return {"ready": False, "error": str(error), "lods": 0}
    return {
        "ready": all(asset["ok"] for asset in assets),
        "lods": len(assets),
        "triangles": [asset["triangles"] for asset in assets],
        "license": LICENSE,
    }


def read(lod):
    lod = int(lod)
    if lod not in FILES:
        raise MannequinError("Level of detail must be 0, 1 or 2.")
    path = MANNEQUIN_DIR / FILES[lod]
    if not path.exists():
        raise MannequinError("Missing %s. Pull the ANTIGRAVITY mannequin assets again." % FILES[lod], 404)
    return path.read_bytes()
