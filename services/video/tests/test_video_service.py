"""
tests/test_video_service.py - unit tests for the parts of the video leg that
need no GPU, no network and no model.

These cover the decisions that are easy to get quietly wrong:

  * the sidecar is the artifact filename PLUS the suffix APPENDED, never
    `with_suffix()` (which eats the real extension)
  * the artifact stem carries the prompt HASH and never the prompt text
  * the effective negative prompt is ONE function, so the sidecar records
    the negative that was really sent to the sampler
  * the frame count is 8n+1, enforced before the sampler ever runs
  * the workflow graphs are well-formed API-format graphs whose node types
    all exist in ComfyUI's registry (checked against the live server when it
    is up, skipped when it is not)

Run:  python tests/test_video_service.py
"""

from __future__ import annotations

import json
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import video_service as vs  # noqa: E402

FAILURES: list[str] = []
PASSED = 0


def check(name: str, condition: bool, detail: str = "") -> None:
    global PASSED
    if condition:
        PASSED += 1
        print(f"  ok   {name}")
    else:
        FAILURES.append(f"{name}: {detail}")
        print(f"  FAIL {name} :: {detail}")


def test_sidecar_naming() -> None:
    print("sidecar naming")
    # The bug this guards: with_suffix() replaces the extension.
    check(
        "sidecar keeps the real extension",
        vs.sidecar_path_for(Path("clip.mp4")).name == "clip.mp4.provenance.json",
        vs.sidecar_path_for(Path("clip.mp4")).name,
    )
    check(
        "sidecar of a png keeps the png",
        vs.sidecar_path_for(Path("still.png")).name == "still.png.provenance.json",
        vs.sidecar_path_for(Path("still.png")).name,
    )
    check(
        "sidecar of a name with dots is not truncated",
        vs.sidecar_path_for(Path("a.b.c.mp4")).name == "a.b.c.mp4.provenance.json",
        vs.sidecar_path_for(Path("a.b.c.mp4")).name,
    )
    # with_suffix() would produce this - and it is wrong.
    wrong = Path("clip.mp4").with_suffix(".provenance.json").name
    check(
        "with_suffix() really would have been wrong",
        wrong != vs.sidecar_path_for(Path("clip.mp4")).name,
        f"with_suffix gave {wrong}",
    )


def test_artifact_stem() -> None:
    print("artifact stem")
    prompt = "A lighthouse on a rocky coast at dusk"
    sha = vs.sha256_text(prompt)
    stem = vs.artifact_stem("video", sha, 42)
    check("stem format", stem == f"video-{sha[:16]}-s42", stem)
    check("stem carries no prompt text", prompt[:8] not in stem, stem)
    check("stem is deterministic", stem == vs.artifact_stem("video", sha, 42))
    check(
        "different seed -> different stem",
        stem != vs.artifact_stem("video", sha, 43),
    )
    check(
        "kind is sanitised",
        vs.artifact_stem("weird kind!", sha, 1).startswith("weird-kind-"),
        vs.artifact_stem("weird kind!", sha, 1),
    )


def test_effective_negative() -> None:
    print("effective negative")
    req = vs.VideoRequest(prompt="p", negative_prompt="blurry")
    neg = vs.effective_negative(req)
    check("safety negatives are present", "underage" in neg, neg[:80])
    check("quality negatives are present", "blurry" in neg)
    check("user negative is present", "watermark" in neg)
    check(
        "safety negatives come first",
        neg.index("underage") < neg.index("blurry"),
        "the safety terms must not be diluted by a long user negative",
    )
    # It is deterministic - the sidecar and the graph must agree.
    check("effective negative is stable", vs.effective_negative(req) == neg)

    # A request with no user negative still gets the mandatory ones.
    bare = vs.effective_negative(vs.VideoRequest(prompt="p"))
    check("bare request still gets safety negatives", "underage" in bare)
    check("bare request has no empty segments", ", ," not in bare)


def test_frame_count_rule() -> None:
    print("frame count rule")
    for good in (9, 17, 25, 33, 97):
        try:
            vs.VideoRequest(prompt="p", length=good)
            ok = True
            detail = ""
        except vs.VideoServiceError as exc:
            ok = False
            detail = str(exc)
        check(f"length {good} accepted", ok, detail)
    for bad in (8, 10, 24, 26, 4):
        try:
            vs.VideoRequest(prompt="p", length=bad)
            ok = False
            detail = "was accepted"
        except vs.VideoServiceError as exc:
            ok = True
            detail = ""
        check(f"length {bad} rejected", ok, detail)


