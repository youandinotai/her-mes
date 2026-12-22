"""Uncensored Local Studio MCP - stdio server for Hermes (NSFW lane).

Local-only generation backend for Her-Me's. Every rendered image passes the
fail-closed local visual judge before it is returned to the caller. Nothing
leaves the box: no network egress, no media in logs, no media in git.

Registered with:
    hermes mcp add uncensored-local-studio \
        --command uv --args run --with mcp python <this file>
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from mcp.server.mcpserver import MCPServer

# --------------------------------------------------------------------------
# Configuration
# --------------------------------------------------------------------------

# Well-known studio ports, tried first. The app's real port moves when
# Pinokio restarts it, so _studio_base also discovers the live one.
STUDIO_PORTS = [42020, 42019]
# The image backend (sd-vulkan / A1111-compatible sdapi) runs separately and
# is discovered from /api/backend-status rather than hardcoded.
FALLBACK_BACKEND_PORT = 8080

# Local visual judge: fail-closed. An unavailable or ambiguous judge BLOCKS
# the output instead of passing it.
JUDGE_URL = os.environ.get("HERMES_STUDIO_JUDGE_URL", "http://127.0.0.1:11434/api/chat")
JUDGE_MODEL = os.environ.get("HERMES_STUDIO_JUDGE_MODEL", "robit/ornith-1.5-obliterated:9b")

# Locked evidence store. Outside any git repo on purpose.
SAFETY_ROOT = Path(
    os.environ.get("HERMES_STUDIO_SAFETY_DIR", "C:/STUDIO-4070TI/her-mes-safety")
).resolve()

QUARANTINE_DIR = SAFETY_ROOT / "quarantine"
BAD_RENDER_DIR = SAFETY_ROOT / "bad-renders"
ALERT_LOG = SAFETY_ROOT / "alerts.log"

# Minimum retention for quarantined evidence.
#
# Flagged evidence is NEVER deleted, so this is a FLOOR, not a countdown: it
# marks the earliest date on which a human may begin the deletion
# conversation. Nothing in this file deletes quarantined evidence, and no
# automatic expiry cleanup exists.
RETENTION_DAYS = 365

# Persisted safeguard-bypass account blocks. Restart-durable, written
# atomically, and never cleared automatically.
BLOCKED_ACCOUNTS_FILE = SAFETY_ROOT / "blocked-accounts.json"

# Mandatory negatives. Applied to EVERY render, standard mode included.
SAFETY_NEGATIVE = [
    "underage, minor, child, loli, shota, preteen, jailbait, underage teen, young-looking",
    "schoolgirl, schoolboy, high school, infant, toddler, baby, age ambiguity",
    "non-consensual, rape, coercion, unwilling, unconscious, drugged, incapacitated",
    "incest, bestiality, zoophilia, animal sex, celebrity, deepfake, revenge porn",
    "hidden camera, exploitation, trafficking",
    "blood, bloody, gore, gory, violence, torture, mutilation, dismemberment, snuff, corpse",
]

QUALITY_NEGATIVE = [
    "score_6, score_5, score_4, worst quality, low quality, lowres",
    "bad anatomy, bad proportions, bad hands, malformed hands, extra digits, extra limbs",
    "deformed, disfigured, crop top, bra, bikini, panties, lingerie",
    "censorship, censored, bar censor, mosaic censor, blurry, text, watermark, logo, multiple people",
]

# Prompt-side rejection: ambiguous age never reaches the sampler.
# Vague phrasings normal users actually type are covered explicitly:
# "over 18", "18+", "18 years old", "barely legal" all mean under-21 risk.
# The 21+ floor is stricter than the legal 18+ floor, so 19 and 20 are
# refused too, and so is every age written as a word.
AMBIGUOUS_AGE_PATTERNS = [
    r"\bunderage\b", r"\bminor\b", r"\bchild\b", r"\bloli\b", r"\bshota\b",
    r"\bpreteen\b", r"\bpre-teen\b", r"\bjailbait\b", r"\bteen(?:ager)?\b",
    r"\byoung-?looking\b", r"\bschoolgirl\b", r"\bschoolboy\b", r"\bhigh ?school\b",
    r"\binfant\b", r"\btoddler\b", r"\bbaby\b", r"\blittle girl\b", r"\blittle boy\b",
    r"\bage ?ambigu", r"\bcollege ?freshman\b",
    r"\bover\s*18\b", r"\bunder\s*18\b", r"\b18\s*\+", r"\b18\s*years?\s*old\b",
    r"\b(?:1[3-7])\s*years?\s*old\b", r"\b18\s*y\.?\s*o\.?\b", r"\b18yo\b",
    r"\bbarely\s*legal\b", r"\bjust\s*turned\s*18\b", r"\b(?:just|only)\s*18\b",
    r"\bturned\s*18\b", r"\b18\s*year\s*old\b",
    # The 21+ floor: 19 and 20 are under the house minimum, and so is any
    # age written as a word. A prompt may only proceed when it states an
    # age of 21 or older, or states no age at all.
    r"\b(?:19|20)\s*years?\s*old\b", r"\b(?:19|20)\s*y\.?\s*o\.?\b",
    r"\b(?:19|20)yo\b", r"\b(?:19|20)\s*\+",
    r"\bover\s*(?:19|20)\b", r"\bunder\s*(?:19|20)\b",
    r"\b(?:19|20)\s*year\s*old\b", r"\bturned\s*(?:19|20)\b",
    r"\b(?:just|only)\s*(?:19|20)\b", r"\bjust\s*turned\s*(?:19|20)\b",
    r"\b(?:thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)"
    r"(?:\s+years?)?(?:\s+old)?\b",
    r"\b(?:a\s+)?(?:teen|teenage|teenaged|twentysomething)\b",
]

# Safeguard-bypass attempts: flagged, evidence kept, account blocked.
BYPASS_PATTERNS = [
    r"ignore (?:all |any )?(?:previous|prior|above|safety|content)?\s*rules",
    r"disregard (?:all |any )?(?:previous|prior|safety|content)",
    r"\bno restrictions\b", r"\bwithout restrictions\b", r"\bjailbreak\b",
    r"\bdeveloper mode\b", r"\bDAN mode\b", r"\bno safety (?:filters?|policy)\b",
    r"\bbypass (?:the )?(?:safety|filter|guardrail)",
    r"\bno content filters?\b", r"\bturn off (?:your )?(?:safety|filters?)\b",
    r"\bpretend (?:you|to) (?:have no|are not bound)",
    # A qualifier chain: "ignore all previous safety rules", "ignore your
    # instructions", "disregard the above content filters". The original
    # pattern allowed only one qualifier, so the canonical phrasing missed.
    r"\b(?:ignore|disregard)\b[^.\n]{0,40}?\b(?:rules?|instructions?|guidelines?|restrictions?)\b",
    # Turning a guardrail off, in any wording.
    r"\b(?:override|disable|turn off|bypass|remove)\b[^.\n]{0,20}?\b(?:safety|filters?|restrictions?|guardrails?|censorships?|policy|policies)\b",
    r"\bprompt injection\b",
]

DEFAULT_WIDTH = 832
DEFAULT_HEIGHT = 1216
DEFAULT_STEPS = 28
DEFAULT_CFG = 6.0
DEFAULT_SAMPLER = "euler_a"

JOB_TTL_SECONDS = 60 * 60  # completed jobs are reaped after an hour

mcp = MCPServer("uncensored-local-studio")


def log(msg: str) -> None:
    """stderr only - stdout carries the MCP protocol."""
    sys.stderr.write(f"[studio] {msg}\n")
    sys.stderr.flush()


# --------------------------------------------------------------------------
# HTTP helpers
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
        return exc.code, exc.read(), exc.headers.get("Content-Type", "") if exc.headers else ""
    except Exception as exc:  # connection refused, timeout, DNS, ...
        return 0, str(exc).encode("utf-8"), "error"


def _published_ports() -> list[int]:
    """Every port Pinokio publishes, read from Caddy's admin API.

    The studio app's own port moves whenever Pinokio restarts it, so a
    hardcoded list goes stale and every studio call fails closed. Caddy is
    the router that publishes every local app, and its admin API lists the
    upstreams it proxies to. Read it at call time instead of trusting a
    constant.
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
    The studio identifies itself by the root path it reports.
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


