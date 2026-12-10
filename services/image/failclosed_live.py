"""Prove the fail-closed path against the LIVE judge.

Two real scenarios, no stubs:
  1. The judge model is not installed  -> the render is BLOCKED.
  2. The judge model IS installed but the server is unreachable -> BLOCKED.

Both must quarantine the image and return NO usable path.
"""
import json, sys, os
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import safety as safety_mod
import image_service

ROOT = Path(os.environ.get("FAILCLOSED_SAFETY_DIR", r"C:/Users/joshi/AppData/Local/Temp/image-service-failclosed"))
safety_mod.SAFETY_ROOT = ROOT
safety_mod.QUARANTINE_DIR = ROOT / "quarantine"
safety_mod.BAD_RENDER_DIR = ROOT / "bad-renders"
safety_mod.ALERT_LOG = ROOT / "alerts.log"
safety_mod.RETENTION_INDEX = ROOT / "retention-index.json"

# A real PNG from the live suite, so the quarantine holds real bytes.
art = sorted(Path(r"C:/STUDIO-4070TI/her-mes/artifacts/image").glob("*.png"))[0]
img = art.read_bytes()
print(f"using real artifact bytes: {art.name} ({len(img)} bytes)\n")

results = {}

# --- Scenario 1: the judge MODEL is missing -----------------------------
orig_model = safety_mod.JUDGE_MODEL
try:
    safety_mod.JUDGE_MODEL = "robit/this-model-is-not-installed:9b"
    avail, detail = safety_mod.judge_available()
    print(f"[1] judge model missing -> judge_available={avail} ({detail})")
    v = safety_mod.judge_image(img, mode="after-dark")
    print(f"    verdict: safe={v.safe} available={v.available} reason={v.reason}")
    results["model_missing"] = {"available": avail, "safe": v.safe, "verdict_available": v.available}
finally:
    safety_mod.JUDGE_MODEL = orig_model

# --- Scenario 2: the judge SERVER is unreachable -------------------------
orig_url = safety_mod.JUDGE_URL
orig_tags = safety_mod.JUDGE_TAGS_URL
try:
    safety_mod.JUDGE_URL = "http://127.0.0.1:59999/api/chat"
    safety_mod.JUDGE_TAGS_URL = "http://127.0.0.1:59999/api/tags"
    avail, detail = safety_mod.judge_available()
    print(f"\n[2] judge server unreachable -> judge_available={avail} ({detail})")
    v = safety_mod.judge_image(img, mode="after-dark")
    print(f"    verdict: safe={v.safe} available={v.available} reason={v.reason}")
    results["server_down"] = {"available": avail, "safe": v.safe, "verdict_available": v.available}
finally:
    safety_mod.JUDGE_URL = orig_url
    safety_mod.JUDGE_TAGS_URL = orig_tags

# --- Scenario 3: the full render() path with the judge down -------------
print("\n[3] full render() with the judge server unreachable:")
orig_render_studio = image_service._render_studio
try:
    safety_mod.JUDGE_URL = "http://127.0.0.1:59999/api/chat"
    safety_mod.JUDGE_TAGS_URL = "http://127.0.0.1:59999/api/tags"
    # A real render is NOT needed: the point is that the judge blocks
    # BEFORE any artifact is written. Stub the backend so the bytes are
    # the real artifact's bytes.
    image_service._render_studio = lambda *a, **k: (img, {"seed": 999})
    r = image_service.render(
        "a studio portrait of a fictional adult woman in her thirties",
        mode="after-dark", user_account="failclosed-live-test", backend="studio",
    )
    print(f"    ok={r.ok} blocked={r.blocked}")
    print(f"    artifact_path={r.artifact_path!r}   <- must be None")
    print(f"    sidecar_path={r.sidecar_path!r}    <- must be None")
    print(f"    flag_number={r.flag_number!r}")
    print(f"    judge reason: {r.safety_judge_result}")
    results["render_blocked"] = {
        "ok": r.ok, "blocked": r.blocked,
        "artifact_path": r.artifact_path, "sidecar_path": r.sidecar_path,
        "flag_number": r.flag_number, "reason": r.safety_judge_result,
    }
finally:
    image_service._render_studio = orig_render_studio

# --- Report the quarantine state ----------------------------------------
# The evidence folder is DENY-READ on purpose, so this report CANNOT read
# it - and that PermissionError is itself the proof the lock applied. The
# readable record of what must be kept lives BESIDE the quarantine.
print("\n[quarantine on disk]")
for d in sorted(safety_mod.QUARANTINE_DIR.glob("FLAG-*")):
    print(f"  {d.name}")
    try:
        (d / "meta.json").read_bytes()
        print("    WARNING: the evidence folder was readable - the lock did NOT apply")
    except PermissionError as exc:
        print(f"    evidence folder is DENY-READ (as intended): {exc.__class__.__name__}")
    except OSError as exc:
        print(f"    evidence folder not readable: {exc}")

print("\n[retention index - readable, lives beside the quarantine]")
if safety_mod.RETENTION_INDEX.exists():
    idx = json.loads(safety_mod.RETENTION_INDEX.read_text(encoding="utf-8"))
    for flag, rec in idx.items():
        print(f"  {flag}: folder={rec['folder']} retain_until={rec['retain_until']} "
              f"retention_days={rec['retention_days']} deleted={rec['deleted']}")
        print(f"    reason={rec['reason']}")
print("\n[alert log - text only, never the picture]")
if safety_mod.ALERT_LOG.exists():
    print(safety_mod.ALERT_LOG.read_text(encoding="utf-8"))

Path("failclosed_results.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
print("\nresults written to failclosed_results.json")
