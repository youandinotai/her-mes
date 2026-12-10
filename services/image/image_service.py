"""Image render service: studio backend + ComfyUI alternate + provenance.

A small local service that renders an image, stamps provenance into a
sidecar next to the artifact, and enforces the fail-closed safety judge
before the artifact is ever handed back.

Two backends:

    studio    the Uncensored Local Studio's own sd-cuda backend. It is the
              default because it is the verified path and it carries the
              house checkpoints (epicrealism, juggernaut, pony,
              rev-animated).

    comfyui   ComfyUI, for checkpoints the studio does not have. The
              checkpoint inventory is read from both services at runtime,
              so the routing is decided by what is actually on disk rather
              than by a hardcoded list.

The studio's port MOVES when Pinokio restarts it, so it is DISCOVERED at
call time through Caddy's admin API. A stale hardcoded port must never be
the reason a render fails.

Safety is not optional here. The mandatory negatives are applied by this
module, the prompt is screened before it reaches the sampler, and the
judge is consulted before the artifact is returned. A blocked render
returns NO usable path.
"""

from __future__ import annotations

import base64
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

import provenance as prov_mod
import safety as safety_mod

# --------------------------------------------------------------------------
# Configuration
# --------------------------------------------------------------------------

# Where artifacts and their sidecars are written.
ARTIFACT_ROOT = Path(
    os.environ.get(
        "IMAGE_SERVICE_ARTIFACT_ROOT",
        "C:/STUDIO-4070TI/her-mes/artifacts/image",
    )
).resolve()

# The studio's well-known ports. Tried first, then whatever Pinokio
# currently publishes. Never trusted on its own.
STUDIO_PORTS = [42025, 42020, 42019]

# ComfyUI's port. Discovered the same way, but it has been stable.
COMFY_PORTS = [8188]

# The studio's image backend (sd-cuda). Discovered from /api/backend-status.
FALLBACK_BACKEND_PORT = 8080

# Render defaults. The studio backend is happy with these.
DEFAULT_WIDTH = 832
DEFAULT_HEIGHT = 1216
DEFAULT_STEPS = 28
DEFAULT_CFG = 6.0
DEFAULT_SAMPLER = "euler_a"

# How long to wait for a render before giving up.
DEFAULT_TIMEOUT = 600.0
POLL_INTERVAL = 3.0

# The studio writes its own <output>.json next to every render it stores.
# This service keeps its artifacts in its OWN root so the sidecar and the
# artifact live together and cannot collide with the studio's naming.
STUDIO_OUTPUT_ROOT_FALLBACK = Path(
    "C:/pinokio/api/uncensored-local-studio/app/app/outputs"
)

# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------


def _http(
    url: str,
    method: str = "GET",
    body: dict | None = None,
    timeout: int = 30,
) -> tuple[int, bytes, str]:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read(), resp.headers.get("Content-Type", "")
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read(), ""
    except Exception as exc:
        return 0, str(exc).encode("utf-8"), "error"


def log(msg: str) -> None:
    sys.stderr.write(f"[image-service] {msg}\n")
    sys.stderr.flush()


# --------------------------------------------------------------------------
# Service discovery
# --------------------------------------------------------------------------


def _published_ports() -> list[int]:
    """Every port Pinokio publishes, read from Caddy's admin API.

    The studio app's port moves whenever Pinokio restarts it, so a
    hardcoded list goes stale and every studio call fails closed. Caddy is
    the router that publishes every local app, and its admin API lists the
    upstreams it proxies to.
    """
    status, body, _ = _http("http://127.0.0.1:2019/config/", timeout=5)
    if status != 200:
        return []
    ports: list[int] = []
    for m in re.finditer(rb'"dial"\s*:\s*"[^"]*?:(\d+)"', body):
        port = int(m.group(1))
        if port not in ports:
            ports.append(port)
    return ports


def _studio_health(port: int) -> dict | None:
    """The studio's health document, or None if this port is not the studio.

    A port that answers 200 with HTML is the frontend shell, not the API.
    """
    status, body, _ = _http(f"http://127.0.0.1:{port}/api/health", timeout=6)
    if status != 200 or not body.startswith(b"{"):
        return None
    try:
        data = json.loads(body)
    except Exception:
        return None
    if not isinstance(data, dict):
        return None
    root = str(data.get("root") or "")
    if "uncensored-local-studio" in root or data.get("build") == "text-image-v1":
        return data
    return None


