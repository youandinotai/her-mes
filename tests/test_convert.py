"""Synthetic converter and motion-adapter tests; no private media is read."""

import io
import importlib.util
import json
import os
from pathlib import Path
import struct
import sys
from types import SimpleNamespace
from unittest import mock
import zlib

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "studio_node"))

import convert
import mocap


def write_glb(path: Path, *, mesh: bool, animated: bool = True, valid_animation: bool = True) -> None:
    binary = bytearray()
    views = []
    accessors = []

    def accessor(values, component_type, kind, fmt):
        offset = len(binary)
        raw = struct.pack("<" + fmt * len(values), *values)
        binary.extend(raw)
        while len(binary) % 4:
            binary.append(0)
        views.append({"buffer": 0, "byteOffset": offset, "byteLength": len(raw)})
        accessors.append({
            "bufferView": len(views) - 1,
            "componentType": component_type,
            "count": len(values) // {"SCALAR": 1, "VEC3": 3, "VEC4": 4, "MAT4": 16}[kind],
            "type": kind,
        })
        return len(accessors) - 1

    times = accessor([0.0, 0.1], 5126, "SCALAR", "f")
    rotations = accessor([0.0, 0.0, 0.0, 1.0] * 2, 5126, "VEC4", "f")
    animations = []
    if animated:
        animations = [{
            "channels": [{"sampler": 0, "target": {"node": 0, "path": "rotation"}}]
            if valid_animation else [{}],
            "samplers": [{"input": times, "output": rotations, "interpolation": "LINEAR"}],
        }]
    document = {
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": "BearRoot", **({"children": [1]} if mesh else {})}],
        "animations": animations,
        "buffers": [{"byteLength": len(binary)}],
        "bufferViews": views,
        "accessors": accessors,
    }
    if mesh:
        positions = accessor([-1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0], 5126, "VEC3", "f")
        document["accessors"][positions]["min"] = [-1.0, 0.0, 0.0]
        document["accessors"][positions]["max"] = [1.0, 1.0, 0.0]
        indices = accessor([0, 1, 2], 5123, "SCALAR", "H")
        joints = accessor([0, 0, 0, 0] * 3, 5123, "VEC4", "H")
        weights = accessor([1.0, 0.0, 0.0, 0.0] * 3, 5126, "VEC4", "f")
        identity = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0]
        ibm = accessor(identity, 5126, "MAT4", "f")
        document["buffers"][0]["byteLength"] = len(binary)
        document["meshes"] = [{"primitives": [{
            "attributes": {"POSITION": positions, "JOINTS_0": joints, "WEIGHTS_0": weights},
            "indices": indices, "mode": 4,
        }]}]
        document["skins"] = [{"joints": [0], "inverseBindMatrices": ibm}]
        document["nodes"].append({"name": "BearMesh", "mesh": 0, "skin": 0})
    write_glb_parts(path, document, bytes(binary))


def write_glb_parts(path: Path, document: dict, binary: bytes) -> None:
    raw = json.dumps(document, separators=(",", ":")).encode("utf-8")
    raw += b" " * ((4 - len(raw) % 4) % 4)
    padded_binary = binary + b"\x00" * ((4 - len(binary) % 4) % 4)
    total = 12 + 8 + len(raw) + 8 + len(padded_binary)
    path.write_bytes(
        b"glTF" + struct.pack("<II", 2, total)
        + struct.pack("<II", len(raw), 0x4E4F534A) + raw
        + struct.pack("<II", len(padded_binary), 0x004E4942) + padded_binary
    )


def mutate_glb(path: Path, mutate, *, shorten_bin=False) -> None:
    raw = path.read_bytes()
    json_length = struct.unpack_from("<I", raw, 12)[0]
    document = json.loads(raw[20:20 + json_length])
    bin_header = 20 + json_length
    bin_length = struct.unpack_from("<I", raw, bin_header)[0]
    binary = raw[bin_header + 8:bin_header + 8 + bin_length]
    mutate(document)
    write_glb_parts(path, document, binary[:-4] if shorten_bin else binary)


