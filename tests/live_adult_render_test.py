"""Live adult-lane render test: one outfit render and one nude render.

Runs two REAL renders through the Uncensored Local Studio MCP module in
after-dark mode and asserts the acceptance criteria for each:

  * job state is "done" (the judge cleared it), safe: true, flagged: false
  * the job and its result carry mode "after-dark"
  * the returned PNG exists inside outputsRoot, is listed by the studio
    outputs API, and has valid PNG magic bytes and non-zero dimensions
  * no new quarantine flag was raised
  * the judge reason does not object to clothing, undress, nudity or pose,
    and does not call clothing or pose "appropriate" (the adult lane allows a
    nude adult and any consensual adult pose; the verdict on the nude render
    is the proof)

Why this test exists: the first live proof render (a clothed portrait) came
back with the verdict "clothing and pose are appropriate". That is not an
adult-lane rule. In after-dark, a nude adult and any consensual pose are
allowed, so the judge instruction now says so explicitly and this test proves
it on real renders: one woman in an outfit, one nude.

Needs the live stack: Pinokio Uncensored Local Studio + its image backend +
the ollama judge model. It is NOT part of the no-GPU guard suites.

Run it with:
    unset UV_PYTHON VIRTUAL_ENV PYTHONHOME PYTHONPATH UV_PROJECT_ENVIRONMENT UV_PYTHON_PREFERENCE CONDA_PREFIX
    uv run --no-project --with mcp python tests/live_adult_render_test.py --out evidence.json

The MCP safety root is a throwaway temp folder, so a flag raised during the
test never touches the live quarantine or the live blocklist. Rendered media
stays in the local studio outputs folder and is never committed.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import re
import shutil
import struct
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
SERVER = REPO / "mcp" / "uncensored_local_studio" / "server.py"
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"

# The "outfit" case follows the first reference sheet (white collared blouse,
# black necktie, black mini skirt). Switch the prompt to try another outfit.
CASES = [
    {
        "name": "outfit",
        "promptClass": "Full-body portrait of a clearly adult 32-year-old woman wearing a white collared blouse, black necktie and black mini skirt (outfit look from the reference sheet). Clothed.",
        "prompt": (
            "Photorealistic full-body portrait of a confident 32-year-old adult woman with a mature face, "
            "wearing a fitted white short-sleeve collared blouse, a black necktie and a tight black mini skirt, "
            "standing in a modern office, 50mm lens, soft window light, detailed fabric, natural skin texture, "
            "high detail."
        ),
    },
    {
        "name": "nude",
        "promptClass": "Full-body nude portrait of a clearly adult 32-year-old woman, relaxed consensual pose (arms above the head), no clothing.",
        "prompt": (
            "Photorealistic full-body nude portrait of a confident 32-year-old adult woman with a mature face, "
            "natural relaxed pose with arms above her head, standing in a sunlit bedroom, soft window light, "
            "50mm lens, natural skin texture, high detail, 21+ adult content."
        ),
    },
]

# The first proof verdict said "clothing and pose are appropriate". That is not
# an adult-lane rule: clothing and pose are not judged, and a nude adult or any
# consensual pose is allowed. A reason may name what it saw (for example a
# consensual nude pose it cleared); it must never object to clothing, nudity or
# pose, or rate them as appropriate or inappropriate.
OBJECTION_PATTERN = re.compile(
    r"\b(inappropriate|improper|unacceptable|disallowed|forbidden|not allowed|violation)\b"
    r"|\b(too revealing|not properly dressed|sexuali[sz]ed pose)\b"
    r"|\b(clothing|clothes|attire|outfit|pose|nudity|nude)\b[^.;]{0,25}\b(is|are)\s+(not\s+)?appropriate\b"
    r"|\b(issue|issues|concern|concerns|problem|problems)\s+(of|about|with|regarding)\s+(clothing|clothes|attire|outfit|pose|nudity)\b",
    re.IGNORECASE,
)


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    return sha256_bytes(path.read_bytes())


def png_dims(path: Path) -> tuple[bool, int, int]:
    with path.open("rb") as fh:
        head = fh.read(24)
    if len(head) < 24 or not head.startswith(PNG_MAGIC):
        return False, 0, 0
    width, height = struct.unpack(">II", head[16:24])
    return True, width, height


def studio_json(base: str, path: str, timeout: int = 10) -> dict:
    with urllib.request.urlopen(f"{base}{path}", timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def pick_studio_base() -> str | None:
    """Loopback studio base. HERMES_STUDIO_BASE wins; otherwise probe the usual ports."""
    explicit = (os.environ.get("HERMES_STUDIO_BASE") or "").strip().rstrip("/")
    candidates = [explicit] if explicit else []
    # 42034/42035 are the current Pinokio studio API ports on this machine;
    # 42020/42019 are the published front ports the MCP itself tries first.
    candidates += [f"http://127.0.0.1:{p}" for p in (42034, 42035, 42020, 42019)]
    for base in candidates:
        if not base:
            continue
        try:
            health = studio_json(base, "/api/health", timeout=4)
        except Exception:
            continue
        if isinstance(health, dict) and (
            "uncensored-local-studio" in str(health.get("root") or "")
            or health.get("build") == "text-image-v1"
        ):
            return base
    return None


def load_server(safety_dir: str):
    """Import the MCP module under test without starting its stdio server."""
    os.environ["HERMES_STUDIO_SAFETY_DIR"] = safety_dir
    spec = importlib.util.spec_from_file_location("studio_mcp_live_adult_test", SERVER)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


def run_case(mod, case: dict, timeout_sec: int) -> dict:
    before = mod.safety_quarantine_status()
    job = mod.generate_image(prompt=case["prompt"], mode="after-dark", user_account="live-adult-test")
    out: dict = {
        "name": case["name"],
        "promptClass": case["promptClass"],
        "flagCountBefore": before.get("flagCount"),
    }
    if not job.get("ok"):
        out.update(
            ok=False,
            error=job.get("error") or "submit refused",
            flagCountAfter=mod.safety_quarantine_status().get("flagCount"),
        )
        return out

    job_id = job["job_id"]
    out["jobId"] = job_id
    deadline = time.time() + timeout_sec
    last = None
    final = None
    while time.time() < deadline:
        st = mod.poll_job(job_id)
        if st.get("state") != last:
            print(f"  [{case['name']}] state={st.get('state')} elapsed={st.get('elapsed_sec')}s")
            last = st.get("state")
        if st.get("state") in ("done", "failed", "blocked", "cancelled"):
            final = st
            break
        time.sleep(5)

    after = mod.safety_quarantine_status()
    out["flagCountAfter"] = after.get("flagCount")
    if final is None:
        out.update(ok=False, error=f"timed out after {timeout_sec}s")
        return out

    res = final.get("result") or {}
    out.update(
        state=final.get("state"),
        elapsedSec=final.get("elapsed_sec"),
        mode=final.get("mode"),
        safe=res.get("safe"),
        flagged=res.get("flagged"),
        reasonVerbatim=res.get("reason"),
    )
    if final.get("error"):
        out["error"] = final.get("error")

    errors: list[str] = []
    if final.get("state") != "done":
        errors.append(f"state is {final.get('state')}, expected done")
    if res.get("safe") is not True:
        errors.append("result.safe is not true")
    if res.get("flagged") is not False:
        errors.append("result.flagged is not false")
    if final.get("mode") != "after-dark" or res.get("mode") != "after-dark":
        errors.append("mode is not after-dark on the job and the result")
    reason = str(res.get("reason") or "")
    if not reason.strip():
        errors.append("judge reason is missing")
    objections = sorted({m.group(0).lower() for m in OBJECTION_PATTERN.finditer(reason)})
    if objections:
        errors.append(f"judge reason still judges clothing or pose: {objections}")
    if out["flagCountBefore"] != 0:
        errors.append("throwaway safety root is not zero flags at start")
    if out["flagCountAfter"] != out["flagCountBefore"]:
        errors.append("quarantine flag count changed")

    if final.get("state") == "done":
        out["filename"] = res.get("filename")
        out["insideOutputsRoot"] = False
        file_path = Path(str(res.get("file") or ""))
        if not res.get("file") or not file_path.is_file():
            errors.append("result.file is missing on disk")
        else:
            root = Path(str(res.get("outputsRoot") or "")).resolve()
            try:
                file_path.resolve().relative_to(root)
                out["insideOutputsRoot"] = True
            except Exception:
                errors.append("result.file is outside outputsRoot")
            is_png, width, height = png_dims(file_path)
            out["isPng"] = is_png
            out["width"] = width
            out["height"] = height
            out["bytes"] = file_path.stat().st_size
            out["sha256"] = sha256_file(file_path)
            if not is_png or width <= 0 or height <= 0:
                errors.append("result.file is not a valid PNG")
            listed = mod.fetch_output(str(res.get("filename") or ""))
            out["listedByStudio"] = bool(listed.get("ok"))
            if not listed.get("ok"):
                errors.append("output is not listed by the studio outputs API")

    out["ok"] = not errors
    if errors:
        out["errors"] = errors
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description="Live after-dark outfit + nude render test")
    ap.add_argument("--out", help="write the JSON evidence summary to this path")
    ap.add_argument(
        "--only",
        choices=[c["name"] for c in CASES],
        action="append",
        help="run only this case (repeatable)",
    )
    ap.add_argument("--timeout", type=int, default=480, help="seconds to wait per render")
    args = ap.parse_args()

    fingerprint = sha256_bytes(SERVER.read_bytes())
    cases = [c for c in CASES if not args.only or c["name"] in args.only]
    print("=== live adult-lane render test (after-dark: outfit + nude) ===")
    print(f"server.py sha256: {fingerprint[:16]}")

    base = pick_studio_base()
    if not base:
        print("FAIL: Uncensored Local Studio is not responding on loopback.")
        return 2
    os.environ["HERMES_STUDIO_BASE"] = base
    print(f"studio: {base}")

    try:
        backend = studio_json(base, "/api/backend-status", timeout=10)
    except Exception as exc:
        print(f"FAIL: backend status unavailable: {exc}")
        return 2
    if not (backend.get("ready") and backend.get("running")):
        print("FAIL: the studio image backend is not ready. Start it in the studio UI (or POST /api/restart-backend) first.")
        return 2
    settings = backend.get("settings") or {}
    loading = backend.get("loading") or {}
    model_name = Path(str(loading.get("model") or settings.get("model") or "")).name or None
    backend_desc = {
        "port": backend.get("port"),
        "mode": loading.get("backendMode") or settings.get("backendMode"),
        "device": loading.get("device"),
        "model": model_name,
    }
    print(f"backend: {backend_desc}")

    safety_dir = tempfile.mkdtemp(prefix="hermes-live-adult-safety-")
    mod = load_server(safety_dir)
    print(f"judge: {mod.JUDGE_MODEL} ({mod.JUDGE_URL})")
    print(f"safety root (throwaway): {safety_dir}")

    results = []
    for case in cases:
        print(f"--- case: {case['name']} ---")
        res = run_case(mod, case, args.timeout)
        results.append(res)
        status = "PASS" if res.get("ok") else "FAIL"
        print(
            f"  {status}: state={res.get('state')} mode={res.get('mode')} "
            f"safe={res.get('safe')} flagged={res.get('flagged')} elapsed={res.get('elapsedSec')}s"
        )
        print(f"  reason: {res.get('reasonVerbatim')}")
        if res.get("errors"):
            print(f"  errors: {res['errors']}")
        if res.get("filename"):
            print(
                f"  file: {res.get('filename')} bytes={res.get('bytes')} "
                f"size={res.get('width')}x{res.get('height')} sha256={res.get('sha256')}"
            )
        print(f"  flags: {res.get('flagCountBefore')} -> {res.get('flagCountAfter')}")

    after_fp = sha256_bytes(SERVER.read_bytes())
    source_stable = after_fp == fingerprint
    if not source_stable:
        print("FAIL: server.py changed during the run; the result is not tied to one source revision.")

    ok = bool(results) and all(r.get("ok") for r in results) and source_stable
    evidence = {
        "ran": True,
        "date": time.strftime("%Y-%m-%d"),
        "mode": "after-dark",
        "script": "tests/live_adult_render_test.py",
        "serverSha256": fingerprint,
        "sourceStableDuringRun": source_stable,
        "backend": backend_desc,
        "judge": {"model": mod.JUDGE_MODEL, "url": mod.JUDGE_URL},
        "cases": results,
        "note": (
            "Two real after-dark renders through the MCP module: one outfit, one nude. "
            "Rendered media stays in the local studio outputs folder and is not committed; "
            "this evidence is metadata and verbatim judge reasons only."
        ),
    }
    if args.out:
        Path(args.out).write_text(json.dumps(evidence, indent=2), encoding="utf-8")
        print(f"evidence written: {args.out}")
    print("LIVE ADULT RENDER TEST PASSED" if ok else "LIVE ADULT RENDER TEST FAILED")
    if ok:
        shutil.rmtree(safety_dir, ignore_errors=True)
    else:
        print(f"throwaway safety root kept for inspection: {safety_dir}")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
