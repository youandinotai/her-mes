"""Small, local-only Blender bridge used by the MCP tools.

The bridge accepts structured scene data, never Python source or arbitrary
output paths. Blender runs as a bounded child process and only files produced
below its per-job directory are returned.
"""

from __future__ import annotations

import hashlib
import json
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
    def _options(options: dict | None) -> tuple[dict | None, str | None]:
        if options is None:
            return {}, None
        if not isinstance(options, dict):
            return None, "render options are invalid"
        if any(key not in BlenderBridge.ALLOWED_OPTIONS for key in options):
            return None, "render options are invalid"
        kind = options.get("kind", "scene_glb")
        if kind not in BlenderBridge.ALLOWED_KINDS:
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
        if not isinstance(world, dict) or self._adult_label(world):
            return {"ok": False, "error": "render request is not permitted"}
        normalized, error = self._options(options)
        if error:
            return {"ok": False, "error": error}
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
