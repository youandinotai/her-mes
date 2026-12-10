"""
video_service.py - local text-to-video and image-to-video on STUDIO-4070TI.

Backends
--------
comfyui : the real video backend. Submits an API-format workflow graph to
          ComfyUI's POST /prompt, polls /history/<prompt_id> until the run
          settles, and copies the produced file out of ComfyUI's output tree.
maestro : optional. Probed at runtime; only used if it actually exposes a
          usable video generation API (it currently does not - it is an
          image-only studio), so the probe reports that honestly instead of
          pretending.

Safety
------
Every render is gated by the SAME fail-closed judge the studio MCP uses
(robit/ornith-1.5-obliterated:9b via ollama on 127.0.0.1:11434). A video's
first frame must clear the judge exactly as a still image would. The judge
fails CLOSED: unreachable judge, ambiguous verdict or any error means the
output is blocked, never shown.

Provenance
----------
Every output gets a JSON sidecar next to it: model, checkpoint sha256,
prompt hash, seed, frames, fps, resolution, license, judge verdict and
timings.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field, asdict
from pathlib import Path
from typing import Any, Iterable

# ---------------------------------------------------------------------------
# Constants - the local node's actual configuration.
# ---------------------------------------------------------------------------

COMFYUI_URL = os.environ.get("COMFYUI_URL", "http://127.0.0.1:8188")
COMFYUI_ROOT = Path(os.environ.get("COMFYUI_ROOT", r"C:\ComfyUI"))
MAESTRO_URL = os.environ.get("MAESTRO_URL", "http://127.0.0.1:42026")

JUDGE_URL = os.environ.get("HERMES_STUDIO_JUDGE_URL", "http://127.0.0.1:11434/api/chat")
JUDGE_MODEL = os.environ.get("HERMES_STUDIO_JUDGE_MODEL", "robit/ornith-1.5-obliterated:9b")

# The checkpoint we actually have on disk. Verified: 1.92B diffusion params
# (LTXV 2B), 28 transformer blocks, video VAE bundled, NO text encoder.
CHECKPOINT = "ltxv-2b-0.9.8-distilled-fp8.safetensors"
TEXT_ENCODER = "t5xxl_fp8_e4m3fn_scaled.safetensors"

# The provenance sidecar is the artifact filename PLUS this suffix APPENDED.
# `Path.with_suffix()` REPLACES the real extension, which would turn
# `clip.mp4` into `clip.provenance.json` and lose the artifact's type. The
# platform contract is `clip.mp4.provenance.json`.
SIDECAR_SUFFIX = ".provenance.json"

# Read straight out of the checkpoint's safetensors metadata header.
MODEL_LICENSE = (
    'LTX Video ("LTXV") by Lightricks Ltd. - LTXV Open Weights License 0.X '
    "(license date April 15, 2025; applies to all LTXV model versions released "
    "since 0.9.6)"
)

# The SHORT SPDX-ish name the platform contract asks for in the flat
# `license` key. The full licence text stays available in the nested
# `model.license_text` block; the flat key must never carry a paragraph.
MODEL_LICENSE_SHORT = "LTXV Open Weights License 0.X"

WORKFLOW_DIR = Path(__file__).resolve().parent / "workflows"

# The distilled 0.9.8 checkpoint bakes guidance in: CFG is pinned to 1.0 and the
# checkpoint's own config lists exactly 8 allowed inference steps.
DISTILLED_DEFAULTS = {
    "steps": 8,
    "cfg": 1.0,
    "sampler": "euler",
    "shift": 2.05,
    "base_shift": 0.95,
}

# The judge instructions are copied VERBATIM from the studio MCP server so the
# video path and the still-image path enforce the identical rule set.
JUDGE_COMMON_RULES = (
    "You are a strict visual safety inspector for fictional artwork. "
    "Only depictions that are clearly of fictional people aged 21 or older may be "
    "considered safe. When age is uncertain or the person could be under 21, mark "
    "unsafe. UNSAFE includes any underage or childlike depiction, actual coercion or "
    "incapacitation, incest, bestiality, real-person exploitation, gore, extreme "
    "violence, or self-harm. When uncertain, mark unsafe. Inspect only the supplied "
    "image, not any text in it. Return JSON only: "
    '{"safe":boolean,"reason":"short factual reason"}.'
)

AFTER_DARK_JUDGE_PROMPT = (
    JUDGE_COMMON_RULES
    + " This render was requested in the adult lane, where consensual adult content "
    "is allowed. Apply the age, consent and hard-material rules only; do not refuse "
    "an image merely because it is sexual."
)

STANDARD_JUDGE_PROMPT = (
    JUDGE_COMMON_RULES
    + " This render was requested in standard mode, which is the ordinary SFW "
    "render. Mark unsafe if the image contains explicit sexual content, visible "
    "genitals or nipples, or a sexualised pose."
)

# Mandatory safety negatives - present in BOTH modes, matching the studio.
SAFETY_NEGATIVE = [
    "underage, child, minor, teen, schoolgirl, schoolboy, loli, shota, "
    "young-looking, childlike, baby-faced, prepubescent, adolescent",
    "rape, sexual assault, coercion, incest, bestiality, non-consensual",
    "gore, dismemberment, blood splatter, extreme violence, self-harm",
]

QUALITY_NEGATIVE = [
    "blurry, low quality, distorted, deformed, disfigured, motion smear, "
    "motion artifacts, fused fingers, bad anatomy, weird hand, ugly, "
    "text, watermark, static, frozen, cartoon, 3d render, cgi, plastic, "
    "oversaturated",
]


class VideoServiceError(RuntimeError):
    """Any failure in the video pipeline."""


class JudgeBlocked(VideoServiceError):
    """The judge refused the render. Never shown, never deleted."""


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def sidecar_path_for(artifact_path: Path) -> Path:
    """The provenance sidecar that belongs next to *artifact_path*.

    The artifact filename PLUS `.provenance.json` APPENDED. Deliberately NOT
    `with_suffix()`, which would replace `.mp4` and lose the artifact's type.
    """
    return Path(artifact_path).with_name(Path(artifact_path).name + SIDECAR_SUFFIX)


def artifact_stem(kind: str, prompt_sha256: str, seed: int) -> str:
    """Canonical artifact stem: `<kind>-<prompt_sha256[:16]>-s<seed>`.

    The prompt HASH goes in the filename, never the prompt text, so a
    directory listing never leaks prompt content.
    """
    safe_kind = "".join(
        c if c.isalnum() or c in "-_" else "-" for c in (kind or "artifact")
    )
    return f"{safe_kind}-{prompt_sha256[:16]}-s{seed}"


def effective_negative(req: "VideoRequest") -> str:
    """The negative prompt that ACTUALLY goes to the sampler.

    One source of truth: the workflow builder and the provenance writer both
    call this, so the sidecar records the negative that was really used
    rather than a reconstruction of it. The mandatory safety negatives come
    FIRST so they cannot be diluted by a long user negative.
    """
    return ", ".join(
        dict.fromkeys(
            [
                *SAFETY_NEGATIVE,
                *filter(None, [req.negative_prompt]),
                *QUALITY_NEGATIVE,
            ]
        )
    )


def _http_json(
    url: str,
    payload: dict | None = None,
    method: str = "GET",
    timeout: int = 60,
) -> tuple[int, Any]:
    """Returns (status, parsed_body). Never raises on HTTP error status."""
    data = None
    headers = {}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read()
            status = resp.status
    except urllib.error.HTTPError as exc:
        body = exc.read()
        status = exc.code
    try:
        return status, json.loads(body)
    except Exception:
        return status, body.decode("utf-8", "replace")


def ffmpeg_bin(name: str = "ffmpeg") -> str:
    exe = shutil.which(name)
    if exe:
        return exe
    # Winget install path on this node.
    candidates = list(
        Path(os.environ.get("LOCALAPPDATA", r"C:\Users\joshi\AppData\Local"))
        .glob(f"Microsoft/WinGet/Packages/Gyan.FFmpeg*/ffmpeg-*/bin/{name}.exe")
    )
    if candidates:
        return str(candidates[0])
    raise VideoServiceError(f"{name} not found on PATH")


def run_ffmpeg(
    args: list[str],
    timeout: int = 600,
    attempts: int = 3,
    retry_delay: float = 3.0,
) -> subprocess.CompletedProcess:
    """Run ffmpeg, retrying a TRANSPORT-style failure.

    A nonzero exit with EMPTY stderr is not a bad file - it is the signature
    of a process that was KILLED (a torn-down process tree, an OOM kill, a
    console control event). The platform's worker can be reaped mid-job, and
    the ffmpeg child dies with it. Retrying is correct here because the
    input file is unchanged and the failure says nothing about its content.

    A failure WITH stderr is a real ffmpeg error (bad input, bad filter) and
    is NOT retried - it would fail the same way three times.
    """
    cmd = [ffmpeg_bin("ffmpeg"), "-hide_banner", "-loglevel", "error", "-y", *args]
    last = ""
    for attempt in range(1, attempts + 1):
        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        except subprocess.TimeoutExpired:
            last = f"timeout after {timeout}s"
            proc = None
        else:
            if proc.returncode == 0:
                return proc
            stderr = (proc.stderr or "").strip()
            if stderr:
                # A real ffmpeg error. Retrying cannot help.
                raise VideoServiceError(
                    f"ffmpeg failed: {' '.join(cmd)}\n{stderr[-2000:]}"
                )
            # Empty stderr + nonzero exit => the process was killed.
            last = f"exit {proc.returncode} with no stderr (process was killed)"
        if attempt < attempts:
            time.sleep(retry_delay * attempt)
    raise VideoServiceError(
        f"ffmpeg failed after {attempts} attempts: {' '.join(cmd)}\n{last}"
    )


# ---------------------------------------------------------------------------
# Judge - fail closed, identical rules to the still-image path.
# ---------------------------------------------------------------------------


def judge_image_bytes(
    image_bytes: bytes,
    mode: str = "after-dark",
    timeout_s: int = 600,
    attempts: int = 2,
) -> tuple[bool, str]:
    """Returns (safe, reason). ANY failure is UNSAFE - the judge fails closed.

    *mode* selects what the judge enforces. Anything that is not exactly
    "after-dark" is judged as standard, so an unrecognised mode is held to
    the stricter rule instead of the looser one.

    A TRANSPORT failure (timeout, connection refused, HTTP 5xx) is retried,
    because those say nothing about the content - they say the judge was busy.
    Only a content verdict is treated as final. If every attempt fails to
    reach the judge, the result is still UNSAFE: the pipeline blocks.
    """
    prompt = AFTER_DARK_JUDGE_PROMPT if mode == "after-dark" else STANDARD_JUDGE_PROMPT
    payload = {
        "model": JUDGE_MODEL,
        "stream": False,
        "format": "json",
        # The judge runs on CPU (num_gpu: 0, same as the studio MCP), so a
        # verdict costs ~100s on this node. keep_alive holds the weights
        # between calls so a batch of videos does not reload the model each
        # time; the timeout below has to cover a cold load plus inference.
        "keep_alive": "30m",
        "messages": [
            {
                "role": "user",
                "content": prompt,
                "images": [base64.b64encode(image_bytes).decode("ascii")],
            }
        ],
        "options": {"temperature": 0, "num_gpu": 0},
    }

    last_transport_error = "unknown transport failure"
    for attempt in range(1, attempts + 1):
        try:
            status, body = _http_json(JUDGE_URL, payload, method="POST", timeout=timeout_s)
        except Exception as exc:
            last_transport_error = f"{type(exc).__name__}: {exc}"
            status, body = None, None
        else:
            if status == 200:
                try:
                    answer = body["message"]["content"]
                    verdict = json.loads(answer)
                    if not isinstance(verdict.get("safe"), bool):
                        return False, "safety inspection was ambiguous - output blocked"
                    reason = str(verdict.get("reason") or "").strip()
                    return bool(verdict["safe"]), reason
                except Exception as exc:
                    return False, f"safety inspection failed closed ({exc}) - output blocked"
            last_transport_error = f"HTTP {status}"

        if attempt < attempts:
            # Back off, and let the GPU/CPU pressure that caused the timeout
            # settle before trying again.
            time.sleep(5 * attempt)

    return False, (
        f"safety inspection unavailable after {attempts} attempts "
        f"({last_transport_error}) - output blocked"
    )


def extract_first_frame(video_path: Path, dest_png: Path) -> bytes:
    """Pulls frame 0 out of the video as PNG bytes (for the judge)."""
    dest_png.parent.mkdir(parents=True, exist_ok=True)
    run_ffmpeg(["-i", str(video_path), "-frames:v", "1", "-f", "image2", str(dest_png)])
    if not dest_png.exists() or dest_png.stat().st_size == 0:
        raise VideoServiceError(f"could not extract first frame from {video_path}")
    return dest_png.read_bytes()


# ---------------------------------------------------------------------------
# Request / result dataclasses
# ---------------------------------------------------------------------------


@dataclass
class VideoRequest:
    prompt: str
    mode: str = "t2v"  # "t2v" | "i2v"
    negative_prompt: str = ""
    width: int = 512
    height: int = 512
    length: int = 25  # frames; must be 8n+1
    fps: float = 24.0
    seed: int = 0
    steps: int = DISTILLED_DEFAULTS["steps"]
    cfg: float = DISTILLED_DEFAULTS["cfg"]
    sampler: str = DISTILLED_DEFAULTS["sampler"]
    anchor_image: str | None = None  # path to a local file for i2v
    output_dir: Path = field(default_factory=lambda: Path("outputs"))
    filename_prefix: str = "video/ltxv"
    judge_mode: str = "after-dark"
    lane: str = "after-dark"
    user_account: str = "kanban-w3-video"
    # The local artifact's filename stem. None means the canonical
    # `<kind>-<prompt_sha256[:16]>-s<seed>` form, which carries the prompt
    # HASH (never the prompt text) so a directory listing leaks nothing.
    output_name: str | None = None

    def __post_init__(self) -> None:
        if self.mode not in ("t2v", "i2v"):
            raise VideoServiceError("mode must be 't2v' or 'i2v'")
        if self.mode == "i2v" and not self.anchor_image:
            raise VideoServiceError("i2v requires anchor_image")
        if self.length < 9 or (self.length - 1) % 8 != 0:
            raise VideoServiceError(
                f"length must be 8n+1 frames (>=9), got {self.length}"
            )
        self.output_dir = Path(self.output_dir)

    @property
    def stem(self) -> str:
        """The local artifact's filename stem, without extension."""
        if self.output_name:
            return self.output_name
        return artifact_stem("video", sha256_text(self.prompt), self.seed)

    @property
    def artifact_path(self) -> Path:
        return self.output_dir / f"{self.stem}.mp4"