def png_bytes(width=1, height=1):
    def chunk(kind, payload):
        return struct.pack(">I", len(payload)) + kind + payload + struct.pack(">I", zlib.crc32(kind + payload))

    scanlines = b"".join(b"\x00" + b"\x00\x00\x00" * width for _ in range(height))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(scanlines))
        + chunk(b"IEND", b"")
    )


def valid_bvh(frames=2):
    return (
        "HIERARCHY\nROOT Bear\n{\n"
        " OFFSET 0 0 0\n"
        " CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation\n"
        " JOINT Spine\n {\n"
        "  OFFSET 0 1 0\n"
        "  CHANNELS 3 Zrotation Xrotation Yrotation\n"
        "  End Site\n  {\n   OFFSET 0 1 0\n  }\n }\n}\n"
        "MOTION\nFrames: %d\nFrame Time: 0.066667\n%s"
        % (frames, "0 0 0 0 0 0 0 0 0\n" * frames)
    )


def write_chunk(save_dir: Path, frames: int, *, finite=True, animated=True) -> None:
    save_dir.mkdir(parents=True, exist_ok=True)
    pose = np.zeros((frames, 3, 3), dtype=np.float32)
    rotation = np.zeros((frames, 3, 6), dtype=np.float32)
    if not finite:
        pose[0, 0, 0] = np.nan
    np.save(save_dir / "Bear_pose_pred.npy", pose)
    np.save(save_dir / "Bear_rot6d_pred.npy", rotation)
    (save_dir / "Bear_rot6d_pred.bvh").write_text(valid_bvh(frames), encoding="utf-8")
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
            (Path(output_dir) / "00000.png").write_bytes(png_bytes())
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


def test_excessive_npy_trailing_shape_is_rejected_before_mapping_or_finiteness(tmp_path):
    save_dir = tmp_path / "raw"
    write_chunk(save_dir, frames=2)
    with (save_dir / "Bear_pose_pred.npy").open("wb") as stream:
        np.lib.format.write_array_header_1_0(stream, {
            "descr": "<f4", "fortran_order": False, "shape": (2, 100000, 100000),
        })
    with mock.patch.object(np, "load", wraps=np.load) as loader, \
                mock.patch.object(np, "isfinite", wraps=np.isfinite) as finite:
        with pytest.raises(mocap.MotionConversionError, match="shape|resource|limit"):
            mocap.validate_chunk(save_dir, 2, tmp_path / "final", 0, 0)
    loader.assert_not_called()
    finite.assert_not_called()


def test_npy_finiteness_uses_flat_fixed_size_blocks(tmp_path):
    save_dir = tmp_path / "raw"
    write_chunk(save_dir, frames=2)
    with mock.patch.object(np, "isfinite", wraps=np.isfinite) as finite:
        mocap.validate_chunk(save_dir, 2, tmp_path / "final", 0, 0)
    assert finite.call_count > 0
    for call in finite.call_args_list:
        values = call.args[0]
        assert values.ndim == 1
        assert values.size <= 65536


def test_motion_output_copy_aborts_mid_stream_at_aggregate_budget(tmp_path, monkeypatch):
    source = tmp_path / "source.bin"
    destination = tmp_path / "destination.bin"
    source.write_bytes(b"0123456789abcdef")
    original_stat = Path.stat
    original_open = Path.open
    reads = []

    class TrackingStream:
        def __init__(self, stream):
            self.stream = stream

        def read(self, *args):
            data = self.stream.read(*args)
            reads.append(len(data))
            return data

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return self.stream.__exit__(*args)

    def underreported_stat(path, *args, **kwargs):
        if path == source:
            return SimpleNamespace(st_size=8, st_mode=original_stat(path).st_mode)
        return original_stat(path, *args, **kwargs)

    def tracking_open(path, mode="r", *args, **kwargs):
        stream = original_open(path, mode, *args, **kwargs)
        if path == source and mode == "rb":
            return TrackingStream(stream)
        return stream

    monkeypatch.setattr(mocap, "MOTION_COPY_BLOCK_BYTES", 4, raising=False)
    monkeypatch.setattr(mocap, "MAX_MOTION_JOB_BYTES", 8, raising=False)
    monkeypatch.setattr(mocap, "MAX_MOTION_OUTPUT_BYTES", 1024, raising=False)
    monkeypatch.setattr(Path, "stat", underreported_stat)
    monkeypatch.setattr(Path, "open", tracking_open)
    with pytest.raises(mocap.MotionConversionError, match="aggregate|budget|storage"):
        mocap._copy_motion_output(source, destination, {"bytes": 0})
    assert sum(reads) == 12
    assert not destination.exists()
    assert list(tmp_path.glob("*.tmp")) == []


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