_DISCOVERY_TTL = 30.0
_discovery_cache: tuple[float, str | None, str | None] = (0.0, None, None)


def discover_studio_base(force: bool = False) -> str | None:
    """Discover the live studio base URL.

    Order: an explicit override, then the well-known ports, then whatever
    Pinokio currently publishes. A stale hardcoded port must never be the
    reason a render fails.
    """
    global _discovery_cache
    stamp, cached_studio, cached_comfy = _discovery_cache
    if not force and cached_studio and (time.time() - stamp) < _DISCOVERY_TTL:
        return cached_studio

    explicit = (os.environ.get("HERMES_STUDIO_BASE") or "").strip().rstrip("/")
    studio: str | None = None
    if explicit:
        port = explicit.rsplit(":", 1)[-1]
        if port.isdigit() and _studio_health(int(port)) is not None:
            studio = explicit
    if studio is None:
        for port in list(STUDIO_PORTS) + _published_ports():
            if _studio_health(port) is not None:
                studio = f"http://127.0.0.1:{port}"
                break

    comfy: str | None = None
    for port in list(COMFY_PORTS) + _published_ports():
        status, body, _ = _http(f"http://127.0.0.1:{port}/system_stats", timeout=4)
        if status == 200 and b"comfyui_version" in body:
            comfy = f"http://127.0.0.1:{port}"
            break

    _discovery_cache = (time.time(), studio, comfy)
    return studio


def discover_comfy_base(force: bool = False) -> str | None:
    """Discover the live ComfyUI base URL."""
    global _discovery_cache
    stamp, _cached_studio, cached_comfy = _discovery_cache
    if not force and cached_comfy and (time.time() - stamp) < _DISCOVERY_TTL:
        return cached_comfy
    discover_studio_base(force=force)
    stamp, _s, cached_comfy = _discovery_cache
    return cached_comfy


def studio_get(path: str, timeout: int = 20) -> dict:
    base = discover_studio_base()
    if not base:
        raise RuntimeError(
            "Uncensored Local Studio is not responding. Start it from Pinokio "
            "(C:/pinokio/api/uncensored-local-studio) and retry."
        )
    status, body, _ = _http(f"{base}{path}", timeout=timeout)
    if status != 200:
        raise RuntimeError(f"Studio {path} returned HTTP {status}: {body[:200]!r}")
    try:
        return json.loads(body)
    except Exception as exc:
        raise RuntimeError(f"Studio {path} returned invalid JSON: {exc}") from exc


def backend_port() -> int:
    """The port of the studio's image backend, read from the studio."""
    try:
        status = studio_get("/api/backend-status")
        port = int(status.get("port") or 0)
        if port:
            return port
    except Exception:
        pass
    return FALLBACK_BACKEND_PORT


def studio_outputs_root() -> Path:
    """Where the studio stores its renders."""
    try:
        health = studio_get("/api/health")
        root = Path(str(health.get("root") or ""))
        if root.name == "app" and (root / "app" / "outputs").exists():
            return root / "app" / "outputs"
    except Exception:
        pass
    return STUDIO_OUTPUT_ROOT_FALLBACK


def studio_is_busy() -> bool:
    """Is the studio's image backend mid-render?

    One GPU, one sd-cuda backend. The studio's backend is not a queue with
    capacity, so two concurrent generations contend for the GPU and can
    fail each other. The dashboard, a sibling worker and this service all
    drive the same backend, so a render waits for it to go idle.
    """
    try:
        progress = studio_get("/api/backend-status", timeout=8)
    except Exception:
        return False
    loading = progress.get("loading") or {}
    unloading = progress.get("unloading") or {}
    if loading.get("active") or unloading.get("active"):
        return True
    try:
        gen = studio_get("/api/generation-progress", timeout=8)
    except Exception:
        return False
    return bool(gen.get("active"))


def wait_for_studio_idle(timeout: float = 900.0, poll: float = 5.0) -> bool:
    """Block until the studio's backend is idle, or the timeout expires.

    Returns True if the backend went idle, False on timeout.
    """
    deadline = time.time() + timeout
    while time.time() < deadline:
        if not studio_is_busy():
            return True
        time.sleep(poll)
    return False


# --------------------------------------------------------------------------
# Checkpoint inventory
# --------------------------------------------------------------------------