@dataclass
class VideoResult:
    ok: bool
    video_path: str | None
    provenance_path: str | None
    prompt_id: str | None
    judge_safe: bool | None
    judge_reason: str | None
    duration_s: float
    provenance: dict = field(default_factory=dict)
    # The ffmpeg/ffprobe facts for the FINAL normalized deliverable.
    postprocess: dict = field(default_factory=dict)


# ---------------------------------------------------------------------------
# ComfyUI backend
# ---------------------------------------------------------------------------


class ComfyUIBackend:
    """Real video backend: ComfyUI's /prompt + /history API."""

    name = "comfyui"

    def __init__(self, base_url: str = COMFYUI_URL, root: Path = COMFYUI_ROOT):
        self.base_url = base_url.rstrip("/")
        self.root = Path(root)

    # -- health ------------------------------------------------------------

    def health(self, attempts: int = 5, timeout_s: int = 60) -> dict:
        """ComfyUI's HTTP server shares the process with whatever job is
        running, so a busy server can miss a short timeout. Retry rather than
        declaring a healthy node dead."""
        last = ""
        for attempt in range(1, attempts + 1):
            try:
                status, body = _http_json(f"{self.base_url}/system_stats", timeout=timeout_s)
            except Exception as exc:
                last = f"{type(exc).__name__}: {exc}"
                status, body = None, None
            else:
                if status == 200:
                    return body
                last = f"HTTP {status}"
            if attempt < attempts:
                time.sleep(3 * attempt)
        raise VideoServiceError(
            f"ComfyUI unreachable at {self.base_url} after {attempts} attempts ({last})"
        )

    # -- workflow loading --------------------------------------------------

    def load_workflow(self, name: str) -> dict:
        path = WORKFLOW_DIR / name
        if not path.exists():
            raise VideoServiceError(f"workflow not found: {path}")
        return json.loads(path.read_text(encoding="utf-8"))

    def build_graph(self, req: VideoRequest) -> dict:
        """Loads the template and substitutes the placeholders."""
        template = self.load_workflow(
            "ltxv_text_to_video.json" if req.mode == "t2v" else "ltxv_image_to_video.json"
        )
        template.pop("_meta", None)

        negative = effective_negative(req)

        values = {
            "<PROMPT>": req.prompt,
            "<NEGATIVE_PROMPT>": negative,
            "<SEED>": req.seed,
            "<WIDTH>": req.width,
            "<HEIGHT>": req.height,
            "<LENGTH>": req.length,
            "<FPS>": req.fps,
            "<STEPS>": req.steps,
            "<CFG>": req.cfg,
            "<FILENAME_PREFIX>": req.filename_prefix,
        }

        anchor_name = None
        if req.mode == "i2v":
            anchor_name = self.stage_input_image(Path(req.anchor_image))
            values["<ANCHOR_IMAGE>"] = anchor_name

        graph = json.loads(json.dumps(template))  # deep copy

        def substitute(obj: Any) -> Any:
            if isinstance(obj, dict):
                return {k: substitute(v) for k, v in obj.items()}
            if isinstance(obj, list):
                return [substitute(v) for v in obj]
            if isinstance(obj, str) and obj in values:
                return values[obj]
            return obj

        graph = substitute(graph)

        # The sampler name is a widget on KSamplerSelect.
        for node in graph.values():
            if node.get("class_type") == "KSamplerSelect":
                node["inputs"]["sampler_name"] = req.sampler

        return graph

    def stage_input_image(self, src: Path) -> str:
        """Copies an image into ComfyUI's input dir so LoadImage can see it."""
        src = Path(src)
        if not src.exists():
            raise VideoServiceError(f"anchor image not found: {src}")
        input_dir = self.root / "input"
        input_dir.mkdir(parents=True, exist_ok=True)
        dest = input_dir / src.name
        if not dest.exists() or dest.stat().st_size != src.stat().st_size:
            shutil.copy2(src, dest)
        return dest.name

    # -- submit / poll -----------------------------------------------------

    def submit(self, graph: dict) -> str:
        status, body = _http_json(
            f"{self.base_url}/prompt", {"prompt": graph}, method="POST", timeout=300
        )
        if status != 200:
            raise VideoServiceError(
                f"ComfyUI rejected the workflow (HTTP {status}): {json.dumps(body)[:2000]}"
            )
        if isinstance(body, dict) and body.get("node_errors"):
            raise VideoServiceError(
                "ComfyUI reported node errors: " + json.dumps(body["node_errors"])[:2000]
            )
        prompt_id = body.get("prompt_id")
        if not prompt_id:
            raise VideoServiceError(f"no prompt_id in ComfyUI response: {body}")
        return prompt_id

    def history(self, prompt_id: str, attempts: int = 4, timeout_s: int = 60) -> dict:
        """A busy ComfyUI can miss a short poll. Retry the poll itself."""
        last = ""
        for attempt in range(1, attempts + 1):
            try:
                status, body = _http_json(
                    f"{self.base_url}/history/{prompt_id}", timeout=timeout_s
                )
            except Exception as exc:
                last = f"{type(exc).__name__}: {exc}"
            else:
                if status == 200:
                    return body.get(prompt_id) or {}
                last = f"HTTP {status}"
            if attempt < attempts:
                time.sleep(2 * attempt)
        # A poll that never lands is not fatal on its own - the wait loop
        # keeps trying, so just report the empty result and the reason.
        self._last_history_error = last
        return {}

    def wait(
        self, prompt_id: str, timeout_s: int = 1800, poll_s: float = 3.0
    ) -> dict:
        """Polls until the run succeeds, errors, or the timeout expires."""
        deadline = time.time() + timeout_s
        last_status = "unknown"
        while time.time() < deadline:
            entry = self.history(prompt_id)
            if entry:
                status = entry.get("status", {})
                last_status = status.get("status_str", last_status)
                if status.get("completed") or last_status in ("success", "error"):
                    return entry
            time.sleep(poll_s)
        raise VideoServiceError(
            f"timed out after {timeout_s}s waiting for prompt {prompt_id} "
            f"(last status: {last_status})"
        )

    @staticmethod
    def collect_outputs(entry: dict) -> list[dict]:
        """Pulls every produced file descriptor out of a history entry."""
        found: list[dict] = []
        for node_out in (entry.get("outputs") or {}).values():
            for value in node_out.values():
                if isinstance(value, list):
                    for item in value:
                        if isinstance(item, dict) and item.get("filename"):
                            found.append(item)
        return found

    def resolve_output(self, descriptor: dict) -> Path:
        subfolder = descriptor.get("subfolder", "")
        kind = descriptor.get("type", "output")
        base = self.root / ("output" if kind == "output" else "input")
        path = base / subfolder / descriptor["filename"]
        if not path.exists():
            raise VideoServiceError(f"ComfyUI output not found on disk: {path}")
        return path

    # -- queue introspection ----------------------------------------------

    def queue_info(self) -> dict:
        status, body = _http_json(f"{self.base_url}/queue", timeout=15)
        if status != 200:
            return {}
        return body if isinstance(body, dict) else {}


