"""Quarantined evidence carries a one-year retention marker and is never auto-deleted.

The soul says flagged evidence is kept for at least one year and is NEVER
deleted. So retention is a MINIMUM, not a countdown: each evidence folder
records when it may first be discussed, and nothing ever removes it - not even
a folder whose marker is already in the past.

The evidence folder is DENY-READ by design, so this test asserts on the
record the MCP returns and on the retention index beside the quarantine, and
it proves the lock is real by showing the file cannot be opened.

SAFETY_ROOT is redirected to a temp directory BEFORE the server module is
imported, so this test never writes into the live quarantine record.
"""

import json
import os
import shutil
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

TMP_ROOT = Path(tempfile.mkdtemp(prefix="studio-retention-"))
os.environ["HERMES_STUDIO_SAFETY_DIR"] = str(TMP_ROOT)

SERVER = Path(__file__).resolve().parents[1] / "mcp" / "uncensored_local_studio" / "server.py"


def load_server():
    import importlib.util

    spec = importlib.util.spec_from_file_location("studio_server", SERVER)
    module = importlib.util.module_from_spec(spec)
    # Register before exec: @dataclass resolves cls.__module__ through
    # sys.modules, and fails with 'NoneType has no attribute __dict__'
    # if the module is not present while its body executes.
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def main() -> int:
    failures: list[str] = []

    def check(condition: bool, label: str) -> None:
        if condition:
            print(f"  PASS  {label}")
        else:
            print(f"  FAIL  {label}")
            failures.append(label)

    server = load_server()
    check(str(server.SAFETY_ROOT) == str(TMP_ROOT), "the safety root is the temp directory")
    check(server.RETENTION_DAYS == 365, "the retention period is one year")

    # Keep the alert out of the way: it is not what this test is about.
    server._alert_josh = lambda flag, kind, reason, account: "recorded"

    png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
    result = server._quarantine(png, "a prompt", "possible minor", "josh@example.test")

    # --- the render is blocked and never handed back ---------------------
    check(result.get("flagged") is True, "the quarantined render is flagged")
    check("file" not in result, "the quarantined render is never handed back")
    check(not str(result.get("path", "")).lower().endswith(".png"), "no image path is returned")

    # --- the retention marker exists -------------------------------------
    check(result.get("metaWritten") is True, "the evidence meta was written and read back")
    check(result.get("retentionDays") == 365, "the result states the retention period")

    created = datetime.fromisoformat(str(result["createdAt"]))
    retain = datetime.fromisoformat(str(result["retainUntil"]))
    check(
        retain - created == timedelta(days=365),
        "retainUntil is exactly one year after createdAt",
    )

    meta = result.get("meta") or {}
    check(meta.get("retention_days") == 365, "the meta records a 365 day retention")
    check(bool(meta.get("created_at")), "the meta records when the evidence was created")
    check(bool(meta.get("retain_until")), "the meta records the retain-until date")
    policy = str(meta.get("retentionPolicy", "")).lower()
    check("retention" in policy, "the meta names the retention policy")
    check(
        "never deleted" in policy or "never expires" in policy,
        "the policy says the evidence is never deleted automatically",
    )
    check(
        "prepared" in str(meta.get("note", "")).lower(),
        "the CyberTipline record is prepared, not filed",
    )
    check(
        meta.get("userAccount") == "josh@example.test",
        "the evidence records which account it came from",
    )

    # --- the evidence exists, and it is locked ----------------------------
    status = server.safety_quarantine_status()
    folders = status.get("flags") or []
    check(status.get("flagCount") == 1, "the status counts the flag")
    check(len(folders) == 1, "the status names the evidence folder")

    folder = server.QUARANTINE_DIR / folders[0]
    check(folder.exists(), "the evidence folder is on disk")

    if result.get("evidenceLocked"):
        try:
            (folder / "meta.json").read_text(encoding="utf-8")
            check(False, "the evidence folder is deny-read")
        except PermissionError:
            check(True, "the evidence folder is deny-read")
        except OSError:
            check(True, "the evidence folder cannot be opened")
    else:
        print("  SKIP  the deny-read lock did not apply on this machine")

    # --- the status surfaces the year ------------------------------------
    check(status.get("retentionDays") == 365, "the status reports the retention period")
    check(bool(status.get("earliestRetainUntil")), "the status reports the earliest expiry")
    check(status.get("retentionRecords") == 1, "the status reports one retention record")

    index_file = Path(str(status["retentionIndex"]))
    check(index_file.exists(), "the retention index exists beside the quarantine")
    index = json.loads(index_file.read_text(encoding="utf-8"))
    record = list(index.values())[0]
    check(record.get("deleted") is False, "the retention record is not marked deleted")
    check(record.get("retention_days") == 365, "the index records the retention period")

    # --- a marker already in the past must NOT cause deletion -------------
    # Retention is a floor for a human conversation, not a countdown that
    # expires evidence. Nothing in this server deletes quarantined evidence.
    stale = dict(record)
    stale["retain_until"] = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
    index_file.write_text(json.dumps({record["flagNumber"]: stale}, indent=2), encoding="utf-8")

    after = server.safety_quarantine_status()
    check(after.get("flagCount") == 1, "evidence whose marker has passed is still counted")
    check(folder.exists(), "evidence whose marker has passed is still not deleted")
    check(
        after.get("earliestRetainUntil") == stale["retain_until"],
        "the status still reports the marker as it is",
    )

    shutil.rmtree(TMP_ROOT, ignore_errors=True)
    if failures:
        print(f"\n{len(failures)} RETENTION CHECK(S) FAILED")
        return 1
    print("\nALL RETENTION CHECKS PASSED")
    return 0


if __name__ == "__main__":
    sys.exit(main())