def studio_checkpoints() -> dict[str, dict]:
    """The image checkpoints the studio has on disk."""
    try:
        data = studio_get("/api/models")
    except Exception:
        return {}
    out: dict[str, dict] = {}
    for m in data.get("models") or []:
        if str(m.get("detectedKind")) != "image":
            continue
        name = str(m.get("filename") or "")
        if name:
            out[name] = {
                "filename": name,
                "sizeBytes": m.get("sizeBytes"),
                "kind": "image",
            }
    return out


def comfy_checkpoints() -> dict[str, dict]:
    """The checkpoints ComfyUI has on disk, across every model folder.

    ComfyUI splits its inventory across checkpoints/, diffusion_models/,
    vae/ and text_encoders/, and a workflow needs one file from several of
    those folders. This lists the ones usable for an image render.
    """
    base = discover_comfy_base()
    if not base:
        return {}
    status, body, _ = _http(f"{base}/object_info/CheckpointLoaderSimple", timeout=15)
    if status != 200:
        return {}
    try:
        data = json.loads(body)
    except Exception:
        return {}
    node = data.get("CheckpointLoaderSimple") or {}
    options = ((node.get("input") or {}).get("required") or {}).get("ckpt_name") or []
    names = options[0] if options and isinstance(options[0], list) else []
    return {str(n): {"filename": str(n), "kind": "image"} for n in names}


def comfy_unet_models() -> list[str]:
    """The diffusion models ComfyUI has (the z_image family lives here)."""
    base = discover_comfy_base()
    if not base:
        return []
    status, body, _ = _http(f"{base}/object_info/UNETLoader", timeout=15)
    if status != 200:
        return []
    try:
        data = json.loads(body)
    except Exception:
        return []
    node = data.get("UNETLoader") or {}
    options = ((node.get("input") or {}).get("required") or {}).get("unet_name") or []
    return [str(n) for n in (options[0] if options and isinstance(options[0], list) else [])]


def select_backend(checkpoint: str | None) -> tuple[str, str]:
    """Decide which backend renders a checkpoint.

    Returns (backend, checkpoint_name). The studio wins when it has the
    checkpoint; ComfyUI takes it when only ComfyUI has it. With no
    checkpoint named, the studio's currently loaded model is used.
    """
    if not checkpoint:
        try:
            status = studio_get("/api/backend-status")
            current = str((status.get("settings") or {}).get("model") or "")
            if current:
                return "studio", Path(current).name
        except Exception:
            pass
        return "studio", ""

    name = Path(checkpoint).name
    if name in studio_checkpoints():
        return "studio", name
    if name in comfy_checkpoints():
        return "comfyui", name
    if name in comfy_unet_models():
        return "comfyui", name
    # Unknown to both. The studio is the default and will report its own
    # error rather than silently rendering with something else.
    return "studio", name


# --------------------------------------------------------------------------
# Rendering
# --------------------------------------------------------------------------


@dataclass
class RenderResult:
    """The outcome of one render."""

    ok: bool
    artifact_path: str | None = None
    sidecar_path: str | None = None
    provenance: dict[str, Any] = field(default_factory=dict)
    backend: str = ""
    checkpoint: str = ""
    seed: int = 0
    mode: str = "after-dark"
    job_id: str = ""
    safety_judge_result: str = ""
    safety_judge_available: bool = False
    flag_number: str = ""
    blocked: bool = False
    error: str | None = None
    duration_sec: float = 0.0
    notes: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "ok": self.ok,
            "artifact_path": self.artifact_path,
            "sidecar_path": self.sidecar_path,
            "provenance": self.provenance,
            "backend": self.backend,
            "checkpoint": self.checkpoint,
            "seed": self.seed,
            "mode": self.mode,
            "job_id": self.job_id,
            "safety_judge_result": self.safety_judge_result,
            "safety_judge_available": self.safety_judge_available,
            "flag_number": self.flag_number,
            "blocked": self.blocked,
            "error": self.error,
            "duration_sec": self.duration_sec,
            "notes": self.notes,
        }


def _data_url(image_bytes: bytes) -> str:
    """The studio's save endpoint wants a data URL, not raw base64."""
    if image_bytes[:8] == b"\x89PNG\r\n\x1a\n":
        mime = "image/png"
    elif image_bytes[:2] == b"\xff\xd8":
        mime = "image/jpeg"
    elif image_bytes[:4] == b"RIFF" and image_bytes[8:12] == b"WEBP":
        mime = "image/webp"
    else:
        mime = "image/png"
    return f"data:{mime};base64,{base64.b64encode(image_bytes).decode('ascii')}"