@pytest.mark.parametrize(
    "mutate",
    [
        lambda doc: doc["animations"][0]["samplers"][0].update(input=999),
        lambda doc: doc["accessors"][0].update(bufferView=999),
        lambda doc: doc["accessors"][0].update(count=1000),
        lambda doc: doc["skins"][0].update(joints=[999]),
        lambda doc: doc["meshes"][0].update(primitives=[]),
        lambda doc: doc["skins"][0].update(inverseBindMatrices=0),
        lambda doc: doc["animations"][0]["samplers"][0].update(interpolation="CUBICSPLINE"),
        lambda doc: doc["animations"][0]["channels"][0]["target"].update(path="translation"),
        lambda doc: doc["meshes"][0]["primitives"][0]["attributes"].pop("JOINTS_0"),
        lambda doc: doc["nodes"][1].pop("skin"),
        lambda doc: doc["nodes"][0].update(children=[0]),
        lambda doc: doc["skins"][0].update(skeleton=1),
        lambda doc: doc.update(meshes=None),
    ],
)
def test_glb_rejects_malformed_sampler_accessor_mesh_and_skin(tmp_path, mutate):
    save_dir = tmp_path / "raw"
    write_chunk(save_dir, frames=2)
    mutate_glb(save_dir / "Bear_mesh.glb", mutate)
    with pytest.raises(mocap.MotionConversionError, match="animated mesh"):
        mocap.validate_chunk(save_dir, 2, tmp_path / "final", 0, 0)


def test_glb_rejects_bin_shorter_than_declared_buffer(tmp_path):
    save_dir = tmp_path / "raw"
    write_chunk(save_dir, frames=2)
    mutate_glb(save_dir / "Bear_mesh.glb", lambda doc: None, shorten_bin=True)
    with pytest.raises(mocap.MotionConversionError, match="animated mesh"):
        mocap.validate_chunk(save_dir, 2, tmp_path / "final", 0, 0)


@pytest.mark.parametrize("mutation", ["unrelated", "disconnected"])
def test_mesh_animation_must_target_the_exported_scene_reachable_rig(tmp_path, mutation):
    save_dir = tmp_path / "raw"
    write_chunk(save_dir, frames=2)

    def mutate(document):
        if mutation == "unrelated":
            document["nodes"].append({"name": "Unrelated"})
            document["scenes"][0]["nodes"].append(2)
            document["animations"][0]["channels"][0]["target"]["node"] = 2
        else:
            document["scenes"][0]["nodes"] = [1]

    mutate_glb(save_dir / "Bear_mesh.glb", mutate)
    with pytest.raises(mocap.MotionConversionError, match="animated mesh"):
        mocap.validate_chunk(save_dir, 2, tmp_path / "final", 0, 0)


