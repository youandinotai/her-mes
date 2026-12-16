"""Synthetic converter and motion-adapter tests; no private media is read."""

import json
from pathlib import Path
import struct
import sys

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "studio_node"))

import convert
import mocap


def write_glb(path: Path, *, mesh: bool, animated: bool = True, valid_animation: bool = True) -> None:
    animations = []
    if animated:
        animations = [{
            "channels": [{"sampler": 0, "target": {"node": 0, "path": "rotation"}}]
            if valid_animation else [{}],
            "samplers": [{"input": 0, "output": 0}],
        }]
    document = {
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": "BearRoot"}],
        "animations": animations,
    }
    if mesh:
        document["meshes"] = [{"primitives": []}]
        document["skins"] = [{"joints": [0]}]
    raw = json.dumps(document).encode("utf-8")
    raw += b" " * ((4 - len(raw) % 4) % 4)
    path.write_bytes(
        b"glTF"
        + struct.pack("<II", 2, 12 + 8 + len(raw))
        + struct.pack("<II", len(raw), 0x4E4F534A)
        + raw
    )


def write_chunk(save_dir: Path, frames: int, *, finite=True, animated=True) -> None:
    save_dir.mkdir(parents=True, exist_ok=True)
    pose = np.zeros((frames, 3, 3), dtype=np.float32)
    rotation = np.zeros((frames, 3, 6), dtype=np.float32)
    if not finite:
        pose[0, 0, 0] = np.nan
    np.save(save_dir / "Bear_pose_pred.npy", pose)
    np.save(save_dir / "Bear_rot6d_pred.npy", rotation)
    (save_dir / "Bear_rot6d_pred.bvh").write_text(
        "HIERARCHY\nROOT Bear\nMOTION\nFrames: %d\nFrame Time: 0.066667\n%s"
        % (frames, "0 0 0\n" * frames),
        encoding="utf-8",
    )
    write_glb(save_dir / "Bear_mesh.glb", mesh=True, animated=animated)
    write_glb(save_dir / "Bear_skeleton.glb", mesh=False, animated=animated)


def test_default_video_card_conversion_is_unchanged(monkeypatch):
    monkeypatch.setattr(convert, "_ffmpeg_frame", lambda data, name: b"synthetic-png")
    default = convert.convert("clip.mp4", "video/mp4", b"synthetic", {"stamp": "fixed"})
    explicit = convert.convert(
        "clip.mp4", "video/mp4", b"synthetic", {"stamp": "fixed", "mode": "card"}
    )
    assert default == explicit
    outputs, notes, world = default
    assert [output["kind"] for output in outputs] == ["image", "model", "card", "archive"]
    assert "Full video transcoding is not built in." in notes[0]
    assert world is None


def test_unsupported_input_still_fails_closed():
    with pytest.raises(convert.ConvertError) as caught:
        convert.convert("unknown.bin", "application/octet-stream", b"synthetic")
    assert caught.value.status == 415


def test_decoded_frame_accounting_rejects_missing_frames(tmp_path):
    private_input = tmp_path / "PRIVATE-SENTINEL.mp4"
    private_input.write_bytes(b"synthetic")

    class IncompleteDecoder:
        @staticmethod
        def video_to_frames(input_path, output_dir):
            Path(output_dir).mkdir(parents=True, exist_ok=True)
            (Path(output_dir) / "00000.png").write_bytes(b"synthetic-frame")
            return 2

    with pytest.raises(mocap.MotionConversionError) as caught:
        mocap._prepare_frames(IncompleteDecoder, private_input, tmp_path / "work", 128)
    assert "decoded-frame accounting" in str(caught.value)
    assert "PRIVATE-SENTINEL" not in str(caught.value)
    assert str(tmp_path) not in str(caught.value)


def test_incomplete_chunk_arrays_fail_before_success(tmp_path):
    save_dir = tmp_path / "raw"
    write_chunk(save_dir, frames=2)
    with pytest.raises(mocap.MotionConversionError, match="frame accounting"):
        mocap.validate_chunk(save_dir, 3, tmp_path / "final", 0, 0)


def test_non_finite_arrays_fail_before_success(tmp_path):
    save_dir = tmp_path / "raw"
    write_chunk(save_dir, frames=2, finite=False)
    with pytest.raises(mocap.MotionConversionError, match="finite"):
        mocap.validate_chunk(save_dir, 2, tmp_path / "final", 0, 0)


def test_animated_mesh_and_skeleton_glbs_are_required(tmp_path):
    save_dir = tmp_path / "raw"
    write_chunk(save_dir, frames=2, animated=False)
    with pytest.raises(mocap.MotionConversionError, match="animated mesh"):
        mocap.validate_chunk(save_dir, 2, tmp_path / "final", 0, 0)


def test_bvh_requires_motion_rows_for_every_frame(tmp_path):
    save_dir = tmp_path / "raw"
    write_chunk(save_dir, frames=2)
    (save_dir / "Bear_rot6d_pred.bvh").write_text(
        "HIERARCHY\nROOT Bear\nMOTION\nFrames: 2\nFrame Time: 0.066667\n",
        encoding="utf-8",
    )
    with pytest.raises(mocap.MotionConversionError, match="incomplete frames"):
        mocap.validate_chunk(save_dir, 2, tmp_path / "final", 0, 0)


@pytest.mark.parametrize(
    ("filename", "mesh", "message"),
    [
        ("Bear_mesh.glb", True, "animated mesh"),
        ("Bear_skeleton.glb", False, "skeleton GLB"),
    ],
)
def test_glb_animation_references_are_validated(tmp_path, filename, mesh, message):
    save_dir = tmp_path / "raw"
    write_chunk(save_dir, frames=2)
    write_glb(save_dir / filename, mesh=mesh, valid_animation=False)
    with pytest.raises(mocap.MotionConversionError, match=message):
        mocap.validate_chunk(save_dir, 2, tmp_path / "final", 0, 0)


def test_complete_chunk_has_bear_rigged_chunk_separated_outputs(tmp_path):
    save_dir = tmp_path / "raw"
    write_chunk(save_dir, frames=2)
    result, outputs = mocap.validate_chunk(save_dir, 2, tmp_path / "final", 0, 0)
    assert result["valid"] is True
    assert result["frames"] == 2
    assert result["rig"] == "Bear"
    assert len(outputs) == 5
    assert len(result["outputs"]) == 5
    assert all(name.startswith("chunk-000-") for name in result["outputs"])
    assert (tmp_path / "final" / "chunk-000-mesh.glb").stat().st_size > 0
    assert (tmp_path / "final" / "chunk-000-skeleton.glb").stat().st_size > 0


def test_missing_checkpoints_fail_before_decoding_and_redact_paths(tmp_path, monkeypatch):
    private_root = tmp_path / "PRIVATE-DANCE-LOCATION"
    private_input = tmp_path / "PRIVATE-INPUT.mp4"
    private_input.write_bytes(b"synthetic")
    monkeypatch.setenv("DANCE_ROOT", str(private_root))
    with pytest.raises(mocap.MotionConversionError) as caught:
        mocap.run_motion_conversion(private_input, tmp_path / "output")
    assert "checkpoints" in str(caught.value).lower()
    assert "PRIVATE-DANCE-LOCATION" not in str(caught.value)
    assert "PRIVATE-INPUT" not in str(caught.value)
    assert str(tmp_path) not in str(caught.value)