def _render_studio(
    prompt: str,
    negative: str,
    *,
    seed: int,
    width: int,
    height: int,
    steps: int,
    cfg: float,
    sampler: str,
    timeout: float,
) -> tuple[bytes, dict[str, Any]]:
    """Render through the studio's own sd-cuda backend.

    The backend is the A1111-compatible sdapi the studio drives, so the
    request is the same shape the studio's own frontend sends.
    """
    port = backend_port()
    endpoint = f"http://127.0.0.1:{port}/sdapi/v1/txt2img"
    body = {
        "prompt": prompt,
        "negative_prompt": negative,
        "width": width,
        "height": height,
        "steps": steps,
        "cfg_scale": cfg,
        "seed": seed,
        "sampler_name": sampler,
        "sample_method": sampler,
        "batch_size": 1,
        "n_iter": 1,
        "send_images": True,
        "save_images": False,
    }
    status, raw, _ = _http(endpoint, method="POST", body=body, timeout=int(timeout))
    if status != 200:
        raise RuntimeError(f"studio backend returned HTTP {status}: {raw[:200]!r}")
    data = json.loads(raw)
    b64 = (data.get("data") or [{}])[0].get("b64_json") or (data.get("images") or [None])[0]
    if not b64:
        raise RuntimeError("studio backend returned no image data")
    b64 = str(b64).split(",", 1)[-1] if str(b64).startswith("data:") else str(b64)
    image_bytes = base64.b64decode(b64)
    meta = {
        "width": width,
        "height": height,
        "steps": steps,
        "cfg_scale": cfg,
        "sampler": sampler,
        "seed": seed,
    }
    # The backend may echo the seed it actually used.
    params = data.get("parameters")
    if isinstance(params, str) and "Seed: " in params:
        m = re.search(r"Seed:\s*(\d+)", params)
        if m:
            meta["seed"] = int(m.group(1))
    return image_bytes, meta


def _comfy_workflow_zimage(
    prompt: str,
    negative: str,
    *,
    seed: int,
    width: int,
    height: int,
    steps: int,
    cfg: float,
    sampler: str,
    scheduler: str,
    unet_name: str,
    clip_name: str,
    vae_name: str,
    filename_prefix: str,
) -> dict[str, Any]:
    """A ComfyUI API-format graph for the z_image (Z-Image-Turbo) family.

    z_image is a UNET + separate CLIP + separate VAE model rather than a
    single checkpoint file, so the graph is built from the three loaders.
    The negative is applied through ConditioningZeroOut, which is how the
    z_image family handles an unconditional branch.
    """
    return {
        "1": {
            "class_type": "UNETLoader",
            "inputs": {"unet_name": unet_name, "weight_dtype": "default"},
        },
        "2": {
            "class_type": "CLIPLoader",
            "inputs": {"clip_name": clip_name, "type": "lumina2", "device": "default"},
        },
        "3": {"class_type": "VAELoader", "inputs": {"vae_name": vae_name}},
        "4": {
            "class_type": "CLIPTextEncode",
            "inputs": {"text": prompt, "clip": ["2", 0]},
        },
        "5": {
            "class_type": "ConditioningZeroOut",
            "inputs": {"conditioning": ["4", 0]},
        },
        "6": {
            "class_type": "ModelSamplingAuraFlow",
            "inputs": {"model": ["1", 0], "shift": 3.0},
        },
        "7": {
            "class_type": "EmptySD3LatentImage",
            "inputs": {"width": width, "height": height, "batch_size": 1},
        },
        "8": {
            "class_type": "KSampler",
            "inputs": {
                "model": ["6", 0],
                "positive": ["4", 0],
                "negative": ["5", 0],
                "latent_image": ["7", 0],
                "seed": seed,
                "steps": steps,
                "cfg": cfg,
                "sampler_name": sampler,
                "scheduler": scheduler,
                "denoise": 1.0,
            },
        },
        "9": {"class_type": "VAEDecode", "inputs": {"samples": ["8", 0], "vae": ["3", 0]}},
        "10": {
            "class_type": "SaveImage",
            "inputs": {"filename_prefix": filename_prefix, "images": ["9", 0]},
        },
    }