@pytest.mark.parametrize("mutation", ["hierarchy", "channels", "frame_time", "row_width", "non_finite", "root_token", "joint_token", "channels_token"])
def test_bvh_requires_strict_hierarchy_channels_timing_and_row_widths(tmp_path, mutation):
    save_dir = tmp_path / "raw"
    write_chunk(save_dir, frames=2)
    content = valid_bvh(2)
    if mutation == "hierarchy":
        content = content.replace(" }\n}\nMOTION", " }\nMOTION")
    elif mutation == "channels":
        content = content.replace("CHANNELS 6", "CHANNELS 5", 1)
    elif mutation == "frame_time":
        content = content.replace("Frame Time: 0.066667", "Frame Time: not-a-number")
    elif mutation == "row_width":
        content = content.replace("0 0 0 0 0 0 0 0 0\n", "0 0 0 0 0 0 0 0\n", 1)
    elif mutation == "root_token":
        content = content.replace("ROOT Bear", "ROOTX Bear", 1)
        content = content.replace(
            "CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation",
            "CHANNELS 3 Zrotation Xrotation Yrotation",
            1,
        ).replace("0 0 0 0 0 0 0 0 0\n", "0 0 0 0 0 0\n")
    elif mutation == "joint_token":
        content = content.replace("JOINT Spine", "JOINTX Spine", 1)
    elif mutation == "channels_token":
        content = content.replace("CHANNELS 3", "CHANNELSX 3", 1)
    else:
        content = content.replace("0 0 0 0 0 0 0 0 0\n", "nan 0 0 0 0 0 0 0 0\n", 1)
    (save_dir / "Bear_rot6d_pred.bvh").write_text(content, encoding="utf-8")
    with pytest.raises(mocap.MotionConversionError, match="invalid|incomplete|BVH"):
        mocap.validate_chunk(save_dir, 2, tmp_path / "final", 0, 0)


@pytest.mark.parametrize("mutation", ["motion", "frame_time", "channels", "nan", "infinity"])
def test_bvh_rejects_non_ascii_numeric_grammar(tmp_path, mutation):
    save_dir = tmp_path / "raw"
    write_chunk(save_dir, frames=2)
    content = valid_bvh(2)
    if mutation == "motion":
        content = content.replace("0 0 0 0 0 0 0 0 0\n", "1_0 0 0 0 0 0 0 0 0\n", 1)
    elif mutation == "frame_time":
        content = content.replace("Frame Time: 0.066667", "Frame Time: 0.0_66667")
    elif mutation == "channels":
        content = content.replace("CHANNELS 6", "CHANNELS 0_6", 1)
    elif mutation == "nan":
        content = content.replace("0 0 0 0 0 0 0 0 0\n", "NaN 0 0 0 0 0 0 0 0\n", 1)
    else:
        content = content.replace("0 0 0 0 0 0 0 0 0\n", "inf 0 0 0 0 0 0 0 0\n", 1)
    (save_dir / "Bear_rot6d_pred.bvh").write_text(content, encoding="utf-8")
    with pytest.raises(mocap.MotionConversionError, match="invalid|BVH|numeric"):
        mocap.validate_chunk(save_dir, 2, tmp_path / "final", 0, 0)


def test_bvh_accepts_ascii_exponent_notation(tmp_path):
    from bvh_validation import validate_bvh

    path = tmp_path / "exponent.bvh"
    content = valid_bvh(2).replace("Frame Time: 0.066667", "Frame Time: 6.6667e-2")
    content = content.replace("OFFSET 0 1 0", "OFFSET 0e0 1e0 0e0")
    content = content.replace("0 0 0 0 0 0 0 0 0\n", "1e0 0 0 0 0 0 0 0 0\n", 1)
    path.write_text(content, encoding="utf-8")
    assert validate_bvh(path, expected_frames=2)["frames"] == 2


def test_bvh_validation_streams_and_returns_structural_metadata(tmp_path):
    from bvh_validation import validate_bvh

    path = tmp_path / "synthetic.bvh"
    path.write_text(valid_bvh(2), encoding="utf-8")
    with mock.patch.object(Path, "read_bytes", side_effect=AssertionError("whole BVH read")), \
            mock.patch.object(Path, "read_text", side_effect=AssertionError("whole BVH read")):
        result = validate_bvh(path, expected_frames=2)
    assert result["frames"] == 2
    assert result["channels"] == 9
    assert result["joints"] == 2