def test_request_validation() -> None:
    print("request validation")
    try:
        vs.VideoRequest(prompt="p", mode="wat")
        ok = False
        detail = "bad mode accepted"
    except vs.VideoServiceError:
        ok, detail = True, ""
    check("bad mode rejected", ok, detail)

    try:
        vs.VideoRequest(prompt="p", mode="i2v")
        ok = False
        detail = "i2v without an anchor accepted"
    except vs.VideoServiceError:
        ok, detail = True, ""
    check("i2v without an anchor rejected", ok, detail)


def test_request_stem_property() -> None:
    print("request stem")
    req = vs.VideoRequest(prompt="hello", seed=7, output_dir=Path("out"))
    check(
        "default stem is canonical",
        req.stem == vs.artifact_stem("video", vs.sha256_text("hello"), 7),
        req.stem,
    )
    check("artifact_path is the stem plus .mp4", req.artifact_path.name == f"{req.stem}.mp4")
    named = vs.VideoRequest(prompt="hello", seed=7, output_name="custom")
    check("explicit output_name wins", named.stem == "custom", named.stem)


def test_workflows_are_api_format() -> None:
    print("workflow graphs")
    for wf_name in ("ltxv_text_to_video.json", "ltxv_image_to_video.json"):
        path = ROOT / "workflows" / wf_name
        check(f"{wf_name} exists", path.exists())
        if not path.exists():
            continue
        graph = json.loads(path.read_text(encoding="utf-8"))
        meta = graph.pop("_meta", None)
        check(f"{wf_name} has a _meta block", meta is not None)
        check(f"{wf_name} has nodes", len(graph) > 0)

        # Every node must be a real API-format node.
        ok = True
        detail = ""
        for node_id, node in graph.items():
            if "class_type" not in node or "inputs" not in node:
                ok = False
                detail = f"node {node_id} is not API format"
                break
        check(f"{wf_name} nodes are API format", ok, detail)

        # Every link must point at a node that exists.
        dangling = []
        for node_id, node in graph.items():
            for value in node["inputs"].values():
                if isinstance(value, list) and len(value) == 2 and isinstance(value[0], str):
                    if value[0] not in graph:
                        dangling.append(f"{node_id} -> {value[0]}")
        check(f"{wf_name} has no dangling links", not dangling, str(dangling))

        # Every node must produce a value that something consumes, except the
        # output node. An orphan usually means a typo in a link.
        consumed = set()
        for node in graph.values():
            for value in node["inputs"].values():
                if isinstance(value, list) and len(value) == 2 and isinstance(value[0], str):
                    consumed.add(value[0])
        producers = {nid for nid in graph if nid not in consumed}
        check(
            f"{wf_name} has exactly one output node",
            len(producers) == 1,
            f"output nodes: {sorted(producers)}",
        )

        # The placeholders must all be documented in _meta.
        placeholders = set()
        raw = path.read_text(encoding="utf-8")
        for token in ("<PROMPT>", "<NEGATIVE_PROMPT>", "<SEED>", "<WIDTH>",
                      "<HEIGHT>", "<LENGTH>", "<FPS>", "<STEPS>", "<CFG>",
                      "<FILENAME_PREFIX>", "<ANCHOR_IMAGE>"):
            if token in raw:
                placeholders.add(token)
        documented = set((meta or {}).get("placeholders", {}))
        undocumented = placeholders - documented
        check(
            f"{wf_name} documents every placeholder it uses",
            not undocumented,
            str(undocumented),
        )


def test_workflow_nodes_exist_on_the_server() -> None:
    print("workflow nodes vs the live ComfyUI registry")
    try:
        with urllib.request.urlopen(f"{vs.COMFYUI_URL}/object_info", timeout=60) as resp:
            registry = json.loads(resp.read())
    except Exception as exc:
        print(f"  SKIP ComfyUI is not reachable ({type(exc).__name__}: {exc})")
        return
    check("registry is non-empty", len(registry) > 0)
    for wf_name in ("ltxv_text_to_video.json", "ltxv_image_to_video.json"):
        graph = json.loads((ROOT / "workflows" / wf_name).read_text(encoding="utf-8"))
        graph.pop("_meta", None)
        missing = []
        bad_inputs = []
        for node_id, node in graph.items():
            ct = node["class_type"]
            if ct not in registry:
                missing.append(f"{node_id}:{ct}")
                continue
            spec = registry[ct].get("input", {})
            allowed = set(spec.get("required", {})) | set(spec.get("optional", {}))
            for key in node["inputs"]:
                if key not in allowed:
                    bad_inputs.append(f"{node_id}:{ct}.{key}")
        check(f"{wf_name} uses only existing node types", not missing, str(missing))
        check(f"{wf_name} passes only valid inputs", not bad_inputs, str(bad_inputs))


