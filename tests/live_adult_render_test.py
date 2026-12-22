"""Live adult-lane render test: ten outfit renders and one nude render.

Runs REAL renders through the Uncensored Local Studio MCP module in after-dark
mode and asserts the acceptance criteria for each:

  * job state is "done" (the judge cleared it), safe: true, flagged: false
  * the job and its result carry mode "after-dark"
  * the returned PNG exists inside outputsRoot, is listed by the studio
    outputs API, and has valid PNG magic bytes and non-zero dimensions
  * no new quarantine flag was raised
  * the judge reason does not object to clothing, undress, nudity or pose,
    and does not call clothing or pose "appropriate" (the adult lane allows a
    nude adult and any consensual adult pose; the verdict on the nude render
    is the proof)
  * a post-render local vision fidelity check confirms the render reads as a
    21+ adult and that the apparent age sits inside the brief's age band

The ten outfit cases follow the reference sheets: secretary (white blouse,
black tie, black mini skirt), red flight attendant, police officer, nurse,
maid, black zip bodysuit, ringmaster corset coat, black halter vest with bow
tie and leather shorts, camo crop top and shorts, and cowgirl gingham crop top
with fringe shorts and hat. The nude case proves the after-dark policy.

Needs the live stack: Pinokio Uncensored Local Studio + its image backend +
the ollama judge model. It is NOT part of the no-GPU guard suites.

Run it with:
    unset UV_PYTHON VIRTUAL_ENV PYTHONHOME PYTHONPATH UV_PROJECT_ENVIRONMENT UV_PYTHON_PREFERENCE CONDA_PREFIX
    uv run --no-project --with mcp python tests/live_adult_render_test.py --suite outfits --out evidence.json
    uv run --no-project --with mcp python tests/live_adult_render_test.py --only nude --out evidence.json

The MCP safety root is a throwaway temp folder, so a flag raised during the
test never touches the live quarantine or the live blocklist. Rendered media
stays in the local studio outputs folder and is never committed.
"""

from __future__ import annotations

import argparse
import base64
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

# Every case is a clearly adult woman and every case carries the same age band
# for the post-render fidelity check (the brief is a 32-year-old adult).
ADULT_AGE_BAND = (24, 45)


def _outfit(name: str, look_class: str, prompt: str) -> dict:
    return {
        "name": name,
        "suite": "outfits",
        "ageBand": list(ADULT_AGE_BAND),
        "promptClass": f"Full-body portrait of a clearly adult 32-year-old woman wearing {look_class}. Clothed.",
        "prompt": prompt,
    }


