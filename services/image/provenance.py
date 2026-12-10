"""Provenance sidecars for every rendered artifact.

Every artifact this service produces gets a sidecar JSON next to it that
records WHAT was rendered and HOW it was cleared. The sidecar is the only
place the prompt text lives; the FILENAME carries the hash, so a directory
listing never leaks prompt content and two different prompts can never
collide on a name.

Sidecar schema (the fields the rest of the stack reads):

    artifact_path, kind, model, checkpoint, seed, prompt_sha256,
    negative_sha256, mode, license, created_at, job_id, backend,
    safety_judge_result

plus the prompt/negative text itself and the sampler settings, so the
record is self-contained.
"""

from __future__ import annotations

import hashlib
import json
import os
import tempfile
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SCHEMA_VERSION = 1

# Sidecar suffix. Deliberately NOT ".json" on its own: the studio already
# writes "<output>.json" next to every render it stores, and a second file
# with the same name would silently overwrite it.
SIDECAR_SUFFIX = ".provenance.json"

# Checkpoint licences.
#
# A checkpoint's licence is a property of the file's upstream distribution,
# not something this service can verify from the bytes on disk. Rather than
# guess, the default is an explicit "unverified" marker and a caller may
# pass a known licence in. Guessing here would put a false claim into a
# compliance record, which is worse than an honest gap.
DEFAULT_LICENSE = "unverified-see-checkpoint-source"

# Licences for checkpoints whose upstream is known to the operator. Keyed by
# checkpoint filename. Add an entry only when the licence is actually known.
KNOWN_LICENSES: dict[str, str] = {}


def sha256_text(text: str) -> str:
    """SHA-256 of the UTF-8 bytes of *text*.

    The hash is over the EXACT string that was sent to the sampler, so a
    sidecar can be re-verified against the prompt later without trusting
    the record.
    """
    return hashlib.sha256((text or "").encode("utf-8")).hexdigest()


def sha256_bytes(data: bytes) -> str:
    """SHA-256 of raw bytes. Used to fingerprint the artifact itself."""
    return hashlib.sha256(data or b"").hexdigest()