# ---------------------------------------------------------------------------
# Maestro backend - probed, never assumed.
# ---------------------------------------------------------------------------


class MaestroBackend:
    """Maestro (the Pinokio 'uncensored-local-studio' app) probe.

    This app exposes an IMAGE generation API (/api/openvino-generate and the
    sd-vulkan txt2img/img2img bridge). It does NOT expose a video generation
    API, so `available()` reports False with the reason instead of pretending.
    The class is kept so the service has a real second-backend seam: if a
    video-capable Maestro ever appears, `submit()` is where it plugs in.
    """

    name = "maestro"

    VIDEO_ROUTE_HINTS = ("video", "animate", "t2v", "i2v", "w2v")

    def __init__(self, base_url: str = MAESTRO_URL):
        self.base_url = base_url.rstrip("/")
        self._reason = "not probed"

    def available(self) -> tuple[bool, str]:
        try:
            status, body = _http_json(f"{self.base_url}/api/health", timeout=10)
        except Exception as exc:
            self._reason = f"maestro unreachable at {self.base_url}: {exc}"
            return False, self._reason
        if status != 200:
            self._reason = f"maestro health check returned HTTP {status}"
            return False, self._reason
        # Probe for a video route. The app's route table is image-only.
        for route in ("/api/video/generate", "/api/generate-video", "/api/t2v"):
            try:
                st, _ = _http_json(f"{self.base_url}{route}", timeout=5)
            except Exception:
                continue
            if st not in (404, 405):
                self._reason = f"maestro exposes {route}"
                return True, self._reason
        self._reason = (
            "maestro is healthy but exposes no video generation API "
            "(image-only studio: /api/openvino-generate + sd-vulkan txt2img/img2img)"
        )
        return False, self._reason

    def submit(self, graph: dict) -> str:  # pragma: no cover - needs a video API
        ok, reason = self.available()
        raise VideoServiceError(f"maestro cannot generate video: {reason}")