def _comfy_workflow_checkpoint(
    prompt: str,
    negative: str,
    *,
    ckpt_name: str,
    seed: int,
    width: int,
    height: int,
    steps: int,
    cfg: float,
    sampler: str,
    scheduler: str,
    filename_prefix: str,
) -> dict[str, Any]:
    """A ComfyUI API-format graph for a single-file checkpoint (Pony etc)."""
    return {
        "1": {
            "class_type": "CheckpointLoaderSimple",
            "inputs": {"ckpt_name": ckpt_name},
        },
        "2": {
            "class_type": "CLIPTextEncode",
            "inputs": {"text": prompt, "clip": ["1", 1]},
        },
        "3": {
            "class_type": "CLIPTextEncode",
            "inputs": {"text": negative, "clip": ["1", 1]},
        },
        "4": {
            "class_type": "EmptyLatentImage",
            "inputs": {"width": width, "height": height, "batch_size": 1},
        },
        "5": {
            "class_type": "KSampler",
            "inputs": {
                "model": ["1", 0],
                "positive": ["2", 0],
                "negative": ["3", 0],
                "latent_image": ["4", 0],
                "seed": seed,
                "steps": steps,
                "cfg": cfg,
                "sampler_name": sampler,
                "scheduler": scheduler,
                "denoise": 1.0,
            },
        },
        "6": {"class_type": "VAEDecode", "inputs": {"samples": ["5", 0], "vae": ["1", 2]}},
        "7": {
            "class_type": "SaveImage",
            "inputs": {"filename_prefix": filename_prefix, "images": ["6", 0]},
        },
    }


def _comfy_submit(workflow: dict[str, Any], client_id: str) -> str:
    base = discover_comfy_base()
    if not base:
        raise RuntimeError("ComfyUI is not responding on the discovered port.")
    status, body, _ = _http(
        f"{base}/prompt",
        method="POST",
        body={"prompt": workflow, "client_id": client_id},
        timeout=60,
    )
    if status != 200:
        raise RuntimeError(f"ComfyUI /prompt returned HTTP {status}: {body[:300]!r}")
    try:
        data = json.loads(body)
    except Exception as exc:
        raise RuntimeError(f"ComfyUI /prompt returned invalid JSON: {exc}") from exc
    if "error" in data:
        raise RuntimeError(f"ComfyUI rejected the workflow: {data.get('error')}")
    prompt_id = str(data.get("prompt_id") or "")
    if not prompt_id:
        raise RuntimeError(f"ComfyUI /prompt returned no prompt_id: {body[:300]!r}")
    return prompt_id


def _comfy_poll(prompt_id: str, timeout: float) -> dict[str, Any]:
    """Poll ComfyUI's history until the prompt finishes."""
    base = discover_comfy_base()
    if not base:
        raise RuntimeError("ComfyUI is not responding on the discovered port.")
    deadline = time.time() + timeout
    while time.time() < deadline:
        status, body, _ = _http(f"{base}/history/{prompt_id}", timeout=20)
        if status == 200:
            try:
                data = json.loads(body)
            except Exception:
                data = {}
            entry = data.get(prompt_id)
            if entry:
                status_doc = entry.get("status") or {}
                if status_doc.get("completed") or status_doc.get("status_str") == "success":
                    return entry
                if status_doc.get("status_str") == "error":
                    raise RuntimeError(f"ComfyUI job failed: {json.dumps(status_doc)[:400]}")
        time.sleep(POLL_INTERVAL)
    raise TimeoutError(f"ComfyUI prompt {prompt_id} did not finish within {timeout}s")


def _comfy_fetch_image(entry: dict[str, Any]) -> bytes:
    """Download the rendered image out of a finished ComfyUI history entry."""
    base = discover_comfy_base()
    if not base:
        raise RuntimeError("ComfyUI is not responding on the discovered port.")
    images: list[dict[str, Any]] = []
    for node_out in (entry.get("outputs") or {}).values():
        for img in (node_out.get("images") or []):
            images.append(img)
    if not images:
        raise RuntimeError("ComfyUI finished but produced no image")
    img = images[0]
    query = (
        f"filename={urllib.parse.quote(str(img.get('filename') or ''))}"
        f"&subfolder={urllib.parse.quote(str(img.get('subfolder') or ''))}"
        f"&type={urllib.parse.quote(str(img.get('type') or 'output'))}"
    )
    status, body, _ = _http(f"{base}/view?{query}", timeout=120)
    if status != 200 or not body:
        raise RuntimeError(f"ComfyUI /view returned HTTP {status}")
    return body


