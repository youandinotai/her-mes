"""Bounded, local-only DANCE adapter for Bear-rigged motion chunks."""
from __future__ import annotations

import argparse
import contextlib
import gc
import hashlib
import io
import json
import math
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys

from bvh_validation import BvhValidationError, MAX_BVH_BYTES, validate_bvh
from dance_compat import SingleBatchDinoPipe, inference_with_precomputed
from glb_validation import GlbValidationError, validate_glb

CHUNK_FRAMES = 128
DINO_BATCH_SIZE = 1
RIG = "Bear"
REFERENCE = "Bear#BEAR-AngerySwat/y0"
ROOT = Path(__file__).resolve().parents[1]
MAX_DECODED_FRAMES = 4096
MAX_DECODED_PIXELS = 1_000_000_000
MAX_DECODED_BYTES = 4 * 1024 * 1024 * 1024
MAX_NPY_HEADER_BYTES = 64 * 1024
MAX_NPY_DIMENSIONS = 8
MAX_NPY_TRAILING_ELEMENTS = 1_000_000
MAX_NPY_ELEMENTS = 100_000_000
MAX_NPY_BYTES = 4 * 1024 * 1024 * 1024
NPY_FINITE_BLOCK_ELEMENTS = 65_536
MAX_MOTION_OUTPUT_BYTES = 4 * 1024 * 1024 * 1024
MAX_MOTION_JOB_BYTES = 8 * 1024 * 1024 * 1024
MOTION_COPY_BLOCK_BYTES = 1024 * 1024


class MotionConversionError(RuntimeError):
    """A safe, path-free motion error with optional structural partial results."""

    def __init__(self, message, code="motion_failed", result=None):
        super().__init__(message)
        self.code = code
        self.result = result


def _runtime_root():
    return Path(os.environ.get("DANCE_ROOT", str(ROOT / ".tmp" / "DANCE"))).resolve()


def _checkpoint(root):
    return Path(os.environ.get("MOCAP_CHECKPOINT", str(root / "checkpoints" / "video2pos2rot_epoch60.pt")))