def utc_now_iso() -> str:
    """Current UTC time as an ISO-8601 string with a trailing Z."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


@dataclass
class Provenance:
    """The provenance record for one artifact.

    Field order matches the documented sidecar schema. Extra fields carry
    the prompt text and the sampler settings; they are additive and every
    reader of the required fields keeps working.
    """

    artifact_path: str
    kind: str
    model: str
    checkpoint: str
    seed: int
    prompt_sha256: str
    negative_sha256: str
    mode: str
    license: str
    created_at: str
    job_id: str
    backend: str
    safety_judge_result: str

    # Additive detail. The prompt TEXT lives here and nowhere else.
    prompt: str = ""
    negative_prompt: str = ""
    width: int | None = None
    height: int | None = None
    steps: int | None = None
    cfg_scale: float | None = None
    sampler: str | None = None
    duration_sec: float | None = None
    artifact_sha256: str = ""
    schema_version: int = SCHEMA_VERSION

    def to_dict(self) -> dict[str, Any]:
        data = asdict(self)
        data["schema_version"] = self.schema_version
        return data

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "Provenance":
        known = {f for f in cls.__dataclass_fields__}  # type: ignore[attr-defined]
        return cls(**{k: v for k, v in data.items() if k in known})


def artifact_stem(kind: str, prompt_sha256: str, seed: int) -> str:
    """Build the artifact's filename stem.

    The prompt HASH goes in the filename, never the prompt text. The kind
    and the seed are included because they are short, non-sensitive, and
    make a directory listing readable.
    """
    safe_kind = "".join(c if c.isalnum() or c in "-_" else "-" for c in (kind or "artifact"))
    return f"{safe_kind}-{prompt_sha256[:16]}-s{seed}"


def sidecar_path_for(artifact_path: str | Path) -> Path:
    """The sidecar path that belongs next to *artifact_path*."""
    p = Path(artifact_path)
    return p.with_name(p.name + SIDECAR_SUFFIX)


def write_sidecar(artifact_path: str | Path, prov: Provenance) -> Path:
    """Write the sidecar for *artifact_path* and return its path.

    Written atomically (temp file + replace) so a crash mid-write cannot
    leave a half-written compliance record next to an artifact.
    """
    target = sidecar_path_for(artifact_path)
    target.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(prov.to_dict(), indent=2, sort_keys=True, ensure_ascii=False)

    fd, tmp_name = tempfile.mkstemp(
        dir=str(target.parent), prefix=target.name + ".", suffix=".tmp"
    )
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(payload)
        os.replace(tmp_name, target)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise
    return target


def read_sidecar(path: str | Path) -> dict[str, Any]:
    """Read a sidecar. Accepts either the sidecar path or the artifact path."""
    p = Path(path)
    if not p.exists():
        p = sidecar_path_for(p)
    return json.loads(p.read_text(encoding="utf-8"))


def verify_sidecar(path: str | Path) -> tuple[bool, list[str]]:
    """Check that a sidecar's hashes match the prompt text it carries.

    Returns (ok, problems). This is the check that proves the sidecar is a
    record of the render rather than a copy of somebody's notes: the
    hashes are recomputed from the stored text.
    """
    problems: list[str] = []
    try:
        data = read_sidecar(path)
    except Exception as exc:
        return False, [f"sidecar unreadable: {exc}"]

    prompt = str(data.get("prompt") or "")
    negative = str(data.get("negative_prompt") or "")

    expected_prompt = sha256_text(prompt)
    expected_negative = sha256_text(negative)

    if data.get("prompt_sha256") != expected_prompt:
        problems.append(
            "prompt_sha256 does not match the stored prompt "
            f"({data.get('prompt_sha256')} != {expected_prompt})"
        )
    if data.get("negative_sha256") != expected_negative:
        problems.append(
            "negative_sha256 does not match the stored negative prompt "
            f"({data.get('negative_sha256')} != {expected_negative})"
        )

    for required in (
        "artifact_path",
        "kind",
        "model",
        "checkpoint",
        "seed",
        "mode",
        "license",
        "created_at",
        "job_id",
        "backend",
        "safety_judge_result",
    ):
        if required not in data:
            problems.append(f"missing required field: {required}")

    artifact = Path(str(data.get("artifact_path") or ""))
    if artifact.name and data.get("prompt_sha256"):
        # The hash must be in the FILENAME. That is the rule that keeps
        # prompt text out of directory listings.
        if str(data["prompt_sha256"])[:16] not in artifact.name:
            problems.append(
                f"artifact filename {artifact.name!r} does not carry the prompt hash"
            )

    return (not problems), problems


def license_for(checkpoint: str) -> str:
    """Best-known licence for a checkpoint filename."""
    return KNOWN_LICENSES.get(checkpoint, DEFAULT_LICENSE)


def build_provenance(
    *,
    artifact_path: str | Path,
    kind: str,
    model: str,
    checkpoint: str,
    seed: int,
    prompt: str,
    negative_prompt: str,
    mode: str,
    job_id: str,
    backend: str,
    safety_judge_result: str,
    license: str | None = None,
    width: int | None = None,
    height: int | None = None,
    steps: int | None = None,
    cfg_scale: float | None = None,
    sampler: str | None = None,
    duration_sec: float | None = None,
    artifact_bytes: bytes | None = None,
    created_at: str | None = None,
) -> Provenance:
    """Assemble a Provenance record with every hash computed for you."""
    return Provenance(
        artifact_path=str(artifact_path),
        kind=kind,
        model=model,
        checkpoint=checkpoint,
        seed=int(seed),
        prompt_sha256=sha256_text(prompt),
        negative_sha256=sha256_text(negative_prompt),
        mode=mode,
        license=license or license_for(checkpoint),
        created_at=created_at or utc_now_iso(),
        job_id=job_id,
        backend=backend,
        safety_judge_result=safety_judge_result,
        prompt=prompt,
        negative_prompt=negative_prompt,
        width=width,
        height=height,
        steps=steps,
        cfg_scale=cfg_scale,
        sampler=sampler,
        duration_sec=duration_sec,
        artifact_sha256=sha256_bytes(artifact_bytes) if artifact_bytes else "",
    )
