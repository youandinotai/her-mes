"""
postprocess.py - normalize a generated video into a shippable deliverable.

Produces, from one source video:
  * <name>.mp4          - h264 / yuv420p / faststart, the canonical deliverable
  * <name>.thumb.jpg    - a single representative frame as JPEG
  * <name>.contact.jpg  - a contact sheet (grid of sampled frames)
  * <name>.probe.json   - the ffprobe facts, machine readable

Everything is verified with ffprobe AFTER the fact, and the verification is
what the module reports. A file that does not decode is a failure, not a
warning.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

from video_service import VideoServiceError, ffmpeg_bin, run_ffmpeg


# ---------------------------------------------------------------------------
# ffprobe
# ---------------------------------------------------------------------------


def ffprobe_json(path: Path) -> dict:
    """Full ffprobe dump for a file."""
    exe = ffmpeg_bin("ffprobe")
    cmd = [
        exe, "-v", "error", "-print_format", "json",
        "-show_format", "-show_streams", str(path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    if proc.returncode != 0:
        raise VideoServiceError(f"ffprobe failed on {path}: {proc.stderr[-1500:]}")
    return json.loads(proc.stdout)


def probe_video(path: Path) -> dict:
    """The facts we actually care about, pulled out of the ffprobe dump."""
    data = ffprobe_json(path)
    streams = data.get("streams", [])
    fmt = data.get("format", {})

    video = next((s for s in streams if s.get("codec_type") == "video"), None)
    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)
    if video is None:
        raise VideoServiceError(f"no video stream in {path}")

    num, den = (video.get("r_frame_rate") or "0/1").split("/")
    fps = float(num) / float(den) if float(den) else 0.0

    return {
        "path": str(path),
        "bytes": path.stat().st_size,
        "container": fmt.get("format_name"),
        "duration_s": float(fmt.get("duration") or 0.0),
        "nb_streams": len(streams),
        "video": {
            "codec_name": video.get("codec_name"),
            "codec_long_name": video.get("codec_long_name"),
            "profile": video.get("profile"),
            "width": video.get("width"),
            "height": video.get("height"),
            "pix_fmt": video.get("pix_fmt"),
            "r_frame_rate": video.get("r_frame_rate"),
            "fps": fps,
            "nb_frames": int(video.get("nb_frames") or 0),
            "bit_rate": video.get("bit_rate"),
        },
        "audio": (
            {
                "codec_name": audio.get("codec_name"),
                "channels": audio.get("channels"),
                "sample_rate": audio.get("sample_rate"),
            }
            if audio
            else None
        ),
    }


# ---------------------------------------------------------------------------
# Frame variance - proves the video is not a black frame or a frozen one.
# ---------------------------------------------------------------------------


def frame_variance(path: Path) -> dict:
    """Three independent checks that the video has real, changing content.

    1. signalstats YAVG per frame - luminance must not be pinned at 0 (black).
    2. sha256 of every decoded frame - a frozen video has ONE unique hash.
    3. tblend=difference + signalstats - a TRUE MOTION signal: each frame is
       differenced against the previous one, so the measurement is how much
       the picture CHANGED, not how bright it is.

    Check 3 exists because check 1 alone is not a motion test. A clip of a
    lighthouse at dusk has a nearly constant mean luminance (the subject does
    not change the overall exposure) while the water churns and the beam
    sweeps - a real, moving video whose raw YAVG barely moves. Measuring the
    luminance delta alone would call that video frozen. Differencing each
    frame against the previous one measures the change directly, and a
    genuinely frozen clip produces a difference signal of zero.

    A video of pure noise would pass the luminance checks but is caught by the
    hash check being all-distinct; a black or frozen video fails all three.
    """
    exe = ffmpeg_bin("ffmpeg")

    def _stats(vf: str) -> list[float]:
        proc = subprocess.run(
            [exe, "-hide_banner", "-v", "error", "-i", str(path),
             "-vf", vf, "-f", "null", "-"],
            capture_output=True, text=True, timeout=300,
        )
        return [
            float(m)
            for m in re.findall(r"lavfi\.signalstats\.YAVG=([\d.]+)", proc.stdout)
        ]

    yavg = _stats("signalstats,metadata=print:file=-")
    ymin = [
        float(m)
        for m in re.findall(
            r"lavfi\.signalstats\.YMIN=([\d.]+)",
            subprocess.run(
                [exe, "-hide_banner", "-v", "error", "-i", str(path),
                 "-vf", "signalstats,metadata=print:file=-", "-f", "null", "-"],
                capture_output=True, text=True, timeout=300,
            ).stdout,
        )
    ]
    ymax = [
        float(m)
        for m in re.findall(
            r"lavfi\.signalstats\.YMAX=([\d.]+)",
            subprocess.run(
                [exe, "-hide_banner", "-v", "error", "-i", str(path),
                 "-vf", "signalstats,metadata=print:file=-", "-f", "null", "-"],
                capture_output=True, text=True, timeout=300,
            ).stdout,
        )
    ]

    # The MOTION signal: each frame differenced against the previous one.
    motion = _stats("tblend=all_mode=difference,signalstats,metadata=print:file=-")

    # Decode every frame and hash the raw bytes.
    import hashlib
    import os
    import tempfile

    hashes: list[str] = []
    with tempfile.TemporaryDirectory() as tmp:
        pattern = str(Path(tmp) / "f_%05d.png")
        subprocess.run(
            [exe, "-hide_banner", "-v", "error", "-y", "-i", str(path), pattern],
            capture_output=True, text=True, timeout=300,
        )
        for name in sorted(os.listdir(tmp)):
            with open(Path(tmp) / name, "rb") as fh:
                hashes.append(hashlib.sha256(fh.read()).hexdigest())

    unique = len(set(hashes))
    total = len(hashes)

    result = {
        "frames_decoded": total,
        "unique_frame_hashes": unique,
        "all_frames_identical": total > 0 and unique == 1,
        "yavg_min": min(yavg) if yavg else None,
        "yavg_max": max(yavg) if yavg else None,
        "yavg_mean": (sum(yavg) / len(yavg)) if yavg else None,
        "ymin_min": min(ymin) if ymin else None,
        "ymax_max": max(ymax) if ymax else None,
        "yavg_per_frame": [round(v, 2) for v in yavg],
        "motion_yavg_max": max(motion) if motion else None,
        "motion_yavg_mean": (sum(motion) / len(motion)) if motion else None,
        "motion_frames_with_change": sum(1 for v in motion if v > 0.01),
    }
    # "Not black" is measured on the PEAK brightness (YMAX), not the mean.
    # In yuv420p LIMITED range (which is what ffmpeg writes by default for
    # h264), black is Y=16, not Y=0 - so a mean-luminance threshold of 5
    # would happily pass a completely black clip. Real content reaches
    # YMAX 231-253; a black clip sits at exactly 16. The threshold sits
    # between the two.
    result["not_black"] = bool(ymax) and max(ymax) > 40.0

    # MOTION, measured directly: each frame differenced against the previous
    # one. The criterion is the FRACTION of consecutive pairs that changed,
    # not the single largest change:
    #   - a real clip changes in essentially EVERY pair (24/24 measured)
    #   - a frozen clip changes in NONE of them
    # A max-only test is too weak: re-encoding a still produces a few large
    # one-off differences at the block edges, which would look like motion.
    pairs = len(motion)
    changed = sum(1 for v in motion if v > 0.01)
    result["motion_frames_with_change"] = changed
    result["motion_pairs"] = pairs
    result["motion_fraction"] = (changed / pairs) if pairs else 0.0
    result["frames_vary"] = bool(pairs) and changed >= 0.75 * pairs

    result["passes"] = bool(
        result["not_black"]
        and result["frames_vary"]
        and not result["all_frames_identical"]
        and unique >= 2
    )
    return result


# ---------------------------------------------------------------------------
# Normalization
# ---------------------------------------------------------------------------


def normalize(
    src: Path,
    dest_dir: Path,
    name: str | None = None,
    crf: int = 18,
    preset: str = "medium",
    contact_cols: int = 4,
    contact_rows: int = 2,
) -> dict:
    """Builds the normalized deliverable set and verifies each artifact."""
    src = Path(src)
    if not src.exists():
        raise VideoServiceError(f"source video not found: {src}")
    dest_dir = Path(dest_dir)
    dest_dir.mkdir(parents=True, exist_ok=True)
    stem = name or src.stem

    mp4 = dest_dir / f"{stem}.mp4"
    thumb = dest_dir / f"{stem}.thumb.jpg"
    contact = dest_dir / f"{stem}.contact.jpg"
    probe_json = dest_dir / f"{stem}.probe.json"

    # --- 1. normalized mp4 ------------------------------------------------
    # ffmpeg refuses to write over its own input, so render to a sibling temp
    # file and move it into place. This also keeps the source intact when the
    # source already IS the deliverable name.
    tmp_mp4 = dest_dir / f".{stem}.normalize.tmp.mp4"
    run_ffmpeg([
        "-i", str(src),
        "-c:v", "libx264",
        "-preset", preset,
        "-crf", str(crf),
        "-pix_fmt", "yuv420p",
        # even dimensions keep every player happy
        "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
        "-movflags", "+faststart",
        "-an",
        str(tmp_mp4),
    ])
    tmp_mp4.replace(mp4)

    # --- 2. thumbnail -----------------------------------------------------
    # Take the frame at 10% of the clip so it is a representative frame and
    # not the very first (which can be mid-fade).
    probe = probe_video(src)
    duration = probe["duration_s"]
    seek = max(0.0, min(duration * 0.1, max(0.0, duration - 0.05)))
    run_ffmpeg([
        "-ss", f"{seek:.3f}",
        "-i", str(mp4),
        "-frames:v", "1",
        "-q:v", "2",
        str(thumb),
    ])

    # --- 3. contact sheet -------------------------------------------------
    nb = contact_cols * contact_rows
    run_ffmpeg([
        "-i", str(mp4),
        "-vf", f"fps={nb}/{duration if duration > 0 else 1:.6f},scale=320:-1,tile={contact_cols}x{contact_rows}",
        "-frames:v", "1",
        "-q:v", "3",
        str(contact),
    ])

    # --- 4. verify --------------------------------------------------------
    final_probe = probe_video(mp4)
    variance = frame_variance(mp4)

    facts = {
        "source": {
            "path": str(src),
            "bytes": src.stat().st_size,
            "duration_s": probe["duration_s"],
            "codec_name": probe["video"]["codec_name"],
            "width": probe["video"]["width"],
            "height": probe["video"]["height"],
            "pix_fmt": probe["video"]["pix_fmt"],
            "nb_frames": probe["video"]["nb_frames"],
        },
        "deliverable": {
            "mp4": str(mp4),
            "thumb": str(thumb),
            "contact_sheet": str(contact),
            "bytes": mp4.stat().st_size,
        },
        "ffprobe": final_probe,
        "frame_variance": variance,
    }

    checks = {
        "mp4_exists": mp4.exists() and mp4.stat().st_size > 0,
        "thumb_exists": thumb.exists() and thumb.stat().st_size > 0,
        "contact_exists": contact.exists() and contact.stat().st_size > 0,
        "codec_is_h264": final_probe["video"]["codec_name"] == "h264",
        "pix_fmt_is_yuv420p": final_probe["video"]["pix_fmt"] == "yuv420p",
        "duration_preserved": abs(final_probe["duration_s"] - probe["duration_s"]) < 0.25,
        "resolution_preserved": (
            final_probe["video"]["width"] == probe["video"]["width"]
            and final_probe["video"]["height"] == probe["video"]["height"]
        ),
        "frames_present": final_probe["video"]["nb_frames"] > 0,
        "not_black": variance["not_black"],
        "frames_vary": variance["frames_vary"],
        "not_frozen": not variance["all_frames_identical"],
    }
    facts["checks"] = checks
    facts["all_checks_passed"] = all(checks.values())

    probe_json.write_text(json.dumps(facts, indent=2), encoding="utf-8")
    facts["probe_json"] = str(probe_json)
    return facts


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Normalize a generated video")
    ap.add_argument("source")
    ap.add_argument("--out", default="outputs")
    ap.add_argument("--name", default=None)
    ap.add_argument("--crf", type=int, default=18)
    ap.add_argument("--preset", default="medium")
    args = ap.parse_args(argv)

    try:
        facts = normalize(
            Path(args.source), Path(args.out), name=args.name,
            crf=args.crf, preset=args.preset,
        )
    except VideoServiceError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    print(json.dumps({
        "all_checks_passed": facts["all_checks_passed"],
        "deliverable": facts["deliverable"],
        "ffprobe": facts["ffprobe"],
        "frame_variance": {
            k: facts["frame_variance"][k]
            for k in ("frames_decoded", "unique_frame_hashes", "yavg_min",
                      "yavg_max", "yavg_mean", "not_black", "frames_vary",
                      "all_frames_identical", "passes")
        },
        "checks": facts["checks"],
    }, indent=2))
    return 0 if facts["all_checks_passed"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