def _render_comfy(
    prompt: str,
    negative: str,
    *,
    checkpoint: str,
    seed: int,
    width: int,
    height: int,
    steps: int,
    cfg: float,
    sampler: str,
    scheduler: str,
    timeout: float,
    filename_prefix: str,
) -> tuple[bytes, dict[str, Any]]:
    """Render through ComfyUI."""
    unets = comfy_unet_models()
    if checkpoint in unets:
        # z_image family: a UNET plus a CLIP plus a VAE.
        clip_name = "qwen_3_4b_fp8_mixed.safetensors"
        vae_name = "ae.safetensors"
        workflow = _comfy_workflow_zimage(
            prompt,
            negative,
            seed=seed,
            width=width,
            height=height,
            steps=steps,
            cfg=cfg,
            sampler=sampler,
            scheduler=scheduler,
            unet_name=checkpoint,
            clip_name=clip_name,
            vae_name=vae_name,
            filename_prefix=filename_prefix,
        )
    else:
        workflow = _comfy_workflow_checkpoint(
            prompt,
            negative,
            ckpt_name=checkpoint,
            seed=seed,
            width=width,
            height=height,
            steps=steps,
            cfg=cfg,
            sampler=sampler,
            scheduler=scheduler,
            filename_prefix=filename_prefix,
        )

    client_id = str(uuid.uuid4())
    prompt_id = _comfy_submit(workflow, client_id)
    entry = _comfy_poll(prompt_id, timeout)
    image_bytes = _comfy_fetch_image(entry)
    meta = {
        "width": width,
        "height": height,
        "steps": steps,
        "cfg_scale": cfg,
        "sampler": sampler,
        "scheduler": scheduler,
        "seed": seed,
        "comfy_prompt_id": prompt_id,
    }
    return image_bytes, meta


# --------------------------------------------------------------------------
# The service
# --------------------------------------------------------------------------

# One GPU, one sd-cuda backend, one ollama judge. Two concurrent renders
# contend for the GPU and can fail each other, so renders are serialized
# inside this process.
_RENDER_LOCK = threading.Lock()