def test_product_verifier_uses_the_strict_bvh_parser(tmp_path):
    spec = importlib.util.spec_from_file_location("verify_motion_product", ROOT / "scripts" / "verify-motion-product.py")
    verifier = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(verifier)
    path = tmp_path / "synthetic.bvh"
    path.write_text(valid_bvh(2), encoding="utf-8")
    assert verifier.read_bvh(path, expected_frames=2)["frames"] == 2
    path.write_text(valid_bvh(2).replace("Frame Time: 0.066667", "Frame Time: not-a-number"), encoding="utf-8")
    with pytest.raises(verifier.VerificationError, match="BVH"):
        verifier.read_bvh(path, expected_frames=2)


def test_glb_validation_never_materializes_the_whole_bin_chunk(tmp_path):
    path = tmp_path / "synthetic.glb"
    write_glb(path, mesh=True)
    raw = path.read_bytes()
    json_length = struct.unpack_from("<I", raw, 12)[0]
    document = json.loads(raw[20:20 + json_length])
    binary = raw[20 + json_length + 8:] + bytes(2 * 1024 * 1024)
    document["buffers"][0]["byteLength"] = len(binary)
    write_glb_parts(path, document, binary)
    original_open = Path.open
    read_sizes = []

    class TrackedStream:
        def __init__(self, stream):
            self.stream = stream

        def read(self, *args):
            if args and args[0] >= 0:
                read_sizes.append(args[0])
            return self.stream.read(*args)

        def __getattr__(self, name):
            return getattr(self.stream, name)

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return self.stream.__exit__(*args)

    def tracked_open(self, *args, **kwargs):
        stream = original_open(self, *args, **kwargs)
        if self == path and args and args[0] == "rb":
            return TrackedStream(stream)
        return stream

    with mock.patch.object(Path, "open", tracked_open):
        mocap.validate_glb(path, require_mesh=True)
    assert read_sizes
    assert max(read_sizes) <= 1024 * 1024


def test_bounded_decoder_cancels_at_first_over_limit_frame(tmp_path, monkeypatch):
    frames = [np.zeros((2, 2, 3), dtype=np.uint8) for _ in range(3)]
    writes = []

    class Capture:
        def __init__(self):
            self.reads = 0
            self.released = False

        def isOpened(self):
            return True

        def read(self):
            self.reads += 1
            if self.reads <= len(frames):
                return True, frames[self.reads - 1]
            return False, None

        def release(self):
            self.released = True

    capture = Capture()

    class Cv2:
        CAP_PROP_FPS = 5

        @staticmethod
        def VideoCapture(_path):
            return capture

        @staticmethod
        def imwrite(path, frame):
            writes.append(path)
            Path(path).write_bytes(png_bytes(2, 2))
            return True

    monkeypatch.setitem(sys.modules, "cv2", Cv2)
    monkeypatch.setattr(mocap, "MAX_DECODED_FRAMES", 1)
    with pytest.raises(mocap.MotionConversionError, match="resource limit"):
        mocap._bounded_video_to_frames(tmp_path / "synthetic.mp4", tmp_path / "frames")
    assert capture.reads == 2
    assert len(writes) == 1
    assert capture.released is True


def test_dance_compatibility_is_committed_and_versioned():
    compatibility = ROOT / "studio_node" / "dance-compatibility.json"
    assert compatibility.is_file(), "supported DANCE compatibility must be reproducible from Git"
    metadata = json.loads(compatibility.read_text(encoding="utf-8"))
    assert metadata["supportedRevision"] == "c99fb22c2f6001958c73c197065322b98ca0b93b"
    assert len(metadata["wrapperSha256"]) == 64


def test_runtime_validation_rejects_an_unsupported_checkout(tmp_path):
    root = tmp_path / "DANCE"
    (root / "inference").mkdir(parents=True)
    (root / "demo" / "configs").mkdir(parents=True)
    (root / "checkpoints").mkdir()
    (root / "inference" / "video2pose2rot.py").write_text("# synthetic upstream\n", encoding="utf-8")
    (root / "demo" / "configs" / "demo_zoo.yaml").write_text("synthetic: true\n", encoding="utf-8")
    (root / "checkpoints" / "video2pos2rot_epoch60.pt").write_bytes(b"synthetic-checkpoint")
    with pytest.raises(mocap.MotionConversionError, match="supported DANCE revision"):
        mocap._validate_runtime(root)


