#!/usr/bin/env python3
"""Universal converter for the studio node.

Takes one file - text, Markdown, JSON, image, video or GLB - and writes the files
the studio can use: world JSON, lore-book cards (SVG), textured card GLB, book GLB
and an imported world map. Everything runs here, with the standard library only.

Video needs ffmpeg on the studio machine (first frame becomes the card image).
"""

import base64
import hashlib
import json
import os
import re
import shutil
import struct
import subprocess
import tempfile
from pathlib import Path

VERSION = "1.0.0"

TEXT_EXT = {".txt", ".md", ".markdown", ".csv", ".log", ".srt", ".vtt", ".html", ".htm", ".yaml", ".yml"}
IMAGE_MIME = {"image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/webp": "webp", "image/gif": "gif"}
VIDEO_EXT = {".mp4", ".webm", ".mov", ".mkv", ".m4v", ".avi"}
FFMPEG = os.environ.get("FFMPEG_PATH") or shutil.which("ffmpeg") or ""


class ConvertError(Exception):
    def __init__(self, message, status=415):
        super().__init__(message)
        self.status = status


def _pad4(raw, fill=b"\x00"):
    return raw + fill * ((4 - len(raw) % 4) % 4)


def _slug(value, limit=40):
    cleaned = re.sub(r"[^a-z0-9]+", "-", (value or "file").lower()).strip("-")
    return (cleaned or "file")[:limit]