def _validate_runtime(root):
    if not _checkpoint(root).is_file():
        raise MotionConversionError(
            "Motion checkpoints are not installed on this node.", "missing_checkpoints"
        )
    required = [
        root / "inference" / "video2pose2rot.py",
        root / "demo" / "configs" / "demo_zoo.yaml",
    ]
    if any(not path.is_file() for path in required):
        raise MotionConversionError(
            "The local DANCE runtime is not installed on this node.", "missing_runtime"
        )
    try:
        metadata = json.loads((ROOT / "studio_node" / "dance-compatibility.json").read_text(encoding="utf-8"))
        wrapper = Path(__file__).with_name("dance_compat.py")
        digest = hashlib.sha256(wrapper.read_bytes()).hexdigest()
    except Exception:
        raise MotionConversionError(
            "The committed DANCE compatibility metadata is unavailable.", "unsupported_runtime"
        ) from None
    if digest != metadata.get("wrapperSha256"):
        raise MotionConversionError(
            "The DANCE compatibility wrapper does not match its recorded hash.", "unsupported_runtime"
        )
    try:
        revision = subprocess.run(
            ["git", "-C", str(root), "rev-parse", "HEAD"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=10,
            check=True,
            env={"PATH": os.environ.get("PATH", ""), "SYSTEMROOT": os.environ.get("SYSTEMROOT", "")},
        ).stdout.strip()
    except Exception:
        revision = ""
    if revision != metadata.get("supportedRevision"):
        raise MotionConversionError(
            "The local DANCE checkout is not at a supported DANCE revision.", "unsupported_runtime"
        )


def _write_manifest(output_dir, manifest):
    output_dir.mkdir(parents=True, exist_ok=True)
    destination = output_dir / "motion-manifest.json"
    temporary = output_dir / "motion-manifest.json.tmp"
    temporary.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    temporary.replace(destination)


def _png_dimensions(path):
    with path.open("rb") as stream:
        header = stream.read(33)
    if (
        len(header) != 33 or header[:8] != b"\x89PNG\r\n\x1a\n"
        or header[12:16] != b"IHDR"
    ):
        raise MotionConversionError("A decoded frame is not a valid PNG.", "incomplete_decode")
    width, height = struct.unpack(">II", header[16:24])
    if width < 1 or height < 1:
        raise MotionConversionError("A decoded frame has invalid dimensions.", "incomplete_decode")
    return width, height


def _bounded_video_to_frames(video_path, out_dir):
    """Decode one frame at a time and stop at the first resource violation."""
    import cv2

    output = Path(out_dir)
    output.mkdir(parents=True, exist_ok=True)
    decoded = 0
    total_pixels = 0
    total_bytes = 0

    def write_frame(frame):
        nonlocal decoded, total_pixels, total_bytes
        if decoded >= MAX_DECODED_FRAMES:
            raise MotionConversionError("The decoded video exceeds the frame resource limit.", "resource_limit")
        shape = getattr(frame, "shape", None)
        if not shape or len(shape) < 2:
            raise MotionConversionError("A decoded frame is invalid.", "incomplete_decode")
        height, width = int(shape[0]), int(shape[1])
        pixels = width * height
        if width < 1 or height < 1 or total_pixels + pixels > MAX_DECODED_PIXELS:
            raise MotionConversionError("Decoded frames exceed the pixel resource limit.", "resource_limit")
        destination = output / ("%05d.png" % decoded)
        if not cv2.imwrite(str(destination), frame):
            raise MotionConversionError("A decoded frame could not be stored.", "incomplete_decode")
        size = destination.stat().st_size
        if size <= 33 or total_bytes + size > MAX_DECODED_BYTES:
            destination.unlink(missing_ok=True)
            raise MotionConversionError("Decoded frames exceed the byte resource limit.", "resource_limit")
        decoded += 1
        total_pixels += pixels
        total_bytes += size

    capture = cv2.VideoCapture(str(video_path))
    try:
        if capture.isOpened():
            while True:
                ok, frame = capture.read()
                if not ok:
                    break
                write_frame(frame)
    finally:
        capture.release()
    if decoded:
        return decoded

    generator = None
    try:
        import imageio_ffmpeg
        import numpy as np

        generator = imageio_ffmpeg.read_frames(str(video_path), pix_fmt="rgb24")
        metadata = next(generator)
        width, height = metadata.get("size", (0, 0))
        expected = int(width) * int(height) * 3
        if expected <= 0:
            raise MotionConversionError("The MP4 could not be decoded locally.", "decode_failed")
        for raw in generator:
            if len(raw) != expected:
                raise MotionConversionError("A decoded frame has invalid dimensions.", "incomplete_decode")
            frame = np.frombuffer(raw, dtype=np.uint8).reshape((int(height), int(width), 3))
            if hasattr(cv2, "cvtColor"):
                frame = cv2.cvtColor(frame, cv2.COLOR_RGB2BGR)
            write_frame(frame)
    except MotionConversionError:
        raise
    except Exception:
        raise MotionConversionError("The MP4 could not be decoded locally.", "decode_failed") from None
    finally:
        if generator is not None:
            generator.close()
    return decoded


def _prepare_frames(v2, input_path, work, chunk_frames=CHUNK_FRAMES):
    """Decode with strict count, pixel, and byte ceilings before loading models."""
    if chunk_frames != CHUNK_FRAMES:
        raise MotionConversionError("Motion conversion requires 128-frame chunks.", "invalid_chunk_frames")
    frames_root = Path(work) / "frames"
    all_frames = frames_root / "_all"
    all_frames.mkdir(parents=True, exist_ok=True)
    try:
        decoded = v2.video_to_frames(str(input_path), str(all_frames))
    except MotionConversionError:
        raise
    except Exception:
        raise MotionConversionError("The MP4 could not be decoded locally.", "decode_failed") from None
    if type(decoded) is not int or decoded < 1:
        raise MotionConversionError(
            "Motion decoded-frame accounting failed; no output was released.", "incomplete_decode"
        )
    if decoded > MAX_DECODED_FRAMES:
        raise MotionConversionError("The decoded video exceeds the frame resource limit.", "resource_limit")
    images = []
    with os.scandir(all_frames) as entries:
        for entry in entries:
            if entry.is_file() and entry.name.lower().endswith(".png"):
                images.append(all_frames / entry.name)
                if len(images) > MAX_DECODED_FRAMES:
                    raise MotionConversionError(
                        "The decoded video exceeds the frame resource limit.", "resource_limit"
                    )
    images.sort(key=lambda path: path.name)
    expected_names = ["%05d.png" % index for index in range(decoded)]
    if [image.name for image in images] != expected_names:
        raise MotionConversionError(
            "Motion decoded-frame accounting failed; no output was released.", "incomplete_decode"
        )
    total_bytes = 0
    total_pixels = 0
    for image in images:
        size = image.stat().st_size
        if size <= 33:
            raise MotionConversionError(
                "Motion decoded-frame accounting failed; no output was released.", "incomplete_decode"
            )
        total_bytes += size
        if total_bytes > MAX_DECODED_BYTES:
            raise MotionConversionError("Decoded frames exceed the byte resource limit.", "resource_limit")
        width, height = _png_dimensions(image)
        total_pixels += width * height
        if total_pixels > MAX_DECODED_PIXELS:
            raise MotionConversionError("Decoded frames exceed the pixel resource limit.", "resource_limit")
    chunks = []
    for index, start in enumerate(range(0, decoded, CHUNK_FRAMES)):
        chunk_id = "chunk-%03d" % index
        chunk_dir = frames_root / chunk_id
        chunk_dir.mkdir(parents=True, exist_ok=True)
        selected = images[start : start + CHUNK_FRAMES]
        for frame_index, source in enumerate(selected):
            destination = chunk_dir / ("%05d.png" % frame_index)
            try:
                os.link(source, destination)
            except OSError:
                shutil.copy2(source, destination)
        linked = sorted(chunk_dir.glob("*.png"))
        if len(linked) != len(selected) or any(path.stat().st_size <= 33 for path in linked):
            raise MotionConversionError(
                "Motion decoded-frame accounting failed while preparing chunks.", "incomplete_chunks"
            )
        chunks.append({
            "id": chunk_id,
            "index": index,
            "start": start,
            "frames": len(selected),
            "image_folder": str(chunk_dir),
        })
    if sum(chunk["frames"] for chunk in chunks) != decoded:
        raise MotionConversionError(
            "Motion decoded-frame accounting failed; chunks are incomplete.", "incomplete_chunks"
        )
    shutil.rmtree(all_frames, ignore_errors=True)
    return {"decoded_frames": decoded, "chunks": chunks}


def _read_glb(path, *, require_mesh=False):
    try:
        return validate_glb(path, require_mesh=require_mesh)
    except (GlbValidationError, OSError, ValueError, struct.error):
        return None


def _animated(document):
    return isinstance(document, dict) and bool(document.get("animations"))


def _one(save_dir, pattern):
    matches = sorted(save_dir.glob(pattern))
    return matches[0] if len(matches) == 1 else None


def _inspect_npy_header(path, expected_frames, np):
    try:
        with path.open("rb") as stream:
            version = np.lib.format.read_magic(stream)
            if version == (1, 0):
                read_header = np.lib.format.read_array_header_1_0
            elif version in ((2, 0), (3, 0)):
                read_header = np.lib.format.read_array_header_2_0
            else:
                raise ValueError("unsupported NPY version")
            shape, fortran_order, dtype = read_header(
                stream, max_header_size=MAX_NPY_HEADER_BYTES
            )
            data_offset = stream.tell()
        shape = tuple(shape)
        dtype = np.dtype(dtype)
        if (
            len(shape) < 2
            or len(shape) > MAX_NPY_DIMENSIONS
            or any(type(dimension) is not int or dimension < 1 for dimension in shape)
        ):
            raise MotionConversionError(
                "Motion prediction array shape exceeds resource limits.", "invalid_array_shape"
            )
        if shape[0] != expected_frames:
            raise MotionConversionError(
                "Motion chunk frame accounting does not match the decoded input.", "incomplete_chunk"
            )
        trailing_elements = math.prod(shape[1:])
        total_elements = expected_frames * trailing_elements
        if (
            trailing_elements > MAX_NPY_TRAILING_ELEMENTS
            or total_elements > MAX_NPY_ELEMENTS
            or dtype.itemsize < 1
            or dtype.hasobject
            or not np.issubdtype(dtype, np.number)
        ):
            raise MotionConversionError(
                "Motion prediction array shape exceeds resource limits.", "invalid_array_shape"
            )
        nbytes = total_elements * dtype.itemsize
        if nbytes < 1 or nbytes > MAX_NPY_BYTES:
            raise MotionConversionError(
                "Motion prediction array byte size exceeds resource limits.", "resource_limit"
            )
        if fortran_order:
            raise MotionConversionError(
                "Motion prediction arrays must use bounded C-order storage.", "invalid_array_shape"
            )
        if path.stat().st_size < data_offset + nbytes:
            raise MotionConversionError(
                "Motion prediction array data is truncated.", "invalid_arrays"
            )
        return shape, dtype, nbytes
    except MotionConversionError:
        raise
    except (OSError, ValueError, EOFError, struct.error, TypeError):
        raise MotionConversionError(
            "Motion prediction array headers are invalid.", "invalid_arrays"
        ) from None


def _validate_npy_finiteness(array, np):
    if not getattr(array.flags, "c_contiguous", False):
        raise MotionConversionError(
            "Motion prediction arrays must use bounded C-order storage.", "invalid_array_shape"
        )
    try:
        flat = array.reshape(-1)
    except (ValueError, AttributeError):
        raise MotionConversionError(
            "Motion prediction arrays could not be read safely.", "invalid_arrays"
        ) from None
    for start in range(0, int(flat.size), NPY_FINITE_BLOCK_ELEMENTS):
        stop = min(start + NPY_FINITE_BLOCK_ELEMENTS, int(flat.size))
        if not bool(np.isfinite(flat[start:stop]).all()):
            raise MotionConversionError(
                "Motion prediction arrays must contain only finite values.", "non_finite"
            )


def _copy_motion_output(source, destination, budget):
    source = Path(source)
    destination = Path(destination)
    temporary = destination.with_name(destination.name + ".tmp")
    try:
        declared_size = source.stat().st_size
        used = budget.get("bytes", 0)
        if type(used) is not int or used < 0:
            raise MotionConversionError("Motion output budget is invalid.", "resource_limit")
        if declared_size < 0 or declared_size > MAX_MOTION_OUTPUT_BYTES:
            raise MotionConversionError(
                "Motion output exceeds the per-output storage budget.", "resource_limit"
            )
        if used + declared_size > MAX_MOTION_JOB_BYTES:
            raise MotionConversionError(
                "Motion outputs exceed the aggregate storage budget.", "resource_limit"
            )
        destination.parent.mkdir(parents=True, exist_ok=True)
        total = 0
        with source.open("rb") as reader, temporary.open("wb") as writer:
            while True:
                block = reader.read(MOTION_COPY_BLOCK_BYTES)
                if not block:
                    break
                total += len(block)
                if total > MAX_MOTION_OUTPUT_BYTES:
                    raise MotionConversionError(
                        "Motion output exceeds the per-output storage budget.", "resource_limit"
                    )
                if used + total > MAX_MOTION_JOB_BYTES:
                    raise MotionConversionError(
                        "Motion outputs exceed the aggregate storage budget.", "resource_limit"
                    )
                writer.write(block)
            writer.flush()
        if total != declared_size:
            raise MotionConversionError(
                "Motion output changed while it was being copied.", "output_changed"
            )
        os.replace(temporary, destination)
    except MotionConversionError:
        temporary.unlink(missing_ok=True)
        raise
    except OSError:
        temporary.unlink(missing_ok=True)
        raise MotionConversionError("Motion output could not be copied safely.", "output_copy") from None
    budget["bytes"] = used + total
    return total


def validate_chunk(save_dir, expected_frames, output_dir, chunk_index, start_frame, copy_budget=None):
    """Validate and publish one chunk, returning only relative structural metadata."""
    import numpy as np

    save_dir = Path(save_dir)
    output_dir = Path(output_dir)
    sources = {
        "pose": _one(save_dir, "*_pose_pred.npy"),
        "rotation": _one(save_dir, "*_rot6d_pred.npy"),
        "bvh": _one(save_dir, "*_rot6d_pred.bvh"),
        "mesh": _one(save_dir, "*_mesh.glb"),
        "skeleton": _one(save_dir, "*_skeleton.glb"),
    }
    if any(path is None for path in sources.values()):
        raise MotionConversionError(
            "Motion output is incomplete; pose, rotation, BVH, mesh, and skeleton are required.",
            "missing_outputs",
        )
    pose_header = _inspect_npy_header(sources["pose"], expected_frames, np)
    rotation_header = _inspect_npy_header(sources["rotation"], expected_frames, np)
    try:
        pose = np.load(sources["pose"], allow_pickle=False, mmap_mode="r")
        rotation = np.load(sources["rotation"], allow_pickle=False, mmap_mode="r")
    except Exception:
        raise MotionConversionError("Motion prediction arrays could not be read.", "invalid_arrays") from None
    if (
        tuple(pose.shape) != pose_header[0]
        or tuple(rotation.shape) != rotation_header[0]
        or pose.dtype != pose_header[1]
        or rotation.dtype != rotation_header[1]
        or pose.nbytes != pose_header[2]
        or rotation.nbytes != rotation_header[2]
    ):
        raise MotionConversionError(
            "Motion prediction array headers do not match their data.", "invalid_arrays"
        )
    _validate_npy_finiteness(pose, np)
    _validate_npy_finiteness(rotation, np)
    try:
        validate_bvh(sources["bvh"], expected_frames=expected_frames, max_bytes=MAX_BVH_BYTES)
    except (BvhValidationError, OSError, ValueError):
        raise MotionConversionError("The motion BVH is invalid or has incomplete frames.", "invalid_bvh") from None

    mesh = _read_glb(sources["mesh"], require_mesh=True)
    skeleton = _read_glb(sources["skeleton"], require_mesh=False)
    if not mesh or not _animated(mesh):
        raise MotionConversionError("The Bear mesh GLB must be a valid animated mesh.", "invalid_mesh_glb")
    if not skeleton or not skeleton.get("nodes") or not _animated(skeleton):
        raise MotionConversionError(
            "The Bear skeleton GLB must be valid and animated.", "invalid_skeleton_glb"
        )

    prefix = "chunk-%03d-" % chunk_index
    destinations = {
        "pose": (prefix + "pose.npy", "motion_pose", "application/octet-stream"),
        "rotation": (prefix + "rotation.npy", "motion_rotation", "application/octet-stream"),
        "bvh": (prefix + "motion.bvh", "motion_bvh", "text/plain"),
        "mesh": (prefix + "mesh.glb", "motion_glb", "model/gltf-binary"),
        "skeleton": (prefix + "skeleton.glb", "motion_skeleton_glb", "model/gltf-binary"),
    }
    output_dir.mkdir(parents=True, exist_ok=True)
    budget = copy_budget if copy_budget is not None else {"bytes": 0}
    outputs = []
    for key, (name, kind, mime) in destinations.items():
        _copy_motion_output(sources[key], output_dir / name, budget)
        outputs.append({"name": name, "kind": kind, "mime": mime})
    return {
        "index": chunk_index,
        "start": start_frame,
        "frames": expected_frames,
        "valid": True,
        "rig": RIG,
        "outputs": [item["name"] for item in outputs],
        "pose_shape": list(pose.shape),
        "rotation_shape": list(rotation.shape),
        "mesh_animations": len(mesh["animations"]),
        "skeleton_animations": len(skeleton["animations"]),
    }, outputs


def _release_cuda(torch):
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
        try:
            torch.cuda.ipc_collect()
        except RuntimeError:
            pass


def _load_checkpoint(torch, model, path):
    checkpoint = torch.load(path, map_location="cpu")
    state = None
    for key in ("model_state", "model", "model_state_dict", "state_dict"):
        if isinstance(checkpoint, dict) and key in checkpoint:
            state = checkpoint[key]
            break
    if state is None:
        state = checkpoint
    state = {(key[7:] if key.startswith("module.") else key): value for key, value in state.items()}
    model.load_state_dict(state)
    del checkpoint, state


def _probe_fps(input_path):
    try:
        import cv2
        capture = cv2.VideoCapture(str(input_path))
        fps = float(capture.get(cv2.CAP_PROP_FPS))
        capture.release()
        return fps if fps > 0 and fps < 241 else 15.0
    except Exception:
        return 15.0


def _run_dance(input_path, output_dir, work, prepared, device, progress_callback, manifest):
    import numpy as np
    import torch
    from inference import video2pose2rot as v2
    from preprocess.briarmbg import BriaRMBG
    from utils.common import extract_and_compare_image_features_with_rmbg, set_seed
    from utils.config_utils import instantiate_from_config, load_yaml_config

    required_capabilities = (
        getattr(v2, "DinoPipe", None), getattr(v2, "inference", None),
        getattr(v2, "build_inference_batch", None), extract_and_compare_image_features_with_rmbg,
    )
    if any(not callable(capability) for capability in required_capabilities):
        raise MotionConversionError(
            "The installed DANCE runtime lacks required inference capabilities.", "unsupported_runtime"
        )
    v2.extract_and_compare_image_features_with_rmbg = extract_and_compare_image_features_with_rmbg
    if device == "cuda" and not torch.cuda.is_available():
        raise MotionConversionError("CUDA was requested but is not available on this node.", "cuda_unavailable")
    torch_device = torch.device(device)
    root = _runtime_root()
    cfg = load_yaml_config("demo/configs/demo_zoo.yaml")
    cfg["runtime"]["device"] = device
    cfg["weights"]["video2pose_ckpt_root"] = str(root / "checkpoints")
    cfg["experiment"]["exp"] = ""
    cfg["data"]["base_dir"] = str(root / "demo" / "data" / "zoo1030")
    cfg["data"]["character_dir"] = str(root / "demo" / "data" / "zoo1030" / "characters_fix_facezplus")
    cfg["data"]["bvh_roots"] = [str(root / "demo" / "data" / "zoo1030" / "bvh")]
    cfg["data"]["retarget"] = {
        "toggle": True,
        "ref_seq": REFERENCE,
        "ref_seq_fixed": REFERENCE,
        "ref_idx": 0,
    }
    cfg["data"]["wild_flag"] = True
    cfg["data"]["wild_mode"] = False
    cfg["data"]["image_roots"] = [str(work / "frames")]
    cfg["output"]["save_dir"] = str(work / "raw")
    cfg["output"]["output_tag"] = "motion"
    cfg["output"]["blender_path"] = None
    cfg["output"]["fps"] = _probe_fps(input_path)
    cfg["export_glb"] = True
    set_seed(cfg["runtime"]["seed"])
    # Prevent source-frame videos and side-by-side media from being generated or logged.
    v2.plot_pose_compare_from_npy = lambda *args, **kwargs: None

    report = progress_callback or (lambda value: None)
    chunks = prepared["chunks"]
    features = work / "features"
    features.mkdir(parents=True, exist_ok=True)
    rmbg_net = None
    pipe = None
    model = None
    try:
        dtype = torch.float16 if device == "cuda" else torch.float32
        rmbg_net = BriaRMBG.from_pretrained(cfg["weights"]["rmbg_weights_dir"]).to(torch_device).eval()
        pipe = SingleBatchDinoPipe(v2.DinoPipe(torch_device, dtype=dtype), torch_module=torch)
        for position, chunk in enumerate(chunks):
            embed = extract_and_compare_image_features_with_rmbg(
                image_folder=chunk["image_folder"],
                rmbg_net=rmbg_net,
                pipe=pipe,
                device=device,
                dtype="float16" if device == "cuda" else "float32",
            )
            if embed.shape[0] != chunk["frames"] or not bool(np.isfinite(embed).all()):
                raise MotionConversionError(
                    "Motion preprocessing frame accounting or finite-value validation failed.",
                    "invalid_features",
                )
            np.save(features / (chunk["id"] + ".npy"), embed)
            del embed
            report(5 + round(40 * (position + 1) / len(chunks)))
            _release_cuda(torch)
    finally:
        del pipe, rmbg_net
        _release_cuda(torch)

    try:
        model = instantiate_from_config(cfg["model"])
        _load_checkpoint(torch, model, _checkpoint(root))
        model = model.float().to(torch_device).eval()
        attention_design = cfg["model"]["attention_kwargs"]
        copy_budget = {"bytes": 0}
        for position, chunk in enumerate(chunks):
            save_dir = work / "raw" / "motion" / "frames" / chunk["id"]
            inference_with_precomputed(
                v2,
                cfg=cfg,
                device=torch_device,
                attention_design=attention_design,
                model=model,
                pipe=None,
                rmbg_net=None,
                seq_name="Bear#" + chunk["id"],
                image_folder=chunk["image_folder"],
                image_embed_np=np.load(
                    features / (chunk["id"] + ".npy"), allow_pickle=False, mmap_mode="r"
                ),
            )
            validated, outputs = validate_chunk(
                save_dir,
                chunk["frames"],
                output_dir,
                chunk["index"],
                chunk["start"],
                copy_budget=copy_budget,
            )
            manifest["chunks"].append(validated)
            manifest["outputs"].extend(outputs)
            manifest["processed_frames"] = sum(item["frames"] for item in manifest["chunks"])
            _write_manifest(output_dir, manifest)
            report(50 + round(45 * (position + 1) / len(chunks)))
            _release_cuda(torch)
    finally:
        del model
        _release_cuda(torch)


class _DiscardWriter:
    def write(self, value):
        return len(value)

    def flush(self):
        return None


def run_motion_conversion(
    input_path,
    output_dir,
    chunk_frames=CHUNK_FRAMES,
    device="cuda",
    dino_batch_size=DINO_BATCH_SIZE,
    progress_callback=None,
):
    """Convert one MP4 into validated, separate Bear-rigged 128-frame chunks."""
    if chunk_frames != CHUNK_FRAMES:
        raise MotionConversionError("Motion conversion requires 128-frame chunks.", "invalid_chunk_frames")
    if dino_batch_size != DINO_BATCH_SIZE:
        raise MotionConversionError("Motion conversion requires dino_batch_size=1.", "invalid_dino_batch")
    if device not in {"cuda", "cpu"}:
        raise MotionConversionError("Motion device must be 'cuda' or 'cpu'.", "invalid_device")
    input_path = Path(input_path)
    output_dir = Path(output_dir)
    if not input_path.is_file():
        raise MotionConversionError("The motion input is unavailable.", "missing_input")
    root = _runtime_root()
    _validate_runtime(root)
    output_dir.mkdir(parents=True, exist_ok=True)
    work = output_dir / ".work"
    if work.exists():
        shutil.rmtree(work)
    work.mkdir(parents=True)
    manifest = {
        "status": "running",
        "decoded_frames": 0,
        "processed_frames": 0,
        "chunk_frames": CHUNK_FRAMES,
        "dino_batch_size": DINO_BATCH_SIZE,
        "device": device,
        "rig": RIG,
        "stitched": False,
        "human_retargeting": False,
        "chunks": [],
        "outputs": [],
    }
    os.environ["MOCAP_DINO_BATCH_SIZE"] = "1"
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    os.environ["HF_DATASETS_OFFLINE"] = "1"
    os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
    os.environ["TRANSFORMERS_NO_ADVISORY_WARNINGS"] = "1"
    previous_cwd = Path.cwd()
    inserted_path = str(root)
    sys.path.insert(0, inserted_path)
    torch = None
    try:
        os.chdir(root)
        with contextlib.redirect_stdout(_DiscardWriter()), contextlib.redirect_stderr(_DiscardWriter()):
            import torch as torch_module
            from inference import video2pose2rot as v2
            torch = torch_module
            v2.video_to_frames = _bounded_video_to_frames
            prepared = _prepare_frames(v2, input_path, work, CHUNK_FRAMES)
            manifest["decoded_frames"] = prepared["decoded_frames"]
            _write_manifest(output_dir, manifest)
            if progress_callback:
                progress_callback(5)
            _run_dance(input_path, output_dir, work, prepared, device, progress_callback, manifest)
        if manifest["processed_frames"] != manifest["decoded_frames"]:
            raise MotionConversionError(
                "Motion output did not account for every decoded frame.", "incomplete_chunks", manifest
            )
        manifest["status"] = "done"
        _write_manifest(output_dir, manifest)
        if progress_callback:
            progress_callback(100)
        return manifest
    except MotionConversionError as error:
        manifest["status"] = "partial" if manifest["outputs"] else "failed"
        manifest["error"] = {"code": error.code, "message": str(error)}
        _write_manifest(output_dir, manifest)
        error.result = manifest
        raise
    except Exception:
        manifest["status"] = "partial" if manifest["outputs"] else "failed"
        message = "Motion conversion failed; partial outputs remain pending."
        manifest["error"] = {"code": "motion_failed", "message": message}
        _write_manifest(output_dir, manifest)
        raise MotionConversionError(message, "motion_failed", manifest) from None
    finally:
        if torch is not None:
            _release_cuda(torch)
        os.chdir(previous_cwd)
        with contextlib.suppress(ValueError):
            sys.path.remove(inserted_path)
        shutil.rmtree(work, ignore_errors=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--chunk-frames", type=int, default=CHUNK_FRAMES)
    parser.add_argument("--device", choices=("cuda", "cpu"), default="cuda")
    parser.add_argument("--dino-batch-size", type=int, default=DINO_BATCH_SIZE)
    args = parser.parse_args()

    def progress(value):
        print("MOCAP_PROGRESS %d" % value, file=sys.__stdout__, flush=True)

    try:
        result = run_motion_conversion(
            args.input,
            args.output,
            chunk_frames=args.chunk_frames,
            device=args.device,
            dino_batch_size=args.dino_batch_size,
            progress_callback=progress,
        )
        print("MOCAP_RESULT " + json.dumps({"ok": True, "result": result}), file=sys.__stdout__, flush=True)
        return 0
    except MotionConversionError as error:
        print(
            "MOCAP_RESULT "
            + json.dumps({
                "ok": False,
                "error": {"code": error.code, "message": str(error)},
                "result": error.result,
            }),
            file=sys.__stdout__,
            flush=True,
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