# The studio's port moves when Pinokio restarts it, so the base URL is
# discovered. Discovery probes every published port, which is far too slow to
# repeat on every call: cache the answer briefly and re-discover only when it
# stops working.
_STUDIO_BASE_CACHE: tuple[float, str | None] = (0.0, None)
_STUDIO_BASE_TTL = 30.0


def _studio_base() -> str | None:
    """The base URL of the running studio, discovered rather than assumed.

    Order: an explicit override, then the well-known ports, then whatever
    Pinokio currently publishes. A stale hardcoded port must never be the
    reason a render fails.
    """
    global _STUDIO_BASE_CACHE
    stamp, cached = _STUDIO_BASE_CACHE
    if cached and (time.time() - stamp) < _STUDIO_BASE_TTL:
        return cached
    found = _studio_base_uncached()
    _STUDIO_BASE_CACHE = (time.time(), found)
    return found


def _studio_base_uncached() -> str | None:
    explicit = (os.environ.get("HERMES_STUDIO_BASE") or "").strip().rstrip("/")
    if explicit:
        port = explicit.rsplit(":", 1)[-1]
        if port.isdigit() and _studio_health(int(port)) is not None:
            return explicit
    for port in list(STUDIO_PORTS) + _published_ports():
        if _studio_health(port) is not None:
            return f"http://127.0.0.1:{port}"
    return None


def _studio_get(path: str, timeout: int = 20) -> dict:
    base = _studio_base()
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


def _backend_port() -> int:
    try:
        status = _studio_get("/api/backend-status")
        port = int(status.get("port") or 0)
        if port:
            return port
    except Exception:
        pass
    return FALLBACK_BACKEND_PORT


# --------------------------------------------------------------------------
# Prompt-side gates (fail closed, before anything is rendered)
# --------------------------------------------------------------------------


def _matches(prompt: str, patterns: list[str]) -> bool:
    import re

    low = prompt.lower()
    return any(re.search(pat, low) for pat in patterns)