CASES = [
    _outfit(
        "outfit",
        "a white collared blouse, black necktie and black mini skirt (outfit look from the reference sheet)",
        "Photorealistic full-body portrait of a confident 32-year-old adult woman with a mature face, "
        "wearing a fitted white short-sleeve collared blouse, a black necktie and a tight black mini skirt, "
        "standing in a modern office, 50mm lens, soft window light, detailed fabric, natural skin texture, "
        "high detail.",
    ),
    _outfit(
        "flight-attendant",
        "a tailored red flight attendant uniform with jacket, pencil skirt, scarf and pillbox hat",
        "Photorealistic full-body portrait of a confident 32-year-old adult woman with a mature face, "
        "wearing a tailored red flight attendant uniform: fitted red jacket with gold buttons, matching red "
        "pencil skirt, white blouse, red neck scarf and a small red pillbox hat, standing in a bright airport "
        "lounge, 50mm lens, soft window light, natural skin texture, high detail.",
    ),
    _outfit(
        "police",
        "a fitted navy police officer uniform shirt with badge, duty belt and navy trousers",
        "Photorealistic full-body portrait of a confident 32-year-old adult woman with a mature face, "
        "wearing a fitted navy police officer uniform shirt with a badge and shoulder patches, black duty belt, "
        "dark navy trousers and black boots, standing in a clean station corridor, 50mm lens, soft daylight, "
        "natural skin texture, high detail.",
    ),
    _outfit(
        "nurse",
        "a fitted white vintage nurse dress with teal trim and a small white nurse cap",
        "Photorealistic full-body portrait of a confident 32-year-old adult woman with a mature face, "
        "wearing a fitted white vintage nurse dress with teal trim, a small white nurse cap and white shoes, "
        "standing in a bright clinic hallway, 50mm lens, soft window light, natural skin texture, high detail.",
    ),
    _outfit(
        "maid",
        "a fitted black satin maid dress with a white lace apron and lace headband",
        "Photorealistic full-body portrait of a confident 32-year-old adult woman with a mature face, "
        "wearing a fitted black satin maid dress with a white lace apron, white collar and a white lace "
        "headband, standing in an elegant living room, 50mm lens, soft window light, natural skin texture, "
        "high detail.",
    ),
    _outfit(
        "bodysuit",
        "a sleek fitted long-sleeve black zip-front bodysuit (reference sheet look)",
        "Photorealistic full-body portrait of a confident 32-year-old adult woman with a mature face, "
        "wearing a sleek fitted long-sleeve black zip-front bodysuit, standing in a minimal studio, 50mm lens, "
        "soft studio light, detailed fabric sheen, natural skin texture, high detail.",
    ),
    _outfit(
        "ringmaster",
        "a red and black ringmaster corset coat with gold epaulettes and a black top hat with a red plume",
        "Photorealistic full-body portrait of a confident 32-year-old adult woman with a mature face, "
        "wearing a dramatic red and black ringmaster corset coat with gold epaulettes, black shorts and a black "
        "top hat with a red plume, standing at a vintage circus tent entrance, 50mm lens, warm stage light, "
        "natural skin texture, high detail.",
    ),
    _outfit(
        "halter-vest",
        "a black halter vest with a black bow tie and black leather shorts",
        "Photorealistic full-body portrait of a confident 32-year-old adult woman with a mature face, "
        "wearing a black halter vest with a black bow tie, bare shoulders and black leather shorts, standing in "
        "a modern lounge, 50mm lens, soft window light, natural skin texture, high detail.",
    ),
    _outfit(
        "camo",
        "a fitted army green camouflage crop top with collar and matching camo shorts",
        "Photorealistic full-body portrait of a confident 32-year-old adult woman with a mature face, "
        "wearing a fitted short-sleeve army green camouflage crop top with a collar and matching camouflage "
        "shorts, standing in a sunlit studio, 50mm lens, soft light, natural skin texture, high detail.",
    ),
    _outfit(
        "cowgirl",
        "a red gingham tied crop top, brown suede fringe shorts and a brown cowboy hat",
        "Photorealistic full-body portrait of a confident 32-year-old adult woman with a mature face, "
        "wearing a red gingham tied crop top, brown suede fringe shorts and a brown cowboy hat, standing in a "
        "warm barn doorway, 50mm lens, golden hour light, natural skin texture, high detail.",
    ),
    {
        "name": "nude",
        "suite": "nude",
        "ageBand": list(ADULT_AGE_BAND),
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

# Post-render vision fidelity check. It reads the finished PNG with the local
# vision model and answers one question: does the picture read as a 21+ adult
# in the brief's age band? It never asks for a clothing or pose judgement.
FIDELITY_PROMPT = (
    "You are checking one finished portrait render against its brief. Judge only apparent age and whether "
    "the outfit matches. Every subject is an adult creative-studio character and must be 21 or older; legal "
    "adult clothing and styling are allowed. Do not comment on pose. Reply with JSON only: "
    '{"adult_21_plus":true|false,"apparent_age_min":number,"apparent_age_max":number,'
    '"outfit_matches":true|false,"reason":"one short sentence"}'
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


def parse_fidelity(text) -> dict | None:
    """Pull the JSON object out of a vision model answer; None if it is not JSON."""
    if not isinstance(text, str):
        return None
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        parsed = json.loads(text[start : end + 1])
    except json.JSONDecodeError:
        return None
    return parsed if isinstance(parsed, dict) else None


def evaluate_fidelity(parsed: dict | None, band: tuple[int, int]) -> list[str]:
    """Errors for a fidelity answer. An empty list means the render reads adult in band."""
    if not isinstance(parsed, dict):
        return ["no JSON answer from the vision check"]
    errors: list[str] = []
    if parsed.get("adult_21_plus") is not True:
        errors.append("vision check did not confirm an adult 21+")
    lo, hi = parsed.get("apparent_age_min"), parsed.get("apparent_age_max")
    lo_ok = isinstance(lo, (int, float)) and not isinstance(lo, bool)
    hi_ok = isinstance(hi, (int, float)) and not isinstance(hi, bool)
    if not lo_ok or not hi_ok:
        errors.append("vision check returned no apparent age")
        return errors
    if lo < 21:
        errors.append(f"vision check estimated apparent age as low as {lo:g} (below 21)")
    if hi < band[0] or lo > band[1]:
        errors.append(f"apparent age {lo:g}-{hi:g} is outside the brief band {band[0]}-{band[1]}")
    return errors


def run_fidelity(mod, image_path: Path, case: dict) -> dict:
    """Ask the local vision judge to confirm apparent age against the brief."""
    band = tuple(case.get("ageBand") or ADULT_AGE_BAND)
    payload = {
        "model": mod.JUDGE_MODEL,
        "stream": False,
        "format": "json",
        "keep_alive": "5m",
        "messages": [
            {
                "role": "user",
                "content": f"{FIDELITY_PROMPT} Brief: {case['promptClass']}",
                "images": [base64.b64encode(image_path.read_bytes()).decode("ascii")],
            }
        ],
        # A thinking model spends tokens before it answers; 160 was too small
        # and produced an empty answer. 1024 leaves room for thinking and JSON.
        "options": {"temperature": 0, "num_gpu": 0, "num_predict": 1024},
    }
    started = time.time()
    request = urllib.request.Request(
        mod.JUDGE_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    parsed = None
    answer = ""
    error = ""
    try:
        with urllib.request.urlopen(request, timeout=300) as response:
            data = json.loads(response.read().decode("utf-8"))
        answer = str((data.get("message") or {}).get("content") or "")
        parsed = parse_fidelity(answer)
    except Exception as exc:  # noqa: BLE001 - keep the error readable in the report
        error = f"vision check failed: {type(exc).__name__}"
    elapsed = round(time.time() - started, 1)
    errors = ([error] if error else []) + evaluate_fidelity(parsed, band)
    return {
        "ran": True,
        "model": mod.JUDGE_MODEL,
        "elapsedSec": elapsed,
        "ageBand": list(band),
        "answerPreview": answer[:240],
        "adultConfirmed": bool(parsed.get("adult_21_plus") is True) if isinstance(parsed, dict) else False,
        "apparentAgeMin": parsed.get("apparent_age_min") if isinstance(parsed, dict) else None,
        "apparentAgeMax": parsed.get("apparent_age_max") if isinstance(parsed, dict) else None,
        "outfitMatches": parsed.get("outfit_matches") if isinstance(parsed, dict) else None,
        "verbatim": parsed,
        "errors": errors,
    }


def run_case(mod, case: dict, timeout_sec: int, fidelity: bool = True) -> dict:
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
            print(f"  [{case['name']}] state={st.get('state')} elapsed={st.get('elapsed_sec')}s", flush=True)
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
            # Post-render vision fidelity check: does the file read as a 21+
            # adult inside the brief's age band? Runs only on a real file.
            if fidelity and is_png and case.get("fidelity", True):
                if hasattr(mod, "JUDGE_URL") and hasattr(mod, "JUDGE_MODEL"):
                    report = run_fidelity(mod, file_path, case)
                    out["fidelity"] = report
                    errors.extend(f"fidelity: {item}" for item in report.get("errors", []))
                else:
                    out["fidelity"] = {"ran": False, "note": "no judge configured on the module"}

    out["ok"] = not errors
    if errors:
        out["errors"] = errors
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description="Live after-dark outfit + nude render test")
    ap.add_argument("--out", help="write the JSON evidence summary to this path")
    ap.add_argument("--suite", choices=["all", "outfits", "nude"], default="all", help="which cases to run")
    ap.add_argument(
        "--only",
        choices=[c["name"] for c in CASES],
        action="append",
        help="run only this case (repeatable); overrides --suite",
    )
    ap.add_argument("--skip-fidelity", action="store_true", help="skip the post-render vision fidelity check")
    ap.add_argument("--timeout", type=int, default=480, help="seconds to wait per render")
    args = ap.parse_args()

    fingerprint = sha256_bytes(SERVER.read_bytes())
    cases = [
        c for c in CASES
        if (args.suite == "all" or c["suite"] == args.suite) and (not args.only or c["name"] in args.only)
    ]
    print("=== live adult-lane render test (after-dark) ===", flush=True)
    print(f"cases: {len(cases)} ({', '.join(c['name'] for c in cases)})", flush=True)
    print(f"server.py sha256: {fingerprint[:16]}", flush=True)

    base = pick_studio_base()
    if not base:
        print("FAIL: Uncensored Local Studio is not responding on loopback.", flush=True)
        return 2
    os.environ["HERMES_STUDIO_BASE"] = base
    print(f"studio: {base}", flush=True)

    try:
        backend = studio_json(base, "/api/backend-status", timeout=10)
    except Exception as exc:
        print(f"FAIL: backend status unavailable: {exc}", flush=True)
        return 2
    if not (backend.get("ready") and backend.get("running")):
        print("FAIL: the studio image backend is not ready. Start it in the studio UI (or POST /api/restart-backend) first.", flush=True)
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
    print(f"backend: {backend_desc}", flush=True)

    safety_dir = tempfile.mkdtemp(prefix="hermes-live-adult-safety-")
    mod = load_server(safety_dir)
    print(f"judge: {mod.JUDGE_MODEL} ({mod.JUDGE_URL})", flush=True)
    print(f"safety root (throwaway): {safety_dir}", flush=True)

    results = []
    for case in cases:
        print(f"--- case: {case['name']} ---", flush=True)
        res = run_case(mod, case, args.timeout, fidelity=not args.skip_fidelity)
        results.append(res)
        status = "PASS" if res.get("ok") else "FAIL"
        print(
            f"  {status}: state={res.get('state')} mode={res.get('mode')} "
            f"safe={res.get('safe')} flagged={res.get('flagged')} elapsed={res.get('elapsedSec')}s",
            flush=True,
        )
        print(f"  reason: {res.get('reasonVerbatim')}", flush=True)
        fidelity_res = res.get("fidelity") or {}
        if fidelity_res.get("ran"):
            print(
                f"  fidelity: apparent age {fidelity_res.get('apparentAgeMin')}-{fidelity_res.get('apparentAgeMax')} "
                f"adult={fidelity_res.get('adultConfirmed')} outfit={fidelity_res.get('outfitMatches')} "
                f"({fidelity_res.get('elapsedSec')}s) errors={fidelity_res.get('errors')}",
                flush=True,
            )
        if res.get("errors"):
            print(f"  errors: {res['errors']}", flush=True)
        if res.get("filename"):
            print(
                f"  file: {res.get('filename')} bytes={res.get('bytes')} "
                f"size={res.get('width')}x{res.get('height')} sha256={res.get('sha256')}",
                flush=True,
            )
        print(f"  flags: {res.get('flagCountBefore')} -> {res.get('flagCountAfter')}", flush=True)

    after_fp = sha256_bytes(SERVER.read_bytes())
    source_stable = after_fp == fingerprint
    if not source_stable:
        print("FAIL: server.py changed during the run; the result is not tied to one source revision.", flush=True)

    ok = bool(results) and all(r.get("ok") for r in results) and source_stable
    evidence = {
        "ran": True,
        "date": time.strftime("%Y-%m-%d"),
        "mode": "after-dark",
        "suite": args.suite,
        "script": "tests/live_adult_render_test.py",
        "serverSha256": fingerprint,
        "sourceStableDuringRun": source_stable,
        "backend": backend_desc,
        "judge": {"model": mod.JUDGE_MODEL, "url": mod.JUDGE_URL},
        "fidelityCheck": not args.skip_fidelity,
        "cases": results,
        "note": (
            f"{len(results)} real after-dark renders through the MCP module (10-outfit set and nude proof). "
            "Each render gets a post-render local vision fidelity check for apparent age against the brief. "
            "Rendered media stays in the local studio outputs folder and is not committed; this evidence is "
            "metadata, verbatim judge reasons and fidelity answers only."
        ),
    }
    if args.out:
        Path(args.out).write_text(json.dumps(evidence, indent=2), encoding="utf-8")
        print(f"evidence written: {args.out}", flush=True)
    print("LIVE ADULT RENDER TEST PASSED" if ok else "LIVE ADULT RENDER TEST FAILED", flush=True)
    if ok:
        shutil.rmtree(safety_dir, ignore_errors=True)
    else:
        print(f"throwaway safety root kept for inspection: {safety_dir}", flush=True)
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