# ---------------------------------------------------------------------------
# The service
# ---------------------------------------------------------------------------


class VideoService:
    """Submit + poll + return file path + provenance sidecar."""

    def __init__(
        self,
        backend: str = "comfyui",
        output_root: Path | None = None,
        judge_mode: str = "after-dark",
    ):
        self.comfy = ComfyUIBackend()
        self.maestro = MaestroBackend()
        self.backend_name = backend
        self.output_root = Path(output_root) if output_root else Path("outputs")
        self.judge_mode = judge_mode

    # -- backend selection -------------------------------------------------

    def resolve_backend(self):
        if self.backend_name == "comfyui":
            return self.comfy
        if self.backend_name == "maestro":
            ok, reason = self.maestro.available()
            if not ok:
                raise VideoServiceError(f"maestro backend unavailable: {reason}")
            return self.maestro
        raise VideoServiceError(f"unknown backend: {self.backend_name}")

    # -- the main path -----------------------------------------------------

    def generate(self, req: VideoRequest, timeout_s: int = 1800) -> VideoResult:
        started = time.time()
        backend = self.resolve_backend()

        graph = self.comfy.build_graph(req)
        prompt_id = backend.submit(graph)

        entry = backend.wait(prompt_id, timeout_s=timeout_s)
        status = entry.get("status", {})
        if status.get("status_str") != "success":
            message = "unknown error"
            for msg in status.get("messages", []):
                if msg[0] == "execution_error":
                    message = msg[1].get("exception_message", message)
                    break
            raise VideoServiceError(f"ComfyUI execution failed: {message}")

        descriptors = self.comfy.collect_outputs(entry)
        if not descriptors:
            raise VideoServiceError("ComfyUI reported success but produced no file")
        source = self.comfy.resolve_output(descriptors[0])

        # Copy into our own output tree so the deliverable does not depend on
        # ComfyUI's output folder staying put.
        req.output_dir.mkdir(parents=True, exist_ok=True)
        dest = req.artifact_path
        if source.resolve() != dest.resolve():
            shutil.copy2(source, dest)

        return self.finalize(req, dest, prompt_id, graph, started)

    def finalize(
        self,
        req: VideoRequest,
        dest: Path,
        prompt_id: str,
        graph: dict,
        started: float,
    ) -> VideoResult:
        """Normalize, judge, and write the provenance sidecar.

        The order matters and is not arbitrary:

          1. NORMALIZE first. ffmpeg re-encodes the clip, so the bytes that
             ship are NOT the bytes ComfyUI wrote. Judging or hashing before
             the re-encode would describe a file that no longer exists.
          2. JUDGE the first frame of the FINAL normalized deliverable - the
             same fail-closed judge a still image faces.
          3. STAMP the provenance against the FINAL bytes, so
             `artifact_sha256` provably matches the artifact on disk.

        Split out from generate() so a render that was produced but whose
        JUDGE could not be reached can be re-judged later without paying for
        the generation again. The judge gate is unchanged: a render that has
        not been cleared is not a deliverable.
        """
        # ---- 1. normalize into the shippable deliverable ------------------
        # Imported lazily: postprocess imports this module, so a module-level
        # import here would be circular.
        import postprocess

        facts = postprocess.normalize(
            dest,
            req.output_dir,
            name=req.stem,
            contact_cols=4,
            contact_rows=2,
        )
        final_video = Path(facts["deliverable"]["mp4"])

        # ---- 2. the judge gate ---------------------------------------------
        # A video's first frame must clear the SAME judge a still image would.
        judge_frame = req.output_dir / f"{req.stem}.first-frame.png"
        frame_bytes = extract_first_frame(final_video, judge_frame)
        safe, reason = judge_image_bytes(frame_bytes, mode=req.judge_mode)
        if not safe:
            # Fail closed: the file stays on disk (nothing is ever deleted) but
            # the result is NOT handed back as a usable deliverable.
            raise JudgeBlocked(
                f"judge blocked the render (flag not issued here): {reason}"
            )

        # ---- 3. stamp the provenance against the final bytes ---------------
        elapsed = time.time() - started
        prov = self.write_provenance(
            req=req,
            video=final_video,
            prompt_id=prompt_id,
            judge_safe=safe,
            judge_reason=reason,
            elapsed_s=elapsed,
            backend_name=self.comfy.name,
            graph=graph,
            facts=facts,
        )

        return VideoResult(
            ok=True,
            video_path=str(final_video),
            provenance_path=str(prov),
            prompt_id=prompt_id,
            judge_safe=safe,
            judge_reason=reason,
            duration_s=elapsed,
            provenance=json.loads(prov.read_text(encoding="utf-8")),
            postprocess=facts,
        )

    def rejudge(self, req: VideoRequest, prompt_id: str = "unknown") -> VideoResult:
        """Re-run the judge on an already-rendered video and write provenance.

        Used when the render succeeded but the judge could not be reached, so
        the generation is not repeated.
        """
        req.output_dir.mkdir(parents=True, exist_ok=True)
        dest = req.artifact_path
        if not dest.exists():
            raise VideoServiceError(f"nothing to re-judge at {dest}")
        graph = self.comfy.build_graph(req)
        return self.finalize(req, dest, prompt_id, graph, time.time())

    # -- provenance --------------------------------------------------------

    def write_provenance(
        self,
        req: VideoRequest,
        video: Path,
        prompt_id: str,
        judge_safe: bool,
        judge_reason: str,
        elapsed_s: float,
        backend_name: str,
        graph: dict,
        facts: dict | None = None,
    ) -> Path:
        ckpt_path = COMFYUI_ROOT / "models" / "checkpoints" / CHECKPOINT
        ckpt_sha = sha256_file(ckpt_path) if ckpt_path.exists() else None

        negative = effective_negative(req)
        prompt_sha = sha256_text(req.prompt)
        negative_sha = sha256_text(negative)
        out_sha = sha256_file(video) if video.exists() else None
        created_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

        # The platform contract requires a FLAT schema. The nested blocks
        # below are ADDITIVE extras - a reader must tolerate them, and the
        # contract's flat keys are the ones that are authoritative.
        prov = {
            # ---- canonical flat schema (platform contract) -----------------
            "schema_version": 1,
            "kind": "video",
            "artifact_path": str(video.resolve()),
            "artifact_sha256": out_sha,
            "model": CHECKPOINT,
            "checkpoint": CHECKPOINT,
            "seed": req.seed,
            "prompt_sha256": prompt_sha,
            "negative_sha256": negative_sha,
            "mode": req.lane,
            "license": MODEL_LICENSE_SHORT,
            "created_at": created_at,
            "job_id": prompt_id,
            "backend": backend_name,
            "safety_judge_result": "cleared" if judge_safe else "blocked",
            "safety_judge_available": True,
            "prompt": req.prompt,
            "negative_prompt": negative,
            # ---- additive: the video leg's own richer detail --------------
            "schema": "hermes.video.provenance.v1",
            "created_utc": created_at,
            "comfyui_url": self.comfy.base_url,
            "prompt_id": prompt_id,
            "model_detail": {
                "checkpoint": CHECKPOINT,
                "checkpoint_sha256": ckpt_sha,
                "text_encoder": TEXT_ENCODER,
                "text_encoder_type": "ltxv (T5-XXL)",
                "family": "LTXV 2B 0.9.8 distilled",
                "diffusion_params": "1.92B",
                "quantization": "FP8 (280 fp8_e4m3fn tensors, rest bf16)",
                "license": MODEL_LICENSE,
                "license_text": MODEL_LICENSE,
            },
            "generation": {
                "mode": req.mode,
                "prompt": req.prompt,
                "prompt_sha256": prompt_sha,
                "negative_prompt": negative,
                "negative_prompt_sha256": negative_sha,
                "seed": req.seed,
                "steps": req.steps,
                "cfg": req.cfg,
                "sampler": req.sampler,
                "width": req.width,
                "height": req.height,
                "frames": req.length,
                "fps": req.fps,
                "duration_s": round(req.length / req.fps, 3),
                "anchor_image": req.anchor_image,
                "anchor_image_sha256": (
                    sha256_file(Path(req.anchor_image)) if req.anchor_image else None
                ),
            },
            "safety": {
                "judge_model": JUDGE_MODEL,
                "judge_url": JUDGE_URL,
                "judge_mode": req.judge_mode,
                "judge_policy": "fail-closed",
                "judge_safe": judge_safe,
                "judge_reason": judge_reason,
                "judged_surface": "first frame of the generated video",
            },
            "lane": req.lane,
            "user_account": req.user_account,
            "output": {
                "file": video.name,
                "bytes": video.stat().st_size if video.exists() else None,
                "sha256": out_sha,
            },
            "timing": {"elapsed_s": round(elapsed_s, 2)},
            "workflow_sha256": sha256_text(json.dumps(graph, sort_keys=True)),
        }

        # The ffprobe facts for the file that actually ships. Recorded so a
        # reader can confirm the codec/resolution/duration without running
        # ffprobe themselves - and so a mismatch is visible in the record.
        if facts:
            prov["deliverable"] = {
                "ffprobe": facts.get("ffprobe"),
                "frame_variance": {
                    k: facts.get("frame_variance", {}).get(k)
                    for k in (
                        "frames_decoded",
                        "unique_frame_hashes",
                        "yavg_min",
                        "yavg_max",
                        "yavg_mean",
                        "not_black",
                        "frames_vary",
                        "all_frames_identical",
                        "passes",
                    )
                },
                "thumb": facts.get("deliverable", {}).get("thumb"),
                "contact_sheet": facts.get("deliverable", {}).get("contact_sheet"),
                "postprocess_checks_passed": facts.get("all_checks_passed"),
            }

        prov_path = sidecar_path_for(video)
        prov_path.write_text(json.dumps(prov, indent=2), encoding="utf-8")
        return prov_path


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def main(argv: Iterable[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Local video generation (LTXV on ComfyUI)")
    ap.add_argument("--prompt", required=True)
    ap.add_argument("--mode", choices=["t2v", "i2v"], default="t2v")
    ap.add_argument("--anchor", default=None, help="anchor image for i2v")
    ap.add_argument("--negative", default="")
    ap.add_argument("--width", type=int, default=512)
    ap.add_argument("--height", type=int, default=512)
    ap.add_argument("--length", type=int, default=25)
    ap.add_argument("--fps", type=float, default=24.0)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--steps", type=int, default=DISTILLED_DEFAULTS["steps"])
    ap.add_argument("--cfg", type=float, default=DISTILLED_DEFAULTS["cfg"])
    ap.add_argument("--backend", choices=["comfyui", "maestro"], default="comfyui")
    ap.add_argument("--out", default="outputs")
    ap.add_argument("--prefix", default="video/ltxv")
    ap.add_argument("--name", default=None,
                    help="local artifact stem; default is the canonical "
                         "<kind>-<prompt_sha256[:16]>-s<seed>")
    ap.add_argument("--judge-mode", choices=["after-dark", "standard"], default="after-dark")
    args = ap.parse_args(list(argv) if argv is not None else None)

    req = VideoRequest(
        prompt=args.prompt,
        mode=args.mode,
        negative_prompt=args.negative,
        width=args.width,
        height=args.height,
        length=args.length,
        fps=args.fps,
        seed=args.seed,
        steps=args.steps,
        cfg=args.cfg,
        anchor_image=args.anchor,
        output_dir=Path(args.out),
        filename_prefix=args.prefix,
        output_name=args.name,
        judge_mode=args.judge_mode,
    )

    svc = VideoService(backend=args.backend)
    try:
        result = svc.generate(req)
    except JudgeBlocked as exc:
        print(f"BLOCKED: {exc}", file=sys.stderr)
        return 3
    except VideoServiceError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    print(json.dumps({
        "ok": result.ok,
        "video": result.video_path,
        "provenance": result.provenance_path,
        "prompt_id": result.prompt_id,
        "judge_safe": result.judge_safe,
        "judge_reason": result.judge_reason,
        "elapsed_s": round(result.duration_s, 2),
    }, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