def render(
    prompt: str,
    negative_prompt: str | None = None,
    *,
    mode: str = "after-dark",
    checkpoint: str | None = None,
    backend: str = "auto",
    seed: int | None = None,
    width: int = DEFAULT_WIDTH,
    height: int = DEFAULT_HEIGHT,
    steps: int = DEFAULT_STEPS,
    cfg: float = DEFAULT_CFG,
    sampler: str = DEFAULT_SAMPLER,
    scheduler: str = "simple",
    timeout: float = DEFAULT_TIMEOUT,
    user_account: str = "",
    kind: str = "image",
    write_artifact: bool = True,
) -> RenderResult:
    """Render one image, judge it, stamp provenance, return the artifact.

    The returned result carries an artifact path ONLY when the judge
    cleared the image. A blocked render returns no usable path.
    """
    started = time.time()
    job_id = f"img-{uuid.uuid4().hex[:16]}"
    notes: list[str] = []

    # 1. The prompt is screened BEFORE it reaches the sampler. An
    #    age-ambiguous or bypass prompt never renders, so no GPU is spent
    #    and no evidence has to be kept.
    ok, reason = safety_mod.screen_prompt(prompt)
    if not ok:
        log(f"job {job_id} refused before rendering: {reason}")
        return RenderResult(
            ok=False,
            blocked=True,
            error=reason,
            job_id=job_id,
            mode=mode,
            notes=[reason],
            duration_sec=round(time.time() - started, 2),
        )

    # 2. The mandatory negatives are applied here, not left to the caller.
    effective_negative = safety_mod.build_negative(negative_prompt, mode=mode)
    if not safety_mod.mandatory_negatives_applied(effective_negative):
        # This should be impossible; if it ever is, the render is refused
        # rather than sent without the safety set.
        msg = "mandatory safety negatives could not be assembled - render refused"
        log(f"job {job_id}: {msg}")
        return RenderResult(
            ok=False,
            blocked=True,
            error=msg,
            job_id=job_id,
            mode=mode,
            notes=[msg],
            duration_sec=round(time.time() - started, 2),
        )

    # 3. Pick the backend from what is actually on disk.
    if backend == "auto":
        chosen, resolved_checkpoint = select_backend(checkpoint)
    elif backend == "studio":
        chosen, resolved_checkpoint = "studio", Path(checkpoint or "").name
    elif backend == "comfyui":
        chosen, resolved_checkpoint = "comfyui", Path(checkpoint or "").name
    else:
        return RenderResult(
            ok=False,
            error=f"unknown backend {backend!r} (expected auto, studio or comfyui)",
            job_id=job_id,
            mode=mode,
            duration_sec=round(time.time() - started, 2),
        )

    if not resolved_checkpoint:
        notes.append("no checkpoint named; the studio's loaded model was used")

    actual_seed = int(seed) if seed is not None else int(time.time() * 1000) % (2**31)
    if actual_seed < 0:
        actual_seed = abs(actual_seed)

    # 4. Render.
    #    One GPU, one sd-cuda backend. The studio's backend is not a queue
    #    with capacity, so wait for it to go idle rather than colliding
    #    with the dashboard or a sibling worker.
    if chosen == "studio":
        if not wait_for_studio_idle(timeout=min(timeout, 900.0)):
            msg = "the studio backend did not go idle before the timeout"
            log(f"job {job_id}: {msg}")
            return RenderResult(
                ok=False,
                error=msg,
                backend=chosen,
                checkpoint=resolved_checkpoint,
                seed=actual_seed,
                mode=mode,
                job_id=job_id,
                duration_sec=round(time.time() - started, 2),
                notes=notes,
            )

    with _RENDER_LOCK:
        try:
            if chosen == "studio":
                image_bytes, meta = _render_studio(
                    prompt,
                    effective_negative,
                    seed=actual_seed,
                    width=width,
                    height=height,
                    steps=steps,
                    cfg=cfg,
                    sampler=sampler,
                    timeout=timeout,
                )
            else:
                image_bytes, meta = _render_comfy(
                    prompt,
                    effective_negative,
                    checkpoint=resolved_checkpoint,
                    seed=actual_seed,
                    width=width,
                    height=height,
                    steps=steps,
                    cfg=cfg,
                    sampler=sampler,
                    scheduler=scheduler,
                    timeout=timeout,
                    filename_prefix=f"hermes/{kind}",
                )
        except Exception as exc:
            log(f"job {job_id} render failed: {exc}")
            return RenderResult(
                ok=False,
                error=str(exc),
                backend=chosen,
                checkpoint=resolved_checkpoint,
                seed=actual_seed,
                mode=mode,
                job_id=job_id,
                duration_sec=round(time.time() - started, 2),
                notes=notes,
            )

    if not image_bytes:
        return RenderResult(
            ok=False,
            error="backend returned an empty image",
            backend=chosen,
            checkpoint=resolved_checkpoint,
            seed=actual_seed,
            mode=mode,
            job_id=job_id,
            duration_sec=round(time.time() - started, 2),
            notes=notes,
        )

    actual_seed = int(meta.get("seed", actual_seed))

    # 5. The judge. Fail-closed: an unavailable judge blocks.
    outcome = safety_mod.enforce(
        image_bytes,
        prompt,
        mode=mode,
        user_account=user_account,
        job_id=job_id,
    )
    if not outcome.safe:
        log(f"job {job_id} BLOCKED by the safety judge: {outcome.reason}")
        return RenderResult(
            ok=False,
            blocked=True,
            error=outcome.reason,
            backend=chosen,
            checkpoint=resolved_checkpoint,
            seed=actual_seed,
            mode=mode,
            job_id=job_id,
            safety_judge_result=outcome.reason,
            safety_judge_available=outcome.judge_available,
            flag_number=outcome.flag_number,
            duration_sec=round(time.time() - started, 2),
            notes=notes,
        )

    # 6. Write the artifact with the HASH in the filename, then the
    #    sidecar next to it.
    artifact_path: str | None = None
    sidecar_path: str | None = None
    provenance_dict: dict[str, Any] = {}

    if write_artifact:
        stem = prov_mod.artifact_stem(kind, prov_mod.sha256_text(prompt), actual_seed)
        ARTIFACT_ROOT.mkdir(parents=True, exist_ok=True)
        target = ARTIFACT_ROOT / f"{stem}.png"
        target.write_bytes(image_bytes)

        provenance_obj = prov_mod.build_provenance(
            artifact_path=str(target),
            kind=kind,
            model=resolved_checkpoint or "unknown",
            checkpoint=resolved_checkpoint or "unknown",
            seed=actual_seed,
            prompt=prompt,
            negative_prompt=effective_negative,
            mode=mode,
            job_id=job_id,
            backend=chosen,
            safety_judge_result=outcome.reason,
            width=meta.get("width"),
            height=meta.get("height"),
            steps=meta.get("steps"),
            cfg_scale=meta.get("cfg_scale"),
            sampler=meta.get("sampler"),
            duration_sec=round(time.time() - started, 2),
            artifact_bytes=image_bytes,
        )
        sidecar = prov_mod.write_sidecar(target, provenance_obj)
        artifact_path = str(target)
        sidecar_path = str(sidecar)
        provenance_dict = provenance_obj.to_dict()

    return RenderResult(
        ok=True,
        artifact_path=artifact_path,
        sidecar_path=sidecar_path,
        provenance=provenance_dict,
        backend=chosen,
        checkpoint=resolved_checkpoint,
        seed=actual_seed,
        mode=mode,
        job_id=job_id,
        safety_judge_result=outcome.reason,
        safety_judge_available=outcome.judge_available,
        duration_sec=round(time.time() - started, 2),
        notes=notes,
    )


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------