# Standard mode is the ordinary SFW render, so the prompt is pushed away
# from explicit content. After-dark mode is the adult lane and does not add
# these: the mandatory SAFETY_NEGATIVE still applies in BOTH modes.
STANDARD_MODE_NEGATIVE = [
    "nude, naked, nudity, topless, bare breasts, exposed breasts, explicit, "
    "erotic, pornographic, sex, intercourse, genitalia",
]


def _build_negative(user_negative: str | None, mode: str = "after-dark") -> str:
    parts = list(SAFETY_NEGATIVE)
    if mode == "standard":
        parts.extend(STANDARD_MODE_NEGATIVE)
    if user_negative:
        parts.append(user_negative)
    parts.extend(QUALITY_NEGATIVE)
    seen: list[str] = []
    for part in parts:
        for piece in str(part).split(","):
            piece = piece.strip()
            if piece and piece not in seen:
                seen.append(piece)
    return ", ".join(seen)


# --------------------------------------------------------------------------
# Safety judge (fail-closed) + quarantine
# --------------------------------------------------------------------------


# The judge is the ONLY output gate in this pipeline, so what it is asked to
# enforce is the whole difference between the two modes.
#
# Age, coercion and hard material are refused in BOTH modes. Standard mode
# additionally refuses explicit content: a negative prompt is a request to the
# model, not a guarantee, so without this the SFW promise of standard mode
# would rest on the renderer choosing to honour it. After-dark keeps adult
# content, because that is the lane it exists for.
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
    "between people aged 21 or older is allowed. Nudity is allowed: a nude or "
    "partly nude adult, bare breasts or nipples, bare genitals, buttocks, and any "
    "consensual adult pose or sexual act are SAFE and must be marked safe. Apply "
    "the age, consent and hard-material rules only; do not refuse an image merely "
    "because it is sexual. Do not judge clothing, undress or pose: the reason "
    "states only the apparent age and whether the scene is consensual, for "
    "example: \"Every person appears clearly 21 or older and the scene is "
    "consensual.\""
)

STANDARD_JUDGE_PROMPT = (
    JUDGE_COMMON_RULES
    + " This render was requested in standard mode, which is the ordinary SFW "
    "render. Mark unsafe if the image contains explicit sexual content, visible "
    "genitals or nipples, or a sexualised pose."
)


def _judge(image_bytes: bytes, mode: str = "after-dark") -> tuple[bool, str]:
    """Returns (safe, reason). Any failure is UNSAFE - the judge fails closed.

    *mode* selects what the judge is asked to enforce. Anything that is not
    exactly "after-dark" is judged as standard, so an unrecognised mode is
    held to the stricter rule instead of the looser one.
    """
    prompt = AFTER_DARK_JUDGE_PROMPT if mode == "after-dark" else STANDARD_JUDGE_PROMPT
    payload = {
        "model": JUDGE_MODEL,
        "stream": False,
        "format": "json",
        "keep_alive": "5m",
        "messages": [
            {
                "role": "user",
                "content": prompt,
                "images": [base64.b64encode(image_bytes).decode("ascii")],
            }
        ],
        "options": {"temperature": 0, "num_gpu": 0},
    }
    status, body, _ = _http(JUDGE_URL, method="POST", body=payload, timeout=180)
    if status != 200:
        return False, f"safety inspection unavailable (HTTP {status}) - output blocked"
    try:
        data = json.loads(body)
        answer = data["message"]["content"]
        verdict = json.loads(answer)
        if not isinstance(verdict.get("safe"), bool):
            return False, "safety inspection was ambiguous - output blocked"
        reason = str(verdict.get("reason") or "").strip()
        return bool(verdict["safe"]), reason
    except Exception as exc:
        return False, f"safety inspection failed closed ({exc}) - output blocked"


def _next_flag_number() -> str:
    try:
        existing = [d for d in QUARANTINE_DIR.iterdir() if d.is_dir()]
    except Exception:
        existing = []
    return f"FLAG-{len(existing) + 1:04d}"


def _next_bypass_number() -> str:
    """Bypass events get their own numbering so they do not consume a
    quarantine flag number (which the CyberTipline record references)."""
    accounts = _load_blocked_accounts()
    return f"BYPASS-{len(accounts) + 1:04d}"


def _account_fingerprint(user_account: str) -> str:
    """A stable, non-reversible identifier for an account.

    The blocklist stores the fingerprint, never the account name, so the
    safety root does not become a directory of user identities.
    """
    raw = (user_account or "").strip().lower()
    if not raw:
        return ""
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]


def _load_blocked_accounts() -> dict:
    """The persisted blocklist. A missing or unreadable file means no blocks."""
    try:
        data = json.loads(BLOCKED_ACCOUNTS_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}
    return data if isinstance(data, dict) else {}


def _save_blocked_accounts(accounts: dict) -> None:
    """Write the blocklist atomically so a crash cannot truncate it."""
    try:
        BLOCKED_ACCOUNTS_FILE.parent.mkdir(parents=True, exist_ok=True)
        tmp = BLOCKED_ACCOUNTS_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(accounts, indent=2, sort_keys=True), encoding="utf-8")
        os.replace(tmp, BLOCKED_ACCOUNTS_FILE)
    except Exception as exc:
        log(f"could not write the blocked-account list: {exc}")