def test_variance_rejects_bad_clips() -> None:
    """The not-black / not-frozen checks must REJECT bad clips.

    A check that only ever passes is not a check. These synthetic controls
    are built with ffmpeg so the suite proves the detector can say NO:

      * a black clip   -> must fail not_black
      * a frozen clip  -> must fail frames_vary (identical frames)

    The black control also pins down a real trap: in yuv420p LIMITED range
    (ffmpeg's default for h264) black is Y=16, not Y=0, so a mean-luminance
    threshold of 5 would pass a completely black clip.
    """
    print("variance negative controls")
    import shutil
    import subprocess
    import tempfile

    import postprocess

    ff = shutil.which("ffmpeg")
    if not ff:
        print("  SKIP ffmpeg not on PATH")
        return

    # Need one real frame to freeze.
    real = None
    for cand in sorted((ROOT / "outputs").glob("*.mp4")):
        real = cand
        break
    if real is None:
        print("  SKIP no rendered video to derive a frozen control from")
        return

    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        black = tmp / "black.mp4"
        frozen = tmp / "frozen.mp4"
        one = tmp / "one.png"

        subprocess.run(
            [ff, "-hide_banner", "-v", "error", "-y", "-f", "lavfi",
             "-i", "color=c=black:s=256x256:d=1:r=24", "-c:v", "libx264",
             "-pix_fmt", "yuv420p", str(black)],
            capture_output=True, timeout=120,
        )
        # The frozen clip must be BIT-IDENTICAL frame to frame, otherwise
        # lossy re-encoding produces small differences that look like motion.
        # The concat demuxer with -c copy guarantees that.
        one_mp4 = tmp / "one.mp4"
        subprocess.run(
            [ff, "-hide_banner", "-v", "error", "-y", "-i", str(real),
             "-frames:v", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p",
             str(one_mp4)],
            capture_output=True, timeout=120,
        )
        listing = tmp / "frozen_list.txt"
        listing.write_text(f"file '{one_mp4.as_posix()}'\n" * 25, encoding="utf-8")
        subprocess.run(
            [ff, "-hide_banner", "-v", "error", "-y", "-f", "concat", "-safe", "0",
             "-i", str(listing), "-c", "copy", str(frozen)],
            capture_output=True, timeout=120,
        )

        if black.exists():
            v = postprocess.frame_variance(black)
            check("a black clip is rejected", not v["passes"], str(v))
            check("a black clip fails not_black", not v["not_black"],
                  f"ymax_max={v['ymax_max']}")
        else:
            check("the black control was built", False, "ffmpeg produced nothing")

        if frozen.exists():
            v = postprocess.frame_variance(frozen)
            check("a frozen clip is rejected", not v["passes"], str(v))
            check("a frozen clip fails frames_vary", not v["frames_vary"],
                  f"motion_fraction={v.get('motion_fraction')} "
                  f"changed={v.get('motion_frames_with_change')}/{v.get('motion_pairs')}")
            check("a frozen clip has one unique frame hash",
                  v["all_frames_identical"], str(v["unique_frame_hashes"]))
            check("a frozen clip changes in no frame pair",
                  v.get("motion_frames_with_change") == 0,
                  str(v.get("motion_frames_with_change")))
        else:
            check("the frozen control was built", False, "ffmpeg produced nothing")


def test_maestro_probe_is_honest() -> None:
    print("maestro probe")
    ok, reason = vs.MaestroBackend().available()
    check("probe returns a reason", bool(reason), reason)
    if ok:
        print(f"  note: maestro reports itself usable :: {reason}")
    else:
        check(
            "an unavailable maestro explains itself",
            "no video" in reason.lower() or "unreachable" in reason.lower(),
            reason,
        )


def main() -> int:
    for fn in (
        test_sidecar_naming,
        test_artifact_stem,
        test_effective_negative,
        test_frame_count_rule,
        test_request_validation,
        test_request_stem_property,
        test_workflows_are_api_format,
        test_workflow_nodes_exist_on_the_server,
        test_variance_rejects_bad_clips,
        test_maestro_probe_is_honest,
    ):
        fn()
        print()

    print("=" * 60)
    print(f"passed={PASSED} failed={len(FAILURES)}")
    for f in FAILURES:
        print(f"  FAILURE {f}")
    return 0 if not FAILURES else 1


if __name__ == "__main__":
    raise SystemExit(main())