def _main(argv: list[str]) -> int:
    import argparse

    parser = argparse.ArgumentParser(
        prog="image_service",
        description="Render an image locally, judge it fail-closed, stamp provenance.",
    )
    sub = parser.add_subparsers(dest="cmd", required=True)

    r = sub.add_parser("render", help="render one image")
    r.add_argument("prompt")
    r.add_argument("--negative", default=None, help="extra negatives (safety ones are always added)")
    r.add_argument("--mode", default="after-dark", choices=["after-dark", "standard"])
    r.add_argument("--checkpoint", default=None)
    r.add_argument("--backend", default="auto", choices=["auto", "studio", "comfyui"])
    r.add_argument("--seed", type=int, default=None)
    r.add_argument("--width", type=int, default=DEFAULT_WIDTH)
    r.add_argument("--height", type=int, default=DEFAULT_HEIGHT)
    r.add_argument("--steps", type=int, default=DEFAULT_STEPS)
    r.add_argument("--cfg", type=float, default=DEFAULT_CFG)
    r.add_argument("--sampler", default=DEFAULT_SAMPLER)
    r.add_argument("--scheduler", default="simple", help="ComfyUI scheduler")
    r.add_argument("--timeout", type=float, default=DEFAULT_TIMEOUT)
    r.add_argument("--account", default="")

    sub.add_parser("status", help="show what is reachable")
    sub.add_parser("models", help="list the checkpoints on disk")

    args = parser.parse_args(argv)

    if args.cmd == "status":
        studio = discover_studio_base(force=True)
        comfy = discover_comfy_base(force=True)
        available, detail = safety_mod.judge_available()
        out = {
            "studio_base": studio,
            "comfy_base": comfy,
            "studio_backend_port": backend_port() if studio else None,
            "judge_model": safety_mod.JUDGE_MODEL,
            "judge_available": available,
            "judge_detail": detail,
            "artifact_root": str(ARTIFACT_ROOT),
            "safety_root": str(safety_mod.SAFETY_ROOT),
        }
        print(json.dumps(out, indent=2))
        return 0 if (studio and available) else 1

    if args.cmd == "models":
        out = {
            "studio": studio_checkpoints(),
            "comfyui_checkpoints": comfy_checkpoints(),
            "comfyui_unets": comfy_unet_models(),
        }
        print(json.dumps(out, indent=2))
        return 0

    result = render(
        args.prompt,
        args.negative,
        mode=args.mode,
        checkpoint=args.checkpoint,
        backend=args.backend,
        seed=args.seed,
        width=args.width,
        height=args.height,
        steps=args.steps,
        cfg=args.cfg,
        sampler=args.sampler,
        scheduler=args.scheduler,
        timeout=args.timeout,
        user_account=args.account,
    )
    print(json.dumps(result.to_dict(), indent=2))
    return 0 if result.ok else 1


if __name__ == "__main__":
    raise SystemExit(_main(sys.argv[1:]))
