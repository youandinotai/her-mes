"""Small, local-only Blender bridge used by the MCP tools.

The bridge accepts structured scene data, never Python source or arbitrary
output paths. Blender runs as a bounded child process and only files produced
below its per-job directory are returned.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
from server import discover_blender


class BlenderBridge:
    ALLOWED_KINDS = {"scene_glb", "render_still", "turntable"}
    ALLOWED_OPTIONS = {"kind", "size", "frames"}
    SHAPES = {"box", "sphere", "cylinder", "torus", "cone", "plane"}
    MAX_WORLD_BYTES = 256 * 1024
    MAX_WORLD_DEPTH = 8
    MAX_WORLD_NODES = 4096
    MAX_WORLD_STRING = 12000
    TIMEOUT_SECONDS = 900

    def __init__(self, output_root: Path | None = None, executable: str | None = None):
        self.output_root = Path(output_root or (ROOT / "artifacts" / "mcp")).expanduser().resolve()
        self.output_root.mkdir(parents=True, exist_ok=True)
        self.executable = str(executable or discover_blender() or "")

    def status(self) -> dict[str, Any]:
        return {
            "ok": bool(self.executable),
            "available": bool(self.executable),
            "blender": self.executable,
            "outputRoot": str(self.output_root),
            "localOnly": True,
        }

    @staticmethod
    def _adult_label(value: Any) -> bool:
        if isinstance(value, dict):
            for key, item in value.items():
                lowered_key = str(key).lower()
                if lowered_key in {"nsfw", "adult", "after-dark", "after_dark"} and bool(item):
                    return True
                if lowered_key in {"lane", "mode"} and str(item).lower() in {"nsfw", "adult", "after-dark", "after_dark"}:
                    return True
                if BlenderBridge._adult_label(item):
                    return True
        elif isinstance(value, (list, tuple)):
            return any(BlenderBridge._adult_label(item) for item in value)
        return False

    @staticmethod
    def _valid_color(value: Any) -> bool:
        if not isinstance(value, str):
            return False
        raw = value[1:] if value.startswith("#") else value
        return len(raw) == 6 and all(character in "0123456789abcdefABCDEF" for character in raw)

    @staticmethod
    def _validate_world(world: dict) -> str | None:
        stack = [(world, 0)]
        nodes = 0
        while stack:
            value, depth = stack.pop()
            nodes += 1
            if depth > BlenderBridge.MAX_WORLD_DEPTH or nodes > BlenderBridge.MAX_WORLD_NODES:
                return "render world is too complex"
            if isinstance(value, dict):
                if len(value) > 128:
                    return "render world has too many fields"
                for key, item in value.items():
                    if not isinstance(key, str) or len(key) > 80:
                        return "render world field is invalid"
                    stack.append((item, depth + 1))
            elif isinstance(value, list):
                if len(value) > 256:
                    return "render world collection is too large"
                stack.extend((item, depth + 1) for item in value)
            elif isinstance(value, str):
                if len(value) > BlenderBridge.MAX_WORLD_STRING:
                    return "render world text is too long"
            elif value is None or isinstance(value, bool):
                continue
            elif isinstance(value, int):
                if abs(value) > 1_000_000:
                    return "render world number is invalid"
            elif isinstance(value, float):
                if not math.isfinite(value) or abs(value) > 1_000_000:
                    return "render world number is invalid"
            else:
                return "render world value is invalid"
        try:
            encoded = json.dumps(world, ensure_ascii=True, allow_nan=False, separators=(",", ":")).encode("utf-8")
        except (TypeError, ValueError):
            return "render world is not serializable"
        if len(encoded) > BlenderBridge.MAX_WORLD_BYTES:
            return "render world is too large"
        if "accent" in world and not BlenderBridge._valid_color(world["accent"]):
            return "render world color is invalid"

        for collection, limit in (("objects", 64), ("characters", 16)):
            items = world.get(collection, [])
            if not isinstance(items, list) or len(items) > limit:
                return "render world collection is invalid"
            for item in items:
                if not isinstance(item, dict):
                    return "render world item is invalid"
                for field in ("id", "worldId", "name", "createdAt"):
                    if field in item and (not isinstance(item[field], str) or len(item[field]) > 160):
                        return "render world item text is invalid"
                if "color" in item and not BlenderBridge._valid_color(item["color"]):
                    return "render world color is invalid"
                if collection == "objects":
                    if "shape" in item and (not isinstance(item["shape"], str) or item["shape"] not in BlenderBridge.SHAPES):
                        return "render world shape is invalid"
                    for field in ("position", "rotation"):
                        if field in item:
                            vector = item[field]
                            if (not isinstance(vector, list) or len(vector) != 3 or
                                    any(isinstance(number, bool) or not isinstance(number, (int, float)) for number in vector)):
                                return "render world vector is invalid"
                    if "scale" in item:
                        scale = item["scale"]
                        if isinstance(scale, bool) or not isinstance(scale, (int, float)) or not 0.01 <= scale <= 1000:
                            return "render world scale is invalid"
                    if "note" in item and not isinstance(item["note"], str):
                        return "render world note is invalid"
                else:
                    for field in ("role", "summary"):
                        if field in item and not isinstance(item[field], str):
                            return "render world character text is invalid"
                    if "role" in item and len(item["role"]) > 240:
                        return "render world character text is invalid"
                    if "traits" in item:
                        traits = item["traits"]
                        if (not isinstance(traits, list) or len(traits) > 32 or
                                any(not isinstance(trait, str) or len(trait) > 120 for trait in traits)):
                            return "render world traits are invalid"
                    if "age" in item:
                        age = item["age"]
                        if isinstance(age, bool) or not isinstance(age, (int, float)) or not 0 <= age <= 10000:
                            return "render world age is invalid"
                    if "lod" in item and (isinstance(item["lod"], bool) or not isinstance(item["lod"], int) or not 0 <= item["lod"] <= 2):
                        return "render world LOD is invalid"
        return None

    @staticmethod
    def _options(options: dict | None) -> tuple[dict | None, str | None]:
        if options is None:
            return {}, None
        if not isinstance(options, dict):
            return None, "render options are invalid"
        if any(key not in BlenderBridge.ALLOWED_OPTIONS for key in options):
            return None, "render options are invalid"
        kind = options.get("kind", "scene_glb")
        if not isinstance(kind, str) or kind not in BlenderBridge.ALLOWED_KINDS:
            return None, "render kind is not supported"
        normalized = {"kind": kind}
        for key, minimum, maximum in (("size", 64, 2048), ("frames", 24, 240)):
            if key not in options:
                continue
            value = options[key]
            if isinstance(value, bool) or not isinstance(value, int) or not minimum <= value <= maximum:
                return None, "render bounds are invalid"
            normalized[key] = value
        return normalized, None

    @staticmethod
    def _files(output_dir: Path, root: Path) -> list[dict[str, Any]]:
        files = []
        for path in sorted(output_dir.rglob("*")):
            if not path.is_file() or path.is_symlink():
                continue
            resolved = path.resolve()
            if not resolved.is_relative_to(root):
                continue
            data = path.read_bytes()
            files.append({
                "name": path.name,
                "path": str(resolved),
                "sizeBytes": len(data),
                "sha256": hashlib.sha256(data).hexdigest(),
            })
        return files

    def render(self, world: dict, options: dict | None = None) -> dict[str, Any]:
        normalized, error = self._options(options)
        if error:
            return {"ok": False, "error": error}
        if not isinstance(world, dict):
            return {"ok": False, "error": "render request is not permitted"}
        if self._validate_world(world):
            return {"ok": False, "error": "render world is invalid"}
        if self._adult_label(world):
            return {"ok": False, "error": "render request is not permitted"}
        if not self.executable:
            return {"ok": False, "error": "Blender is not available"}

        job_dir = Path(tempfile.mkdtemp(prefix="job-", dir=self.output_root)).resolve()
        output_dir = job_dir / "output"
        output_dir.mkdir(parents=True, exist_ok=True)
        spec_path = job_dir / "request.json"
        spec = {"kind": normalized.get("kind", "scene_glb"), "world": world,
                "options": {k: v for k, v in normalized.items() if k != "kind"}}
        try:
            spec_path.write_text(json.dumps(spec, ensure_ascii=True), encoding="utf-8")
            command = [
                self.executable, "--background", "--python-exit-code", "1",
                "--python", str(ROOT / "blender_ops.py"), "--", str(spec_path), str(output_dir),
            ]
            completed = subprocess.run(
                command, capture_output=True, text=True, timeout=self.TIMEOUT_SECONDS, check=False,
            )
            if completed.returncode != 0:
                return {"ok": False, "error": "Blender render failed"}
            report: dict[str, Any] = {}
            for line in (completed.stdout or "").splitlines():
                if line.startswith("STUDIO_RESULT "):
                    try:
                        candidate = json.loads(line[len("STUDIO_RESULT "):])
                        if isinstance(candidate, dict):
                            report = candidate
                    except (TypeError, ValueError):
                            continue
            files = self._files(output_dir, job_dir)
            if not files:
                return {"ok": False, "error": "Blender produced no output"}
            return {
                "ok": True,
                "files": files,
                "blender": self.executable,
                "assetReport": report.get("assetReport", []),
                "renderProfile": report.get("renderProfile"),
            }
        except subprocess.TimeoutExpired:
            return {"ok": False, "error": "Blender render timed out"}
        except (OSError, ValueError, TypeError):
            return {"ok": False, "error": "Blender render could not be completed"}
        finally:
            try:
                spec_path.unlink(missing_ok=True)
            except OSError:
                pass
