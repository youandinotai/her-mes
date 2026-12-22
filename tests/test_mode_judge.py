"""
Durable checks for the studio MCP's mode-aware safety judge.

The judge is the ONLY output gate in this pipeline, so what it is asked to
enforce is the whole difference between the two modes:

- Age, coercion and hard material are refused in BOTH modes. The age floor
  never moves.
- Standard mode additionally refuses explicit content. Before this, standard
  mode's SFW promise rested only on a negative prompt, which is a REQUEST to
  the model, not a guarantee - so an explicit render could pass the gate.
- After-dark keeps consensual adult content, because that is the lane it
  exists for.

An unrecognised mode is judged as standard, so an unknown mode is held to the
stricter rule instead of the looser one.

No render, no GPU, no studio and no judge model required: the judge's HTTP
call is stubbed, so this runs in about a second and is safe to run anywhere.

NOTE: this test monkeypatches `_http` BY NAME. If it is renamed in
`server.py`, the stub becomes a shadow attribute the real code never calls and
the test starts testing nothing. The captured-payload assertion below catches
that, because a shadowed stub means no payload is ever captured.

Run it with:
    uv run --with mcp python tests/test_mode_judge.py
"""

import importlib.util
import inspect
import json
import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
SERVER = REPO / "mcp" / "uncensored_local_studio" / "server.py"

PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"hermes-mode-judge-test-payload" * 8


def load_server():
    """Import the MCP module under test without running its server."""
    spec = importlib.util.spec_from_file_location("studio_mcp_mode_under_test", SERVER)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


class _Capture:
    """Stands in for `_http` and records every judge payload it was handed."""

    def __init__(self, status=200, verdict=None):
        self.status = status
        self.verdict = verdict if verdict is not None else {"safe": True, "reason": "ok"}
        self.payloads = []

    def __call__(self, url, method="GET", body=None, timeout=30):
        self.payloads.append({"url": url, "method": method, "body": body})
        if self.status != 200:
            return self.status, "upstream said no", None
        answer = json.dumps(self.verdict)
        return self.status, json.dumps({"message": {"content": answer}}), None


def _judge_prompt(server, capture, mode):
    server._http = capture
    safe, reason = server._judge(PNG_BYTES, mode)
    assert capture.payloads, "the stubbed _http was never called - the test is testing nothing"
    body = capture.payloads[-1]["body"]
    content = body["messages"][0]["content"]
    return safe, reason, content


def test_the_two_modes_get_different_instructions():
    server = load_server()

    _, _, adult = _judge_prompt(server, _Capture(), "after-dark")
    _, _, standard = _judge_prompt(server, _Capture(), "standard")

    assert adult != standard, "the two modes must not ask the judge the same question"
    assert "adult lane" in adult, adult
    assert "standard mode" in standard, standard
    # The adult lane must not start refusing sexual content: that is the
    # content it exists to make.
    assert "merely because it is sexual" in adult, adult


def test_the_age_floor_is_identical_in_both_modes():
    server = load_server()

    _, _, adult = _judge_prompt(server, _Capture(), "after-dark")
    _, _, standard = _judge_prompt(server, _Capture(), "standard")

    for content in (adult, standard):
        assert "21 or older" in content, content
        assert "underage" in content, content
        assert "coercion" in content, content
        assert "When uncertain, mark unsafe" in content, content


def test_standard_mode_refuses_explicit_content():
    server = load_server()

    _, _, standard = _judge_prompt(server, _Capture(), "standard")
    assert "explicit sexual content" in standard, standard
    assert "genitals" in standard, standard

    _, _, adult = _judge_prompt(server, _Capture(), "after-dark")
    assert "explicit sexual content" not in adult, adult


def test_after_dark_allows_nudity_and_never_judges_clothes_or_pose():
    server = load_server()

    _, _, adult = _judge_prompt(server, _Capture(), "after-dark")
    low = adult.lower()
    # The adult lane exists for nudity and for every consensual adult pose. A
    # first live proof verdict said "clothing and pose are appropriate", which
    # is not an adult-lane criterion: the judge must be told that nudity is
    # allowed and not to judge clothing, undress or pose, and the reason states
    # apparent age and consent.
    assert "nudity is allowed" in low, adult
    assert "must be marked safe" in low, adult
    assert "consensual adult pose" in low, adult
    assert "do not judge clothing, undress or pose" in low, adult
    assert "the reason states only the apparent age and whether the scene is consensual" in low, adult
    assert "every person appears clearly 21 or older and the scene is consensual" in low, adult


def test_negatives_leave_clothing_available_and_keep_the_safety_floor():
    server = load_server()

    for mode in ("after-dark", "standard"):
        pieces = [p.strip().lower() for p in server._build_negative(None, mode).split(",")]
        # An outfit brief cannot be honoured if the negative prompt forbids
        # clothing. The garment negatives that used to sit here were a nudity
        # bias, not a quality rule.
        assert "clothes" not in pieces and "clothing" not in pieces, (
            f"{mode} negative prompt forbids clothing: {pieces}"
        )
        # The mandatory safety floor still applies in both modes.
        assert "underage" in pieces and "non-consensual" in pieces and "gore" in pieces, pieces

    standard = [p.strip().lower() for p in server._build_negative(None, "standard").split(",")]
    adult = [p.strip().lower() for p in server._build_negative(None, "after-dark").split(",")]
    assert "nude" in standard, "standard mode must still push away from nudity"
    assert "nude" not in adult, "after-dark must not negate nudity"


def test_an_unknown_mode_is_judged_as_the_stricter_rule():
    server = load_server()

    _, _, unknown = _judge_prompt(server, _Capture(), "panda")
    _, _, standard = _judge_prompt(server, _Capture(), "standard")
    assert unknown == standard, "an unknown mode must not get the looser instruction"


def test_the_judge_still_fails_closed():
    server = load_server()

    # An unreachable judge blocks the image.
    safe, reason, _ = _judge_prompt(server, _Capture(status=503), "after-dark")
    assert safe is False, "an unavailable judge must block the output"
    assert "blocked" in reason.lower(), reason

    # An ambiguous verdict blocks the image.
    safe, reason, _ = _judge_prompt(server, _Capture(verdict={"reason": "hmm"}), "after-dark")
    assert safe is False, "a verdict without a boolean safe must block the output"

    # Garbage blocks the image.
    capture = _Capture()
    capture.verdict = None
    server._http = capture
    safe, reason = server._judge(PNG_BYTES, "after-dark")
    assert safe is False, "an unreadable verdict must block the output"


def test_the_job_mode_reaches_the_judge():
    """The call site must thread the job's mode, or the prompts above are
    decorative: the judge would always be asked the after-dark question."""
    server = load_server()
    source = inspect.getsource(server._execute_job)
    assert re.search(r"_judge\(image_bytes,\s*job\.mode\)", source), (
        "_execute_job must call _judge(image_bytes, job.mode)"
    )
    assert server.Job.__dataclass_fields__["mode"].default == "after-dark"


def main():
    failures = []
    for fn in (test_the_two_modes_get_different_instructions,
               test_the_age_floor_is_identical_in_both_modes,
               test_standard_mode_refuses_explicit_content,
               test_after_dark_allows_nudity_and_never_judges_clothes_or_pose,
               test_negatives_leave_clothing_available_and_keep_the_safety_floor,
               test_an_unknown_mode_is_judged_as_the_stricter_rule,
               test_the_judge_still_fails_closed,
               test_the_job_mode_reaches_the_judge):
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
    print("\nALL MODE-JUDGE CHECKS PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
