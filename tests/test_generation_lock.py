"""Pin the invariant that generation is serialized.

One GPU, one sd-vulkan backend on :8080, one ollama judge on :11434. The
Studio backend is not a queue with capacity, so two concurrent generations
contend for the GPU and can fail each other. `server.py` therefore holds
`GENERATION_LOCK` for a job's whole lifetime.

This test stubs the backend so it can observe concurrency directly, then
asserts both halves of the invariant:

  * the backend is never called by two jobs at once (max concurrency == 1)
  * BOTH jobs still reach "done" - serializing must not starve either one

It runs in about a second and needs no GPU, no Studio and no judge.

Run it with:
    uv run --with mcp python tests/test_generation_lock.py
"""

import base64
import importlib.util
import json
import sys
import tempfile
import threading
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
SERVER = REPO / "mcp" / "uncensored_local_studio" / "server.py"

PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"hermes-generation-lock-test" * 8


def load_server():
    """Import the MCP module under test without running its server."""
    spec = importlib.util.spec_from_file_location("studio_mcp_under_test", SERVER)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


def test_two_concurrent_jobs_are_serialized_and_both_succeed():
    mod = load_server()
    out_dir = Path(tempfile.mkdtemp(prefix="hermes-generation-lock-"))

    counter_lock = threading.Lock()
    in_flight = 0
    max_in_flight = 0

    def fake_http(url, method="GET", body=None, timeout=30):
        nonlocal in_flight, max_in_flight
        with counter_lock:
            in_flight += 1
            max_in_flight = max(max_in_flight, in_flight)
        try:
            # Stand in for the GPU. A render takes real time, and overlapping
            # renders are exactly what the lock must prevent.
            time.sleep(0.35)
            payload = json.dumps(
                {"images": [base64.b64encode(PNG_BYTES).decode("ascii")]}
            ).encode()
            return 200, payload, "application/json"
        finally:
            with counter_lock:
                in_flight -= 1

    mod._http = fake_http
    mod._backend_port = lambda: 8080
    mod._judge = lambda image_bytes, mode="after-dark": (True, "stubbed safe verdict")
    mod._studio_base = lambda: "http://127.0.0.1:42020"
    mod._outputs_dir = lambda: out_dir
    mod._save_output = lambda image_bytes, metadata: {"output": {"image": "output-x.png"}}

    job_a = mod.Job(job_id="job-lock-a", prompt="a", negative_prompt="n")
    job_b = mod.Job(job_id="job-lock-b", prompt="b", negative_prompt="n")

    threads = [threading.Thread(target=mod._run_job, args=(j,)) for j in (job_a, job_b)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=60)

    assert not any(t.is_alive() for t in threads), "a job thread never finished"
    for j in (job_a, job_b):
        assert j.state == "done", f"{j.job_id} ended {j.state}: {j.error}"
        assert j.error is None, j.error
        assert j.result and j.result.get("safe") is True, j.result
        # Isolation: the result path must stay inside the temp dir.
        assert out_dir in Path(j.result["file"]).parents, j.result["file"]

    assert max_in_flight == 1, (
        f"the backend was called by {max_in_flight} jobs at once - generation "
        f"is not serialized"
    )


def main():
    failures = []
    for fn in (test_two_concurrent_jobs_are_serialized_and_both_succeed,):
        try:
            fn()
            print(f"PASS: {fn.__name__}")
        except AssertionError as exc:
            print(f"FAIL: {fn.__name__}: {exc}")
            failures.append(fn.__name__)
        except Exception as exc:  # noqa: BLE001 - report and keep going
            print(f"ERROR: {fn.__name__}: {type(exc).__name__}: {exc}")
            failures.append(fn.__name__)

    if failures:
        print(f"\n{len(failures)} CHECK(S) FAILED: {', '.join(failures)}")
        return 1
    print("\nALL GENERATION-LOCK CHECKS PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