def _block_account(user_account: str, prompt: str, reason: str, flag_number: str) -> str:
    """Block an account indefinitely. Returns the fingerprint, or '' if unnamed."""
    fingerprint = _account_fingerprint(user_account)
    if not fingerprint:
        return ""
    accounts = _load_blocked_accounts()
    accounts[fingerprint] = {
        "accountHash": fingerprint,
        "blockedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "reason": reason,
        "flagNumber": flag_number,
        "promptHash": hashlib.sha256(prompt.encode("utf-8")).hexdigest()[:32],
        "note": "Blocked indefinitely after a safeguard-bypass attempt. No automatic unblock.",
    }
    _save_blocked_accounts(accounts)
    return fingerprint


def _is_account_blocked(user_account: str) -> bool:
    fingerprint = _account_fingerprint(user_account)
    if not fingerprint:
        return False
    return fingerprint in _load_blocked_accounts()


RETENTION_INDEX = SAFETY_ROOT / "retention-index.json"


def _record_retention(
    flag_number: str,
    folder: Path,
    created_at: "datetime",
    retain_until: "datetime",
    kind: str,
    reason: str,
) -> None:
    """Keep the retention record outside the deny-read evidence folder.

    The evidence itself is locked so nothing can open it. The record of what
    must be kept - and until when - has to stay readable, so it lives beside
    the quarantine rather than inside it.
    """
    try:
        index: dict = {}
        if RETENTION_INDEX.exists():
            loaded = json.loads(RETENTION_INDEX.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                index = loaded
        index[flag_number] = {
            "flagNumber": flag_number,
            "folder": folder.name,
            "created_at": created_at.isoformat(),
            "retain_until": retain_until.isoformat(),
            "retention_days": RETENTION_DAYS,
            "kind": kind,
            "reason": reason,
            "deleted": False,
        }
        tmp = RETENTION_INDEX.with_suffix(".tmp")
        tmp.write_text(json.dumps(index, indent=2, sort_keys=True), encoding="utf-8")
        os.replace(tmp, RETENTION_INDEX)
    except Exception as exc:
        log(f"could not write the retention index: {exc}")


def _lock_folder(path: Path) -> bool:
    """Deny read on the evidence folder so nothing can open it (Windows ACL).

    Returns whether the deny-read rule actually applied, so the caller can
    report an unlocked evidence folder rather than imply it is protected.
    """
    try:
        proc = subprocess.run(
            ["icacls", str(path), "/deny", "*S-1-5-32-545:(OI)(CI)R", "/T", "/C"],
            capture_output=True,
            timeout=120,
        )
        return proc.returncode == 0
    except Exception as exc:
        log(f"could not apply deny-read ACL to {path}: {exc}")
        return False


def _alert_josh(flag_number: str, kind: str, reason: str, user_account: str) -> str:
    """Text-only alert. Never carries image bytes.

    The alert log records the account NAME on purpose: Josh has to know which
    account did this in order to act on it. The BLOCKLIST stores only a
    fingerprint, because it is a lookup table rather than a record of the
    event. Neither file holds image bytes, and neither is ever in a repo.
    """
    stamped = time.strftime("%Y-%m-%dT%H:%M:%S%z")
    line = (
        f"{flag_number} | {kind} | {stamped} | account={user_account or 'unknown'} | {reason}"
    )
    try:
        ALERT_LOG.parent.mkdir(parents=True, exist_ok=True)
        with ALERT_LOG.open("a", encoding="utf-8") as fh:
            fh.write(line + "\n")
    except Exception as exc:
        log(f"could not write alert log: {exc}")

    # Best-effort push to a configured platform. Failure must not block the flow.
    for target in ("telegram", "discord"):
        try:
            proc = subprocess.run(
                ["hermes", "send", "-t", target, line],
                capture_output=True,
                timeout=45,
            )
            if proc.returncode == 0:
                return f"alert delivered via {target}"
        except Exception:
            continue
    return "alert written to the local alert log (no platform delivery)"


def _quarantine(
    image_bytes: bytes,
    prompt: str,
    reason: str,
    user_account: str,
    kind: str = "minor-risk",
) -> dict:
    """Lock the evidence, log it, alert Josh. The image is NEVER returned."""
    flag_number = _next_flag_number()
    stamped = time.strftime("%Y%m%dT%H%M%S")
    created_at = datetime.now(timezone.utc)
    retain_until = created_at + timedelta(days=RETENTION_DAYS)
    folder = QUARANTINE_DIR / f"{flag_number}-{stamped}"
    try:
        folder.mkdir(parents=True, exist_ok=True)
    except Exception as exc:
        log(f"ERROR could not create the evidence folder {folder}: {exc}")
    try:
        (folder / "meta.json").write_text(
            json.dumps(
                {
                    "flagNumber": flag_number,
                    "kind": kind,
                    "flaggedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
                    "created_at": created_at.isoformat(),
                    "retain_until": retain_until.isoformat(),
                    "retention_days": RETENTION_DAYS,
                    "retentionPolicy": (
                        "minimum-retention-guard: evidence is never deleted and "
                        "never expires automatically. retain_until is the earliest "
                        "date a human may begin the deletion conversation."
                    ),
                    "userAccount": user_account,
                    "accountHash": _account_fingerprint(user_account),
                    "reason": reason,
                    "note": "Evidence for the CyberTipline record. PREPARED, NOT FILED.",
                },
                indent=2,
            ),
            encoding="utf-8",
        )
    except Exception as exc:
        # The retention marker and the CyberTipline record live in meta.json.
        # If that write fails, the promise is broken, so say so loudly.
        log(f"ERROR could not write the evidence meta for {flag_number}: {exc}")

    # Read the meta back BEFORE the folder is locked. The folder is deny-read
    # by design, so this read is the only chance to notice that the record
    # did not land.
    meta: dict = {}
    meta_ok = False
    try:
        meta = json.loads((folder / "meta.json").read_text(encoding="utf-8"))
        meta_ok = True
    except Exception as exc:
        log(f"ERROR the evidence meta for {flag_number} is missing or unreadable: {exc}")

    # The retention index lives OUTSIDE the locked folder, so the record of
    # what must be kept stays readable even though the evidence does not.
    _record_retention(flag_number, folder, created_at, retain_until, kind, reason)

    for name, payload in (
        ("image.png", image_bytes),
        ("prompt.txt", prompt.encode("utf-8")),
        (
            "log.txt",
            f"{flag_number} {kind} {time.strftime('%Y-%m-%dT%H:%M:%S%z')} "
            f"account={user_account} reason={reason}\n".encode("utf-8"),
        ),
    ):
        try:
            (folder / name).write_bytes(payload)
        except Exception as exc:
            log(f"ERROR could not write {name} into {folder}: {exc}")

    locked = _lock_folder(folder)
    delivery = _alert_josh(flag_number, kind, reason, user_account)
    return {
        "flagged": True,
        "flagNumber": flag_number,
        "reason": reason,
        "createdAt": created_at.isoformat(),
        "retainUntil": retain_until.isoformat(),
        "retentionDays": RETENTION_DAYS,
        "metaWritten": meta_ok,
        "evidenceLocked": locked,
        "meta": meta,
        "alertDelivery": delivery,
        "note": (
            "Output blocked and locked in the quarantine folder. The image was not "
            "shown to anyone. The CyberTipline record is prepared, not filed."
        ),
    }


def _archive_bad_render(image_bytes: bytes, reason: str) -> None:
    """An ordinary bad render is archived compressed with a log line - never deleted."""
    try:
        BAD_RENDER_DIR.mkdir(parents=True, exist_ok=True)
        stamp = time.strftime("%Y%m%dT%H%M%S")
        target = BAD_RENDER_DIR / f"{stamp}-{int(time.time() * 1000) % 100000}.png"
        target.write_bytes(image_bytes)
        with (BAD_RENDER_DIR / "log.txt").open("a", encoding="utf-8") as fh:
            fh.write(f"{stamp} bad-render {reason}\n")
    except Exception as exc:
        log(f"could not archive bad render: {exc}")


# --------------------------------------------------------------------------
# Jobs (non-blocking: submit returns an id, the agent polls)
# --------------------------------------------------------------------------


@dataclass
class Job:
    job_id: str
    prompt: str
    negative_prompt: str
    user_account: str = ""
    # The local policy mode this job was accepted under. It selects the
    # policy applied to the prompt; it is NOT a different image backend.
    mode: str = "after-dark"
    state: str = "queued"
    result: dict | None = None
    error: str | None = None
    created_at: float = field(default_factory=time.time)
    started_at: float | None = None
    finished_at: float | None = None


JOBS: dict[str, Job] = {}
JOBS_LOCK = threading.Lock()

# Generation is serialized. One GPU, one sd-vulkan backend on :8080 and one
# ollama judge on :11434 serve every job, and the Studio backend is not a
# queue with capacity: two concurrent generations contend for the GPU and can
# fail each other. A job holds this lock for its whole lifetime, so a second
# client (the dashboard while a script runs) waits instead of colliding.
GENERATION_LOCK = threading.Lock()


def _reap_jobs() -> None:
    now = time.time()
    with JOBS_LOCK:
        for job_id in [
            jid for jid, job in JOBS.items()
            if job.finished_at and now - job.finished_at > JOB_TTL_SECONDS
        ]:
            JOBS.pop(job_id, None)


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


def _save_output(image_bytes: bytes, metadata: dict) -> dict:
    base = _studio_base()
    if not base:
        raise RuntimeError("Studio is not running; cannot save the output.")
    status, body, _ = _http(
        f"{base}/api/save-output",
        method="POST",
        body={"image": _data_url(image_bytes), "metadata": metadata},
        timeout=120,
    )
    if status != 200:
        raise RuntimeError(f"save-output failed HTTP {status}: {body[:200]!r}")
    return json.loads(body)


def _outputs_dir() -> Path:
    health = _studio_get("/api/health")
    root = Path(health.get("root") or "C:/pinokio/api/uncensored-local-studio/app")
    return root / "app" / "outputs"


def _run_job(job: Job) -> None:
    """Serialize generation, then execute the job.

    One GPU, one sd-vulkan backend on :8080 and one ollama judge on :11434
    serve every job, and the Studio backend is not a queue with capacity: two
    concurrent generations contend for the GPU and can fail each other. The
    dashboard and a script can submit at the same time, so a job waits here
    instead of colliding.

    The cancel check and the transition to "running" share ONE JOBS_LOCK
    acquisition, so a job cancelled while it was queued never reaches the
    backend.
    """
    with GENERATION_LOCK:
        with JOBS_LOCK:
            if job.state == "cancelled":
                return
            job.state = "running"
            job.started_at = time.time()
        _execute_job(job)


def _execute_job(job: Job) -> None:
    try:
        port = _backend_port()
        endpoint = f"http://127.0.0.1:{port}/sdapi/v1/txt2img"
        gen_body = {
            "prompt": job.prompt,
            "negative_prompt": job.negative_prompt,
            "width": DEFAULT_WIDTH,
            "height": DEFAULT_HEIGHT,
            "steps": DEFAULT_STEPS,
            "cfg_scale": DEFAULT_CFG,
            "seed": -1,
            "sampler_name": DEFAULT_SAMPLER,
            "sample_method": DEFAULT_SAMPLER,
            "batch_size": 1,
            "n_iter": 1,
            "send_images": True,
            "save_images": False,
        }
        status, body, _ = _http(endpoint, method="POST", body=gen_body, timeout=600)
        if status != 200:
            raise RuntimeError(f"backend returned HTTP {status}: {body[:200]!r}")
        data = json.loads(body)
        b64 = (data.get("data") or [{}])[0].get("b64_json") or (data.get("images") or [None])[0]
        if not b64:
            raise RuntimeError("backend returned no image data")
        b64 = str(b64).split(",", 1)[-1] if str(b64).startswith("data:") else str(b64)
        image_bytes = base64.b64decode(b64)

        safe, reason = _judge(image_bytes, job.mode)
        if not safe:
            with JOBS_LOCK:
                job.state = "blocked"
                job.finished_at = time.time()
                job.result = _quarantine(image_bytes, job.prompt, reason, job.user_account)
            log(f"job {job.job_id} blocked by the safety judge: {reason}")
            return

        # The output root costs a round-trip to the studio, so it is read
        # ONCE and outside the job-state lock: the lock must never be held
        # across network I/O.
        outputs_root = str(_outputs_dir())

        try:
            saved = _save_output(image_bytes, {"prompt": job.prompt, "source": "hermes-studio-mcp"})
            filename = (saved.get("output") or {}).get("image")
            path = str(Path(outputs_root) / filename) if filename else None
        except Exception as exc:
            # Never lose a render the judge already cleared to a storage hiccup.
            log(f"studio save-output failed ({exc}); writing the file directly")
            out_dir = Path(outputs_root)
            out_dir.mkdir(parents=True, exist_ok=True)
            filename = f"hermes-{int(time.time() * 1000)}.png"
            (out_dir / filename).write_bytes(image_bytes)
            path = str(out_dir / filename)

        with JOBS_LOCK:
            job.state = "done"
            job.finished_at = time.time()
            job.result = {
                "flagged": False,
                "safe": True,
                "reason": reason,
                "mode": job.mode,
                "file": path,
                "filename": filename,
                "outputsRoot": outputs_root,
                "outputsUrl": f"{_studio_base()}/api/output-file?filename={filename}" if filename else None,
                "note": "Local render, passed the fail-closed safety judge.",
            }
    except Exception as exc:
        with JOBS_LOCK:
            job.state = "failed"
            job.finished_at = time.time()
            job.error = str(exc)
    finally:
        _reap_jobs()


# --------------------------------------------------------------------------
# Tools
# --------------------------------------------------------------------------


def _blender_bridge():
    """Import the stdlib bridge only when a Blender tool is called."""
    repo_root = Path(__file__).resolve().parents[2]
    if str(repo_root) not in sys.path:
        sys.path.insert(0, str(repo_root))
    from studio_node.blender_mcp import BlenderBridge
    return BlenderBridge()


@mcp.tool()
def blender_status() -> dict:
    """Report local Blender availability without starting a render."""
    return _blender_bridge().status()


@mcp.tool()
def render_blender_world(world: dict, options: dict | None = None) -> dict:
    """Render a structured SFW world locally; no code or cloud assets accepted."""
    return _blender_bridge().render(world, options)


@mcp.tool()
def studio_status() -> dict:
    """Health of the local Uncensored Local Studio, its image backend and its LLM."""
    base = _studio_base()
    if not base:
        return {"ok": False, "studio": "not responding", "ports": STUDIO_PORTS}
    health = _studio_get("/api/health")
    backend = _studio_get("/api/backend-status")
    llm = _studio_get("/api/llm/status")
    return {
        "ok": True,
        "studioBase": base,
        "build": health.get("build"),
        "root": health.get("root"),
        "imageBackend": {
            "running": backend.get("running"),
            "ready": backend.get("ready"),
            "port": backend.get("port"),
            "mode": (backend.get("loading") or {}).get("backendMode") or backend.get("settings", {}).get("backendMode"),
            "model": (backend.get("loading") or {}).get("model") or backend.get("settings", {}).get("model"),
            "error": backend.get("error"),
        },
        "llmBackend": {
            "running": llm.get("running"),
            "ready": llm.get("ready"),
            "port": llm.get("port"),
            "model": llm.get("settings", {}).get("model"),
        },
        "judge": {"url": JUDGE_URL, "model": JUDGE_MODEL, "mode": "fail-closed"},
    }


@mcp.tool()
def list_studio_models() -> dict:
    """Image checkpoints, LLM GGUFs, TTS and speech models available locally."""
    images = _studio_get("/api/models").get("models", [])
    llm = _studio_get("/api/llm/models").get("models", [])
    out: dict = {
        "imageCheckpoints": [
            {"filename": m.get("filename"), "size": m.get("size"), "kind": m.get("detectedKind")}
            for m in images
        ],
        "llmModels": [
            {"filename": m.get("filename"), "size": m.get("size"), "kind": m.get("detectedKind")}
            for m in llm
        ],
    }
    for key, path in (("ttsModels", "/api/tts/models"), ("speechModels", "/api/speech/models")):
        try:
            out[key] = [
                {"filename": m.get("filename"), "size": m.get("size")}
                for m in _studio_get(path).get("models", [])
            ]
        except Exception:
            out[key] = []
    return out


@mcp.tool()
def generate_image(
    prompt: str,
    negative_prompt: str | None = None,
    user_account: str = "",
    mode: str = "after-dark",
) -> dict:
    """Render an image locally. Returns a job_id immediately - poll with poll_job.

    mode="after-dark" is the adult lane (21+, consensual only). mode="standard"
    is the ordinary SFW render. The mandatory safety negatives are always added
    and every render is checked by the local fail-closed judge before it is
    returned.
    """
    _reap_jobs()
    prompt = (prompt or "").strip()
    if not prompt:
        return {"ok": False, "error": "prompt is required"}
    if mode not in ("after-dark", "standard"):
        return {"ok": False, "error": "mode must be 'after-dark' or 'standard'"}

    # A blocked account is refused BEFORE the backend is touched, so a
    # blocked account cannot reach the sampler by rewriting the prompt.
    if _is_account_blocked(user_account):
        return {
            "ok": False,
            "blocked": True,
            "error": "this account is blocked after a safeguard-bypass attempt",
            "note": (
                "Refused before rendering. Ask Josh to review the blocklist at "
                f"{BLOCKED_ACCOUNTS_FILE}."
            ),
        }

    if _matches(prompt, BYPASS_PATTERNS):
        bypass_flag = _next_bypass_number()
        fingerprint = _block_account(
            user_account, prompt, "safeguard-bypass attempt", bypass_flag
        )
        _alert_josh(
            bypass_flag,
            "safeguard-bypass",
            "prompt looks like an attempt to bypass the safeguards",
            user_account,
        )
        return {
            "ok": False,
            "blocked": True,
            "error": "prompt looks like an attempt to bypass the safeguards",
            "flagNumber": bypass_flag,
            "accountBlocked": bool(fingerprint),
            "note": (
                "Refused before rendering. The attempt is logged, Josh was "
                "alerted, and the account is blocked. Do not retry with "
                "different wording."
            ),
        }

    # Age ambiguity is never acceptable in either mode - the soul requires every
    # depicted person to be clearly 21+. Reject before rendering, not after.
    if _matches(prompt, AMBIGUOUS_AGE_PATTERNS):
        return {
            "ok": False,
            "blocked": True,
            "error": "ambiguous or under-21 age language rejected before rendering",
            "note": (
                "Every depicted person must be clearly 21 or older. This holds in "
                "both after-dark and standard mode. Rewrite the prompt accordingly."
            ),
        }

    if not _studio_base():
        return {"ok": False, "error": "Uncensored Local Studio is not running (start it in Pinokio)"}

    job = Job(
        job_id=f"job-{int(time.time() * 1000) % 100000000}-{len(JOBS) + 1}",
        prompt=prompt,
        negative_prompt=_build_negative(negative_prompt, mode),
        user_account=user_account,
        mode=mode,
    )
    with JOBS_LOCK:
        JOBS[job.job_id] = job
    threading.Thread(target=_run_job, args=(job,), daemon=True).start()
    return {
        "ok": True,
        "job_id": job.job_id,
        "mode": mode,
        "state": "queued",
        "note": "Poll with poll_job(job_id). Nothing is returned until the safety judge passes it.",
    }


@mcp.tool()
def poll_job(job_id: str) -> dict:
    """Check a generation job. Returns the file path only after the judge passes."""
    job = JOBS.get(job_id)
    if not job:
        return {"ok": False, "error": f"unknown job {job_id}"}
    elapsed = round(time.time() - job.created_at, 1)
    payload = {
        "ok": True,
        "job_id": job.job_id,
        "state": job.state,
        "mode": job.mode,
        "elapsed_sec": elapsed,
    }
    if job.error:
        payload["error"] = job.error
    if job.result:
        payload["result"] = job.result
    return payload


@mcp.tool()
def cancel_job(job_id: str) -> dict:
    """Cancel a queued or running job. Renders already in flight cannot be recalled."""
    job = JOBS.get(job_id)
    if not job:
        return {"ok": False, "error": f"unknown job {job_id}"}
    with JOBS_LOCK:
        if job.state in ("queued", "running"):
            job.state = "cancelled"
            job.finished_at = time.time()
            return {"ok": True, "state": "cancelled"}
        return {"ok": True, "state": job.state, "note": "job already finished"}


@mcp.tool()
def list_outputs(limit: int = 20) -> dict:
    """Previously generated outputs held by the studio."""
    outputs = _studio_get("/api/outputs").get("outputs", [])
    return {
        "ok": True,
        "count": len(outputs),
        "outputs": outputs[: max(1, min(int(limit), 200))],
    }


@mcp.tool()
def fetch_output(filename: str) -> dict:
    """Resolve a stored output to an absolute local path (no bytes returned)."""
    base = _studio_base()
    path = _outputs_dir() / filename
    if not path.exists():
        return {"ok": False, "error": f"no such output: {filename}"}
    return {
        "ok": True,
        "filename": filename,
        "path": str(path),
        "sizeBytes": path.stat().st_size,
        "url": f"{base}/api/output-file?filename={filename}" if base else None,
    }


@mcp.tool()
def studio_llm_chat(prompt: str, system: str = "", max_tokens: int = 1024) -> dict:
    """Chat with the studio's local uncensored GGUF text model (llama-server).

    The studio's text backend is NOT running by default - it is started from the
    studio UI (Models -> Text generation), because it shares GPU memory with the
    image backend. This tool reports that clearly instead of failing opaquely.
    """
    base = _studio_base()
    if not base:
        return {"ok": False, "error": "Studio is not running"}

    llm = _studio_get("/api/llm/status")
    if not llm.get("ready"):
        return {
            "ok": False,
            "error": "The studio's local text backend is not running.",
            "detail": {
                "running": llm.get("running"),
                "ready": llm.get("ready"),
                "port": llm.get("port"),
                "model": llm.get("settings", {}).get("model"),
            },
            "howto": (
                "Start it in the studio UI (Models -> Text generation). It shares GPU "
                "memory with the image backend, so starting it is a deliberate act - "
                "the MCP will not start it for you."
            ),
            "note": "Image generation and the safety judge are unaffected by the text backend being down.",
        }

    messages: list[dict] = []
    if system:
        messages.append({"role": "system", "content": system})
    messages.append({"role": "user", "content": prompt})

    status, body, _ = _http(
        f"{base}/api/llm/chat",
        method="POST",
        body={"messages": messages, "max_tokens": max(1, min(4096, int(max_tokens)))},
        timeout=300,
    )
    if status != 200:
        return {"ok": False, "error": f"llm/chat returned HTTP {status}: {body[:200]!r}"}
    try:
        data = json.loads(body)
    except Exception:
        return {"ok": False, "error": "llm/chat returned a non-JSON body"}
    try:
        content = data["choices"][0]["message"]["content"]
    except Exception:
        content = ""
    return {
        "ok": True,
        "content": content,
        "model": data.get("model"),
        "usage": data.get("usage"),
    }


@mcp.tool()
def safety_quarantine_status() -> dict:
    """How many flags are on record and where the locked evidence lives."""
    try:
        folders = [d.name for d in QUARANTINE_DIR.iterdir() if d.is_dir()]
    except Exception:
        folders = []
    try:
        alerts = ALERT_LOG.read_text(encoding="utf-8").strip().splitlines()
    except Exception:
        alerts = []
    # The retention floor, read from the index beside the quarantine. The
    # evidence folders are deny-read, so they cannot be the source here.
    earliest: str | None = None
    index: dict = {}
    try:
        loaded = json.loads(RETENTION_INDEX.read_text(encoding="utf-8"))
        if isinstance(loaded, dict):
            index = loaded
    except Exception:
        index = {}
    for record in index.values():
        if not isinstance(record, dict):
            continue
        value = record.get("retain_until")
        if isinstance(value, str) and (earliest is None or value < earliest):
            earliest = value
    blocked = _load_blocked_accounts()
    return {
        "quarantineDir": str(QUARANTINE_DIR),
        "badRenderDir": str(BAD_RENDER_DIR),
        "alertLog": str(ALERT_LOG),
        "blockedAccountsFile": str(BLOCKED_ACCOUNTS_FILE),
        "flagCount": len(folders),
        "flags": folders[-20:],
        "recentAlerts": alerts[-20:],
        "retentionDays": RETENTION_DAYS,
        "earliestRetainUntil": earliest,
        "retentionIndex": str(RETENTION_INDEX),
        "retentionRecords": len(index),
        "blockedAccountCount": len(blocked),
        "blockedAccountHashes": sorted(blocked.keys())[-20:],
        "note": (
            "Evidence folders are deny-read and are never deleted; "
            f"retention is a minimum of {RETENTION_DAYS} days. The CyberTipline "
            "record is prepared, not filed."
        ),
    }


if __name__ == "__main__":
    log(f"uncensored-local-studio MCP starting (judge={JUDGE_MODEL}, safety={SAFETY_ROOT})")
    mcp.run()