def _escape(value):
    return (
        str(value)
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def detect(name, mime):
    ext = Path(name or "").suffix.lower()
    mime = (mime or "").lower()
    if ext == ".glb" or mime == "model/gltf-binary":
        return "glb"
    if ext in (".png", ".jpg", ".jpeg", ".webp", ".gif") or mime in IMAGE_MIME:
        return "image"
    if ext in VIDEO_EXT or mime.startswith("video/"):
        return "video"
    if ext == ".json" or mime == "application/json":
        return "json"
    if ext in TEXT_EXT or mime.startswith("text/"):
        return "text"
    return "unknown"


# ---------------------------------------------------------------------------
# Minimal glTF 2.0 writer: one textured card, or one book block.
# ---------------------------------------------------------------------------


class MiniGLB:
    def __init__(self):
        self.bin = bytearray()
        self.views = []
        self.accessors = []
        self.meshes = []
        self.nodes = []
        self.materials = []
        self.images = []
        self.textures = []
        self.samplers = []

    def view(self, raw, target=None):
        while len(self.bin) % 4:
            self.bin += b"\x00"
        offset = len(self.bin)
        self.bin += raw
        entry = {"buffer": 0, "byteOffset": offset, "byteLength": len(raw)}
        if target is not None:
            entry["target"] = target
        self.views.append(entry)
        return len(self.views) - 1

    def accessor(self, view, component, count, kind, limits=None):
        entry = {"bufferView": view, "componentType": component, "count": count, "type": kind}
        if limits:
            entry.update(limits)
        self.accessors.append(entry)
        return len(self.accessors) - 1

    def _float_accessor(self, values, per, kind, target):
        view = self.view(struct.pack("<%df" % len(values), *values), target)
        axes = [values[i::per] for i in range(per)]
        limits = {"min": [min(axis) for axis in axes], "max": [max(axis) for axis in axes]}
        return self.accessor(view, 5126, len(values) // per, kind, limits)

    def textured_card(self, image, mime, width=1.5, height=1.5):
        w, h = width / 2.0, height / 2.0
        positions = [-w, -h, 0.0, w, -h, 0.0, w, h, 0.0, -w, h, 0.0]
        normals = [0.0, 0.0, 1.0] * 4
        uvs = [0.0, 1.0, 1.0, 1.0, 1.0, 0.0, 0.0, 0.0]
        indices = [0, 1, 2, 0, 2, 3]

        pos = self._float_accessor(positions, 3, "VEC3", 34962)
        nrm = self._float_accessor(normals, 3, "VEC3", 34962)
        uv = self._float_accessor(uvs, 2, "VEC2", 34962)
        idx = self.accessor(
            self.view(struct.pack("<%dH" % len(indices), *indices), 34963),
            5123,
            len(indices),
            "SCALAR",
            {"min": [0], "max": [max(indices)]},
        )

        image_view = self.view(image)
        self.images.append({"bufferView": image_view, "mimeType": mime})
        self.samplers.append({"magFilter": 9729, "minFilter": 9987, "wrapS": 33071, "wrapT": 33071})
        self.textures.append({"source": 0, "sampler": 0})
        self.materials.append(
            {
                "name": "card",
                "doubleSided": True,
                "pbrMetallicRoughness": {
                    "baseColorTexture": {"index": 0},
                    "metallicFactor": 0.0,
                    "roughnessFactor": 0.72,
                },
            }
        )
        self.meshes.append(
            {
                "name": "lore-card",
                "primitives": [
                    {
                        "attributes": {"POSITION": pos, "NORMAL": nrm, "TEXCOORD_0": uv},
                        "indices": idx,
                        "material": 0,
                    }
                ],
            }
        )
        self.nodes.append({"name": "Lore card", "mesh": 0})
        return self

    def book(self, color=(0.32, 0.16, 0.12, 1.0), size=(0.9, 0.34, 1.2)):
        sx, sy, sz = (value / 2.0 for value in size)
        faces = [
            ((-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)),
            ((1, -1, -1), (-1, -1, -1), (-1, 1, -1), (1, 1, -1)),
            ((-1, 1, 1), (1, 1, 1), (1, 1, -1), (-1, 1, -1)),
            ((-1, -1, -1), (1, -1, -1), (1, -1, 1), (-1, -1, 1)),
            ((1, -1, 1), (1, -1, -1), (1, 1, -1), (1, 1, 1)),
            ((-1, -1, -1), (-1, -1, 1), (-1, 1, 1), (-1, 1, -1)),
        ]
        positions, normals, uvs, indices = [], [], [], []
        for face in faces:
            base = len(positions) // 3
            for corner in face:
                positions.extend([corner[0] * sx, corner[1] * sy, corner[2] * sz])
                normals.extend([corner[0], corner[1], corner[2]])
            uvs.extend([0.0, 1.0, 1.0, 1.0, 1.0, 0.0, 0.0, 0.0])
            indices.extend([base, base + 1, base + 2, base, base + 2, base + 3])

        pos = self._float_accessor(positions, 3, "VEC3", 34962)
        nrm = self._float_accessor(normals, 3, "VEC3", 34962)
        uv = self._float_accessor(uvs, 2, "VEC2", 34962)
        idx = self.accessor(
            self.view(struct.pack("<%dH" % len(indices), *indices), 34963),
            5123,
            len(indices),
            "SCALAR",
            {"min": [0], "max": [max(indices)]},
        )
        self.materials.append(
            {
                "name": "cover",
                "pbrMetallicRoughness": {"baseColorFactor": list(color), "metallicFactor": 0.1, "roughnessFactor": 0.65},
            }
        )
        self.meshes.append(
            {
                "name": "lore-book",
                "primitives": [
                    {
                        "attributes": {"POSITION": pos, "NORMAL": nrm, "TEXCOORD_0": uv},
                        "indices": idx,
                        "material": 0,
                    }
                ],
            }
        )
        self.nodes.append({"name": "Lore book", "mesh": 0, "translation": [0.0, size[1] / 2.0, 0.0]})
        return self

    def build(self, generator="Her-Me's Studio Node converter"):
        doc = {
            "asset": {"version": "2.0", "generator": generator},
            "scene": 0,
            "scenes": [{"nodes": list(range(len(self.nodes)))}],
            "nodes": self.nodes,
            "meshes": self.meshes,
            "materials": self.materials,
            "accessors": self.accessors,
            "bufferViews": self.views,
            "buffers": [{"byteLength": len(self.bin)}],
        }
        if self.images:
            doc["images"] = self.images
            doc["textures"] = self.textures
            doc["samplers"] = self.samplers
        json_chunk = _pad4(json.dumps(doc, separators=(",", ":")).encode("utf-8"), b" ")
        bin_chunk = _pad4(bytes(self.bin), b"\x00")
        total = 12 + 8 + len(json_chunk) + 8 + len(bin_chunk)
        header = b"glTF" + struct.pack("<II", 2, total)
        return (
            header
            + struct.pack("<II", len(json_chunk), 0x4E4F534A)
            + json_chunk
            + struct.pack("<II", len(bin_chunk), 0x004E4942)
            + bin_chunk
        )


# ---------------------------------------------------------------------------
# Cards and world data
# ---------------------------------------------------------------------------


def _wrap(text, width=54, limit=16):
    words = (text or "").split()
    lines, current = [], ""
    for word in words:
        if len(current) + len(word) + 1 > width:
            lines.append(current)
            current = word
            if len(lines) >= limit:
                return lines
        else:
            current = (current + " " + word).strip()
    if current:
        lines.append(current)
    return lines[:limit]


def card_svg(title, lines, footer, image_data=None, mime="image/png"):
    y = 150
    body = []
    for line in lines:
        body.append('<text x="64" y="%d" class="body">%s</text>' % (y, _escape(line)))
        y += 34
    picture = ""
    if image_data:
        picture = (
            '<image x="64" y="%d" width="512" height="512" preserveAspectRatio="xMidYMid slice" '
            'href="data:%s;base64,%s"/>' % (y + 12, mime, image_data)
        )
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="900" viewBox="0 0 640 900">'
        '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">'
        '<stop offset="0" stop-color="#0b0f0e"/><stop offset="1" stop-color="#13201d"/></linearGradient>'
        '<style>.title{font:600 34px Georgia,serif;fill:#f4efe6}.body{font:400 19px Georgia,serif;fill:#cfc9bd}'
        '.foot{font:500 12px monospace;fill:#7fd8c0;letter-spacing:2px}</style></defs>'
        '<rect width="640" height="900" fill="url(#g)"/>'
        '<rect x="24" y="24" width="592" height="852" fill="none" stroke="#2b3a35"/>'
        '<text x="64" y="92" class="title">%s</text>'
        '<line x1="64" y1="112" x2="576" y2="112" stroke="#7fd8c0" stroke-width="2"/>'
        "%s%s"
        '<text x="64" y="846" class="foot">%s</text></svg>'
    ) % (_escape(title[:48]), "".join(body), picture, _escape(footer[:56]))


def text_to_world(text, title):
    blocks = [block.strip() for block in re.split(r"\n\s*\n", text or "") if block.strip()][:60]
    entries = []
    for block in blocks:
        heading = re.search(r"^#{1,4}\s+(.+)$", block, re.MULTILINE)
        first = block.splitlines()[0] if block.splitlines() else "Note"
        entry_title = re.sub(r"^[-*\d.\s]+", "", heading.group(1) if heading else first)[:110]
        if not entry_title:
            continue
        body = re.sub(r"^#{1,4}\s+.+$", "", block, count=1, flags=re.MULTILINE).strip() or block
        entries.append({"kind": "lore", "title": entry_title, "body": body[:6000], "tags": ["imported"]})
    world = {
        "title": title or "Imported text",
        "logline": "",
        "genre": "imported",
        "lane": "sfw",
        "designDoc": "",
        "lore": entries,
    }
    return world


def glb_to_world(data, title):
    if data[:4] != b"glTF":
        raise ConvertError("That file is not a GLB. The magic bytes are wrong.", 400)
    offset = 12
    doc = None
    while offset + 8 <= len(data):
        length, kind = struct.unpack_from("<II", data, offset)
        offset += 8
        chunk = data[offset : offset + length]
        offset += length
        if kind == 0x4E4F534A:
            doc = json.loads(chunk.decode("utf-8"))
            break
    if not doc:
        raise ConvertError("That GLB has no JSON chunk.", 400)
    objects = []
    for index, node in enumerate(doc.get("nodes", [])[:120]):
        name = node.get("name") or "Node %d" % (index + 1)
        translation = node.get("translation") or [0, 0.5, 0]
        try:
            position = [float(translation[0]), float(translation[1]), float(translation[2])]
        except (TypeError, ValueError, IndexError):
            position = [0.0, 0.5, 0.0]
        objects.append(
            {
                "name": str(name)[:120],
                "shape": "box",
                "position": [max(-8, min(8, position[0])), max(0, min(6, position[1])), max(-8, min(8, position[2]))],
                "color": "#ff8a3d",
                "scale": 1,
                "note": "Imported from %s" % (title or "GLB"),
            }
        )
    world = {
        "title": title or "Imported GLB",
        "logline": "",
        "genre": "imported",
        "lane": "sfw",
        "designDoc": "",
        "lore": [],
        "objects": objects,
    }
    return world, {
        "meshes": len(doc.get("meshes", [])),
        "nodes": len(doc.get("nodes", [])),
        "materials": len(doc.get("materials", [])),
    }


def _summary_md(name, kind, world, extra):
    lines = ["# %s" % (world.get("title") or name), "", "- Source: `%s`" % name, "- Kind: %s" % kind]
    for key, value in (extra or {}).items():
        lines.append("- %s: %s" % (key, value))
    lines.extend(["", "## Lore", ""])
    for entry in world.get("lore", [])[:80]:
        lines.extend(["### %s" % entry.get("title", "Entry"), "", entry.get("body", ""), ""])
    lines.extend(["## Objects", ""])
    for obj in world.get("objects", [])[:120]:
        lines.append("- **%s** at %s" % (obj.get("name"), obj.get("position")))
    return "\n".join(lines)


def _archive_text(value, fallback="", limit=240):
    if not isinstance(value, (str, int, float)):
        return fallback
    return str(value).strip()[:limit] or fallback


def _archive_tags(value, kind):
    if not isinstance(value, (list, tuple)):
        return [kind]
    tags = []
    for item in value[:32]:
        text = _archive_text(item, limit=48)
        if text and text not in tags:
            tags.append(text)
    return tags or [kind]


def _archive_lore(world, world_output):
    entries = []
    if not isinstance(world, dict):
        return entries
    for entry in (world.get("lore") or [])[:80]:
        if not isinstance(entry, dict):
            continue
        entries.append({
            "title": _archive_text(entry.get("title"), "Entry", 120),
            "body": _archive_text(entry.get("body"), limit=6000),
            "tags": _archive_tags(entry.get("tags"), "lore"),
            "output": world_output,
        })
    return entries


def _archive_cards(records, outputs):
    cards = []
    for record in (records or [])[:32]:
        if not isinstance(record, dict):
            continue
        card = {}
        for key in ("name", "description", "personality", "scenario", "first_mes", "mes_example"):
            value = _archive_text(record.get(key), limit=2000)
            if value:
                card[key] = value
        if card:
            cards.append(card)
    if not cards:
        for output in outputs:
            if output.get("kind") == "card":
                cards.append({"name": output["name"], "output": output["name"]})
    return cards


def _archive_manifest(name, kind, title, stamp, outputs, world, options, card_records):
    base = _slug(title)
    world_output = next((item["name"] for item in outputs if item.get("kind") == "world"), None)
    manifest = {
        "schemaVersion": 1,
        "source": _archive_text(options.get("source") or name, "local-input", 240),
        "title": title,
        "kind": kind,
        "outputs": [
            {
                "name": item["name"],
                "kind": item.get("kind"),
                "mime": item.get("mime"),
                "sizeBytes": len(item.get("bytes", b"")),
                "sha256": hashlib.sha256(item.get("bytes", b"")).hexdigest(),
            }
            for item in outputs
        ],
        "provenance": _archive_text(options.get("provenance"), "local-converter", 240),
        "license": _archive_text(options.get("license"), "unknown", 120),
        "tags": _archive_tags(options.get("tags"), kind),
        "lore": _archive_lore(world, world_output),
        "cards": _archive_cards(card_records, outputs),
        "relationships": {
            "worldOutput": world_output,
            "cardOutputs": [item["name"] for item in outputs if item.get("kind") == "card"],
        },
    }
    return {
        "name": "%s-archive-%s.json" % (base, stamp),
        "bytes": json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8"),
        "mime": "application/json",
        "kind": "archive",
    }


def finalize_output_names(outputs, prefix):
    """Apply storage names before serializing archive references and digests."""
    prepared = []
    names = {}
    for output in outputs:
        item = dict(output)
        raw_name = str(item.get("name") or "")
        base = os.path.basename(raw_name)
        original = re.sub(r"[^A-Za-z0-9._-]+", "-", base)
        if not original or original in (".", ".."):
            raise ValueError("Converter returned an invalid artifact name")
        final_name = "%s-%s" % (prefix, original)
        names[raw_name] = final_name
        names[base] = final_name
        names[original] = final_name
        item["name"] = final_name
        prepared.append(item)

    def renamed(value):
        if not isinstance(value, str):
            return value
        base = os.path.basename(value)
        sanitized = re.sub(r"[^A-Za-z0-9._-]+", "-", base)
        return names.get(value) or names.get(base) or names.get(sanitized) or value

    for item in prepared:
        if item.get("kind") not in ("archive", "motion_manifest"):
            continue
        try:
            manifest = json.loads(item["bytes"].decode("utf-8"))
        except (KeyError, UnicodeDecodeError, json.JSONDecodeError) as error:
            raise ValueError("Converter returned an invalid archive manifest") from error
        for output in manifest.get("outputs", []):
            if isinstance(output, dict) and "name" in output:
                output["name"] = renamed(output["name"])
        if item.get("kind") == "motion_manifest":
            for chunk in manifest.get("chunks", []):
                if isinstance(chunk, dict) and isinstance(chunk.get("outputs"), list):
                    chunk["outputs"] = [renamed(name) for name in chunk["outputs"]]
        for collection in ("lore", "cards"):
            for entry in manifest.get(collection, []):
                if isinstance(entry, dict) and "output" in entry:
                    entry["output"] = renamed(entry["output"])
        relationships = manifest.get("relationships")
        if isinstance(relationships, dict):
            if "worldOutput" in relationships:
                relationships["worldOutput"] = renamed(relationships["worldOutput"])
            if isinstance(relationships.get("cardOutputs"), list):
                relationships["cardOutputs"] = [renamed(name) for name in relationships["cardOutputs"]]
        item["bytes"] = json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8")
    return prepared


def _ffmpeg_frame(data, name):
    if not FFMPEG:
        raise ConvertError(
            "Video needs ffmpeg on the studio node. Install ffmpeg or set FFMPEG_PATH, then try again.",
            409,
        )
    suffix = Path(name or "video.mp4").suffix or ".mp4"
    with tempfile.TemporaryDirectory() as folder:
        source = Path(folder) / ("input" + suffix)
        target = Path(folder) / "frame.png"
        source.write_bytes(data)
        completed = subprocess.run(
            [FFMPEG, "-y", "-i", str(source), "-frames:v", "1", str(target)],
            capture_output=True,
            timeout=180,
        )
        if completed.returncode != 0 or not target.exists():
            lines = completed.stderr.decode("utf-8", "replace").strip().splitlines()
            raise ConvertError(
                "ffmpeg could not read that video: %s" % (lines[-1] if lines else "unknown error"),
                422,
            )
        return target.read_bytes()


def convert(name, mime, data, options=None):
    """Return (outputs, notes, world). Each output is a dict with name/bytes/mime/kind."""
    options = options or {}
    kind = detect(name, mime)
    title = (options.get("title") or Path(name or "").stem or "Converted file").strip()[:120]
    stamp = options.get("stamp") or "run"
    base = _slug(title)
    outputs = []
    notes = []
    world = None
    card_records = []

    if kind == "unknown":
        raise ConvertError(
            "This file type is not supported. Send text, Markdown, JSON, PNG, JPEG, WebP, GIF, MP4, WebM, "
            "MOV, MKV or GLB.",
            415,
        )

    if kind == "text":
        try:
            body = data.decode("utf-8")
        except UnicodeDecodeError:
            body = data.decode("latin-1", "replace")
        world = text_to_world(body, title)
        outputs.append(
            {
                "name": "%s-world-%s.json" % (base, stamp),
                "bytes": json.dumps({"world": world}, indent=2).encode("utf-8"),
                "mime": "application/json",
                "kind": "world",
            }
        )
        first = world["lore"][0]["body"] if world["lore"] else body
        outputs.append(
            {
                "name": "%s-card-%s.svg" % (base, stamp),
                "bytes": card_svg(title, _wrap(first), "%d LORE ENTRIES · STUDIO NODE" % len(world["lore"])).encode("utf-8"),
                "mime": "image/svg+xml",
                "kind": "card",
            }
        )
        outputs.append(
            {
                "name": "%s-book-%s.glb" % (base, stamp),
                "bytes": MiniGLB().book().build(),
                "mime": "model/gltf-binary",
                "kind": "model",
            }
        )
        notes.append("Text became world JSON, a lore card and a book GLB.")

    elif kind == "image":
        ext = IMAGE_MIME.get((mime or "").lower()) or (Path(name or "").suffix.lower().lstrip(".") or "png")
        if ext == "jpeg":
            ext = "jpg"
        image_mime = "image/jpeg" if ext in ("jpg", "jpeg") else "image/%s" % ext
        outputs.append(
            {
                "name": "%s-image-%s.%s" % (base, stamp, ext),
                "bytes": data,
                "mime": image_mime,
                "kind": "image",
            }
        )
        outputs.append(
            {
                "name": "%s-card-%s.svg" % (base, stamp),
                "bytes": card_svg(
                    title,
                    ["Lore card rendered from an image.", "Open the .glb in any glTF viewer."],
                    "IMAGE CARD · STUDIO NODE",
                    image_data=base64.b64encode(data).decode("ascii"),
                    mime=image_mime,
                ).encode("utf-8"),
                "kind": "card",
                "mime": "image/svg+xml",
            }
        )
        if image_mime in ("image/png", "image/jpeg"):
            outputs.append(
                {
                    "name": "%s-card-%s.glb" % (base, stamp),
                    "bytes": MiniGLB().textured_card(data, image_mime).build(),
                    "mime": "model/gltf-binary",
                    "kind": "model",
                }
            )
            notes.append("Image became a textured card GLB and an SVG card.")
        else:
            notes.append("This image format made an SVG card only. Use PNG or JPEG for a card GLB.")

    elif kind == "video":
        frame = _ffmpeg_frame(data, name)
        outputs.append(
            {
                "name": "%s-frame-%s.png" % (base, stamp),
                "bytes": frame,
                "mime": "image/png",
                "kind": "image",
            }
        )
        outputs.append(
            {
                "name": "%s-card-%s.glb" % (base, stamp),
                "bytes": MiniGLB().textured_card(frame, "image/png").build(),
                "mime": "model/gltf-binary",
                "kind": "model",
            }
        )
        outputs.append(
            {
                "name": "%s-card-%s.svg" % (base, stamp),
                "bytes": card_svg(
                    title,
                    ["First frame captured from the video.", "Lore card ready in the .glb file."],
                    "VIDEO FRAME · STUDIO NODE",
                    image_data=base64.b64encode(frame).decode("ascii"),
                ).encode("utf-8"),
                "kind": "card",
                "mime": "image/svg+xml",
            }
        )
        notes.append("Video frame captured and turned into a card. Full video transcoding is not built in.")

    elif kind == "glb":
        world, counts = glb_to_world(data, title)
        outputs.append(
            {
                "name": "%s-world-%s.json" % (base, stamp),
                "bytes": json.dumps({"world": world}, indent=2).encode("utf-8"),
                "mime": "application/json",
                "kind": "world",
            }
        )
        outputs.append(
            {
                "name": "%s-brief-%s.md" % (base, stamp),
                "bytes": _summary_md(name, kind, world, counts).encode("utf-8"),
                "mime": "text/markdown",
                "kind": "doc",
            }
        )
        notes.append("GLB became a world map and a Markdown brief.")

    elif kind == "json":
        try:
            payload = json.loads(data.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ConvertError("That JSON file could not be parsed.", 400)
        bundle = payload.get("bundle") if isinstance(payload, dict) else None
        if isinstance(bundle, dict) and isinstance(bundle.get("cards"), list):
            card_records = bundle["cards"]
        elif isinstance(payload, dict) and isinstance(payload.get("cards"), list):
            card_records = payload["cards"]
        elif isinstance(payload, dict) and isinstance(payload.get("character"), dict):
            card_records = [payload["character"]]
        raw_world = bundle.get("world") if isinstance(bundle, dict) else payload.get("world") if isinstance(payload, dict) else None
        world = {"title": title, "logline": "", "genre": "imported", "lane": "sfw", "designDoc": "", "lore": [], "objects": []}
        if isinstance(raw_world, dict):
            world.update({key: raw_world[key] for key in ("title", "logline", "genre", "lane", "designDoc") if key in raw_world})
            world["title"] = str(world.get("title") or title)[:120]
            world["lane"] = "nsfw" if world.get("lane") == "nsfw" else "sfw"
        if isinstance(bundle, dict):
            world["lore"] = bundle.get("lore") or []
            world["objects"] = bundle.get("objects") or []
        elif isinstance(payload, dict):
            world["lore"] = payload.get("lore") or []
            world["objects"] = payload.get("objects") or []
        outputs.append(
            {
                "name": "%s-world-%s.json" % (base, stamp),
                "bytes": json.dumps({"world": world}, indent=2).encode("utf-8"),
                "mime": "application/json",
                "kind": "world",
            }
        )
        outputs.append(
            {
                "name": "%s-brief-%s.md" % (base, stamp),
                "bytes": _summary_md(name, kind, world, None).encode("utf-8"),
                "mime": "text/markdown",
                "kind": "doc",
            }
        )
        notes.append("JSON became a clean world JSON and a Markdown brief.")

    outputs.append(_archive_manifest(name, kind, title, stamp, outputs, world, options, card_records))
    return outputs, notes, world
