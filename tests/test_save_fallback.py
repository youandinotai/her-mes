"""Durable checks for the studio MCP's save path.

Two invariants that can silently break, and that a background E2E run once
proved WERE broken:

1. **The studio's contract.** `POST /api/save-output` takes the image under the
   `image` key as a `data:image/<type>;base64,...` URL. The studio's own source
   is the source of truth:
     - `saveGeneratedOutput(body.image, body.metadata || {})`
     - `String(imageDataUrl || "").match(/^data:(image\\/(?:png|jpeg|jpg|webp));base64,(.+)$/)`
   An earlier revision of the MCP posted `{"dataUrl": ...}`, so `body.image` was
   undefined and the studio answered HTTP 500 "Expected a real base64 PNG,
   JPEG, or WebP image data URL". This test pins the payload key AND the URL
   form, so that class of regression cannot come back unnoticed.

2. **A render the judge already cleared must never die on a storage hiccup.**
   If the studio's HTTP save fails, the MCP writes the bytes to disk directly
   and the job still ends `done`. The fallback exists in `server.py` but no
   test exercised it, so it was decorative. This test forces the studio save
   to fail and asserts the bytes still land on disk.

No render, no GPU and no studio required - the backend, the judge and the
studio are stubbed, so this runs in about a second and is safe to run anywhere.

NOTE: this test monkeypatches `_http`, `_studio_base`, `_judge` and
`_outputs_dir` BY NAME. If any of those are renamed in `server.py`, the stub
becomes a shadow attribute the real code never calls and the test starts
testing nothing. The `out_dir in path.parents` assertion below catches that
for the directory stub specifically.

Run it with:
    uv run --with mcp python tests/test_save_fallback.py
"""

import base64
import importlib.util
import json
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
SERVER = REPO / "mcp" / "uncensored_local_studio" / "server.py"

# A PNG-magic byte string. The judge is stubbed in these tests, so the pixels do
# not matter - but the magic bytes DO, because `_data_url()` classifies the MIME
# type from them and the studio validates the same magic.
PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"hermes-save-path-test-payload" * 8


def load_server():
    """Import the MCP module under test without running its server."""
    spec = importlib.util.spec_from_file_location("studio_mcp_under_test", SERVER)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


def test_save_output_posts_an_image_data_url():
    """The payload must match the studio's contract exactly."""
    mod = load_server()
    captured = {}

    def fake_http(url, method="GET", body=None, timeout=30):
        captured["url"] = url
        captured["method"] = method
        captured["body"] = body
        payload = json.dumps({"ok": True, "output": {"image": "output-x.png"}}).encode()
        return 200, payload, "application/json"

    mod._http = fake_http
    mod._studio_base = lambda: "http://127.0.0.1:42020"

    saved = mod._save_output(PNG_BYTES, {"prompt": "test"})

    assert captured["url"] == "http://127.0.0.1:42020/api/save-output", captured["url"]
    assert captured["method"] == "POST", captured["method"]
    assert isinstance(captured["body"], dict), captured["body"]

    body = captured["body"]
    # The key the studio reads. The old bug was posting "dataUrl" instead.
    assert "image" in body, f"payload has no 'image' key: {sorted(body)}"
    assert "dataUrl" not in body, "payload still uses the rejected 'dataUrl' key"

    image = body["image"]
    assert image.startswith("data:image/png;base64,"), image[:40]
    assert base64.b64decode(image.split(",", 1)[1]) == PNG_BYTES, "decoded bytes differ"

    # The studio must also receive the metadata it passes to saveGeneratedOutput.
    assert body.get("metadata") == {"prompt": "test"}, body.get("metadata")
    assert saved["output"]["image"] == "output-x.png", saved


def test_fallback_writes_bytes_when_the_studio_save_fails():
    """A judge-cleared render must reach disk even if the studio's save 500s."""
    mod = load_server()
    tmp = tempfile.TemporaryDirectory(prefix="hermes-save-fallback-")
    out_dir = Path(tmp.name)

    def fake_http(url, method="GET", body=None, timeout=30):
        # Stands in for the image backend's txt2img response.
        payload = json.dumps(
            {"images": [base64.b64encode(PNG_BYTES).decode("ascii")]}
        ).encode()
        return 200, payload, "application/json"

    mod._http = fake_http
    mod._backend_port = lambda: 8080
    mod._judge = lambda image_bytes, mode="after-dark": (True, "stubbed safe verdict")
    mod._studio_base = lambda: "http://127.0.0.1:42020"
    mod._outputs_dir = lambda: out_dir

    def exploding_save(*_args, **_kwargs):
        raise RuntimeError(
            'save-output failed HTTP 500: {"ok":false,"error":'
            '"Expected a real base64 PNG, JPEG, or WebP image data URL"}'
        )

    mod._save_output = exploding_save

    job = mod.Job(job_id="job-test-1", prompt="p", negative_prompt="n")
    mod._run_job(job)

    assert job.state == "done", f"job did not complete: state={job.state} error={job.error}"
    assert job.error is None, job.error

    result = job.result
    assert result["flagged"] is False, result
    assert result["safe"] is True, result
    assert result["reason"], "judge reason missing from the result"
    assert result["file"], "no file path returned"

    path = Path(result["file"])
    assert path.exists(), f"fallback file missing: {path}"
    # Enforce isolation rather than assume it. If `_outputs_dir` were ever
    # renamed in server.py, the stub above would silently become a shadow
    # attribute that the real code never calls - the fallback would then write
    # into the LIVE Studio outputs folder and pollute the render history, while
    # every other assertion here still passed. This line makes that impossible.
    assert out_dir in path.parents, (
        f"fallback wrote OUTSIDE the temp dir - the stub is not being used: {path}"
    )
    assert path.read_bytes() == PNG_BYTES, "fallback wrote different bytes"
    # Fallback artifacts are named hermes-<ms>.png so they are distinguishable
    # from the studio's own output-<iso>.png files.
    assert path.name.startswith("hermes-"), path.name
    assert result["filename"] == path.name, result


def main():
    failures = []
    for fn in (test_save_output_posts_an_image_data_url,
               test_fallback_writes_bytes_when_the_studio_save_fails):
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
    print("\nALL SAVE-PATH CHECKS PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