def test_preprocessing_pipe_enforces_actual_single_item_batches():
    assert hasattr(mocap, "SingleBatchDinoPipe"), "a committed DANCE compatibility wrapper is required"

    class Tensor:
        def __init__(self, count):
            self.shape = (count, 2)

        def __getitem__(self, item):
            return Tensor(1)

    class Torch:
        @staticmethod
        def cat(values, dim=0):
            assert dim == 0
            return Tensor(sum(value.shape[0] for value in values))

    class Pipe:
        def __init__(self):
            self.preprocess_batches = []
            self.encoder_batches = []

        def feature_extractor_dinov2(self, images, **kwargs):
            self.preprocess_batches.append(len(images))
            return SimpleNamespace(pixel_values=Tensor(len(images)))

        def image_encoder_dinov2(self, pixels):
            self.encoder_batches.append(pixels.shape[0])
            return SimpleNamespace(last_hidden_state=Tensor(pixels.shape[0]))

    pipe = Pipe()
    wrapped = mocap.SingleBatchDinoPipe(pipe, torch_module=Torch)
    images = [object(), object(), object()]
    for start in range(0, len(images), 512):
        pixels = wrapped.feature_extractor_dinov2(images[start:start + 512], return_tensors="pt").pixel_values
        encoded = wrapped.image_encoder_dinov2(pixels).last_hidden_state
        assert encoded.shape[0] == 3
    assert pipe.preprocess_batches == [1, 1, 1]
    assert pipe.encoder_batches == [1, 1, 1]


def test_unpatched_inference_accepts_precomputed_features_without_recompute():
    assert hasattr(mocap, "inference_with_precomputed"), "an upstream-compatible inference wrapper is required"
    expected = np.zeros((2, 3), dtype=np.float32)
    calls = []
    runtime = SimpleNamespace()

    def extract(**kwargs):
        raise AssertionError("upstream inference recomputed private-frame features")

    def inference(**kwargs):
        calls.append(kwargs["image_folder"])
        assert runtime.extract_and_compare_image_features_with_rmbg() is expected
        return "ok"

    runtime.extract_and_compare_image_features_with_rmbg = extract
    runtime.inference = inference
    result = mocap.inference_with_precomputed(
        runtime, image_folder="synthetic", image_embed_np=expected,
    )
    assert result == "ok"
    assert calls == ["synthetic"]
    assert runtime.extract_and_compare_image_features_with_rmbg is extract


@pytest.mark.parametrize("frames", [128, 129, 256, 257])
def test_decoded_frame_chunk_boundaries(tmp_path, frames):
    class Decoder:
        @staticmethod
        def video_to_frames(input_path, output_dir):
            destination = Path(output_dir)
            destination.mkdir(parents=True, exist_ok=True)
            for index in range(frames):
                (destination / ("%05d.png" % index)).write_bytes(png_bytes())
            return frames

    prepared = mocap._prepare_frames(Decoder, tmp_path / "input.mp4", tmp_path / "work", 128)
    assert prepared["decoded_frames"] == frames
    assert [chunk["frames"] for chunk in prepared["chunks"]] == (
        [128] * (frames // 128) + ([frames % 128] if frames % 128 else [])
    )


@pytest.mark.parametrize("limit_name", ["MAX_DECODED_FRAMES", "MAX_DECODED_PIXELS", "MAX_DECODED_BYTES"])
def test_decoded_resource_limits_fail_before_inference(tmp_path, monkeypatch, limit_name):
    class Decoder:
        @staticmethod
        def video_to_frames(input_path, output_dir):
            destination = Path(output_dir)
            destination.mkdir(parents=True, exist_ok=True)
            for index in range(2):
                (destination / ("%05d.png" % index)).write_bytes(png_bytes(width=2, height=2))
            return 2

    monkeypatch.setattr(mocap, limit_name, 1, raising=False)
    with pytest.raises(mocap.MotionConversionError, match="resource limit"):
        mocap._prepare_frames(Decoder, tmp_path / "input.mp4", tmp_path / "work", 128)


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
