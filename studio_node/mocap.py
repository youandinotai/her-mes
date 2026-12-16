"""Bounded, local-only DANCE adapter for Bear-rigged motion chunks."""
from __future__ import annotations

import argparse
import contextlib
import gc
import io
import json
import os
from pathlib import Path
import re
import shutil
import struct
import sys

CHUNK_FRAMES = 128
DINO_BATCH_SIZE = 1
RIG = "Bear"
REFERENCE = "Bear#BEAR-AngerySwat/y0"
ROOT = Path(__file__).resolve().parents[1]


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


def _write_manifest(output_dir, manifest):
    output_dir.mkdir(parents=True, exist_ok=True)
    destination = output_dir / "motion-manifest.json"
    temporary = output_dir / "motion-manifest.json.tmp"
    temporary.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    temporary.replace(destination)


def _prepare_frames(v2, input_path, work, chunk_frames=CHUNK_FRAMES):
    """Decode and account for every frame before any inference model is loaded."""
    if chunk_frames != CHUNK_FRAMES:
        raise MotionConversionError("Motion conversion requires 128-frame chunks.", "invalid_chunk_frames")
    frames_root = Path(work) / "frames"
    all_frames = frames_root / "_all"
    all_frames.mkdir(parents=True, exist_ok=True)
    try:
        decoded = v2.video_to_frames(str(input_path), str(all_frames))
    except Exception:
        raise MotionConversionError("The MP4 could not be decoded locally.", "decode_failed") from None
    images = sorted(all_frames.glob("*.png"))
    expected_names = ["%05d.png" % index for index in range(decoded)] if decoded > 0 else []
    valid_files = (
        decoded > 0
        and [image.name for image in images] == expected_names
        and all(image.is_file() and image.stat().st_size > 8 for image in images)
    )
    if not valid_files:
        raise MotionConversionError(
            "Motion decoded-frame accounting failed; no output was released.", "incomplete_decode"
        )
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
        if len(linked) != len(selected) or any(path.stat().st_size <= 8 for path in linked):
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


def _read_glb(path):
    try:
        raw = Path(path).read_bytes()
        if len(raw) < 20 or raw[:4] != b"glTF":
            return None
        version, declared_length = struct.unpack_from("<II", raw, 4)
        json_length, json_type = struct.unpack_from("<II", raw, 12)
        if version != 2 or declared_length != len(raw) or json_type != 0x4E4F534A:
            return None
        document = json.loads(raw[20 : 20 + json_length].decode("utf-8"))
        return document if isinstance(document, dict) else None
    except Exception:
        return None


def _animated(document):
    animations = document.get("animations")
    nodes = document.get("nodes")
    if not isinstance(animations, list) or not animations or not isinstance(nodes, list):
        return False
    for animation in animations:
        channels = animation.get("channels") if isinstance(animation, dict) else None
        samplers = animation.get("samplers") if isinstance(animation, dict) else None
        if not isinstance(channels, list) or not channels or not isinstance(samplers, list) or not samplers:
            return False
        for channel in channels:
            target = channel.get("target") if isinstance(channel, dict) else None
            if (
                not isinstance(channel, dict)
                or type(channel.get("sampler")) is not int
                or not 0 <= channel["sampler"] < len(samplers)
                or not isinstance(target, dict)
                or type(target.get("node")) is not int
                or not 0 <= target["node"] < len(nodes)
            ):
                return False
    return True


def _one(save_dir, pattern):
    matches = sorted(save_dir.glob(pattern))
    return matches[0] if len(matches) == 1 else None


def validate_chunk(save_dir, expected_frames, output_dir, chunk_index, start_frame):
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
    try:
        pose = np.load(sources["pose"], allow_pickle=False)
        rotation = np.load(sources["rotation"], allow_pickle=False)
    except Exception:
        raise MotionConversionError("Motion prediction arrays could not be read.", "invalid_arrays") from None
    if (
        pose.ndim < 2
        or rotation.ndim < 2
        or pose.size == 0
        or rotation.size == 0
        or pose.shape[0] != expected_frames
        or rotation.shape[0] != expected_frames
    ):
        raise MotionConversionError(
            "Motion chunk frame accounting does not match the decoded input.", "incomplete_chunk"
        )
    if not bool(np.isfinite(pose).all() and np.isfinite(rotation).all()):
        raise MotionConversionError("Motion prediction arrays must contain only finite values.", "non_finite")
    try:
        bvh = sources["bvh"].read_text(encoding="utf-8", errors="strict")
    except Exception:
        raise MotionConversionError("The motion BVH is empty or unreadable.", "invalid_bvh") from None
    frame_match = re.search(r"(?m)^\s*Frames:\s*(\d+)\s*$", bvh)
    lines = bvh.splitlines()
    frame_time_index = next(
        (index for index, line in enumerate(lines) if re.fullmatch(r"\s*Frame Time:\s*\S+\s*", line)),
        None,
    )
    motion_lines = lines[frame_time_index + 1 :] if frame_time_index is not None else []
    while motion_lines and not motion_lines[-1].strip():
        motion_lines.pop()
    try:
        motion_values = np.asarray(
            [[float(value) for value in line.split()] for line in motion_lines],
            dtype=np.float64,
        )
        valid_motion = (
            len(motion_lines) == expected_frames
            and motion_values.size > 0
            and motion_values.shape[0] == expected_frames
            and bool(np.isfinite(motion_values).all())
        )
    except (TypeError, ValueError):
        valid_motion = False
    if (
        not bvh.strip()
        or "HIERARCHY" not in bvh
        or "MOTION" not in bvh
        or not frame_match
        or int(frame_match.group(1)) != expected_frames
        or frame_time_index is None
        or not valid_motion
    ):
        raise MotionConversionError("The motion BVH is empty or has incomplete frames.", "invalid_bvh")

    mesh = _read_glb(sources["mesh"])
    skeleton = _read_glb(sources["skeleton"])
    if not mesh or not mesh.get("meshes") or not mesh.get("skins") or not _animated(mesh):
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
    outputs = []
    for key, (name, kind, mime) in destinations.items():
        shutil.copy2(sources[key], output_dir / name)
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
        pipe = v2.DinoPipe(torch_device, dtype=dtype)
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
        for position, chunk in enumerate(chunks):
            save_dir = work / "raw" / "motion" / "frames" / chunk["id"]
            v2.inference(
                cfg=cfg,
                device=torch_device,
                attention_design=attention_design,
                model=model,
                pipe=None,
                rmbg_net=None,
                seq_name="Bear#" + chunk["id"],
                image_folder=chunk["image_folder"],
                image_embed_np=np.load(features / (chunk["id"] + ".npy"), allow_pickle=False),
            )
            validated, outputs = validate_chunk(
                save_dir, chunk["frames"], output_dir, chunk["index"], chunk["start"]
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
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            import torch as torch_module
            from inference import video2pose2rot as v2
            torch = torch_module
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
