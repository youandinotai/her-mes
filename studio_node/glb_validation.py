"""Strict structural validation for the self-contained glTF 2.0 binaries we publish."""
from __future__ import annotations

import json
import math
from pathlib import Path
import struct

MAX_GLB_BYTES = 1024 * 1024 * 1024
MAX_JSON_BYTES = 16 * 1024 * 1024
_COMPONENTS = {
    5120: ("b", 1), 5121: ("B", 1), 5122: ("h", 2),
    5123: ("H", 2), 5125: ("I", 4), 5126: ("f", 4),
}
_WIDTHS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT2": 4, "MAT3": 9, "MAT4": 16}


class GlbValidationError(ValueError):
    pass


def _integer(value, minimum=0):
    return type(value) is int and value >= minimum


def _read_container(path):
    path = Path(path)
    size = path.stat().st_size
    if size < 28 or size > MAX_GLB_BYTES:
        raise GlbValidationError("invalid GLB size")
    with path.open("rb") as stream:
        header = stream.read(12)
        if len(header) != 12 or header[:4] != b"glTF":
            raise GlbValidationError("invalid GLB header")
        version, declared = struct.unpack("<II", header[4:])
        if version != 2 or declared != size:
            raise GlbValidationError("invalid GLB version or length")
        json_header = stream.read(8)
        if len(json_header) != 8:
            raise GlbValidationError("missing JSON chunk")
        json_length, json_type = struct.unpack("<II", json_header)
        if json_type != 0x4E4F534A or not 1 <= json_length <= MAX_JSON_BYTES:
            raise GlbValidationError("invalid JSON chunk")
        json_raw = stream.read(json_length)
        if len(json_raw) != json_length:
            raise GlbValidationError("truncated JSON chunk")
        bin_header = stream.read(8)
        if len(bin_header) != 8:
            raise GlbValidationError("missing BIN chunk")
        bin_length, bin_type = struct.unpack("<II", bin_header)
        if bin_type != 0x004E4942:
            raise GlbValidationError("invalid BIN chunk")
        binary_offset = stream.tell()
        if binary_offset + bin_length != size:
            raise GlbValidationError("BIN length does not match container")
    try:
        document = json.loads(json_raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise GlbValidationError("invalid glTF JSON") from error
    if not isinstance(document, dict):
        raise GlbValidationError("glTF root must be an object")
    return document, path, binary_offset, bin_length


def _validate_glb(path, *, require_mesh):
    document, binary_path, binary_offset, binary_length = _read_container(path)
    asset = document.get("asset")
    if not isinstance(asset, dict) or asset.get("version") != "2.0":
        raise GlbValidationError("unsupported glTF asset")
    buffers = document.get("buffers")
    views = document.get("bufferViews")
    accessors = document.get("accessors")
    nodes = document.get("nodes")
    if not isinstance(buffers, list) or len(buffers) != 1:
        raise GlbValidationError("GLB must contain exactly one buffer")
    if not isinstance(views, list) or not views or not isinstance(accessors, list) or not accessors:
        raise GlbValidationError("missing bufferViews or accessors")
    if not isinstance(nodes, list) or not nodes or any(not isinstance(node, dict) for node in nodes):
        raise GlbValidationError("missing nodes")
    meshes = document.get("meshes", [])
    skins = document.get("skins", [])
    if not isinstance(meshes, list) or not isinstance(skins, list):
        raise GlbValidationError("invalid mesh or skin collection")
    buffer = buffers[0]
    if not isinstance(buffer, dict) or "uri" in buffer or not _integer(buffer.get("byteLength"), 1):
        raise GlbValidationError("invalid GLB buffer")
    buffer_length = buffer["byteLength"]
    if buffer_length > binary_length or binary_length - buffer_length > 3:
        raise GlbValidationError("buffer and BIN lengths disagree")

    for view in views:
        if (
            not isinstance(view, dict) or view.get("buffer") != 0
            or not _integer(view.get("byteLength"), 1)
            or not _integer(view.get("byteOffset", 0))
            or view.get("byteOffset", 0) + view["byteLength"] > buffer_length
        ):
            raise GlbValidationError("invalid bufferView")
        if "byteStride" in view:
            stride = view["byteStride"]
            if not _integer(stride, 4) or stride > 252 or stride % 4:
                raise GlbValidationError("invalid bufferView stride")

    def accessor(index):
        if not _integer(index) or index >= len(accessors):
            raise GlbValidationError("invalid accessor reference")
        item = accessors[index]
        if (
            not isinstance(item, dict) or not _integer(item.get("bufferView"))
            or item["bufferView"] >= len(views) or not _integer(item.get("count"), 1)
            or item.get("componentType") not in _COMPONENTS or item.get("type") not in _WIDTHS
            or "sparse" in item
        ):
            raise GlbValidationError("invalid accessor")
        view = views[item["bufferView"]]
        fmt, component_size = _COMPONENTS[item["componentType"]]
        width = _WIDTHS[item["type"]]
        element_size = fmt and component_size * width
        offset = item.get("byteOffset", 0)
        if not _integer(offset) or offset % component_size:
            raise GlbValidationError("invalid accessor offset")
        stride = view.get("byteStride", element_size)
        if stride < element_size or stride % component_size:
            raise GlbValidationError("invalid accessor stride")
        end = offset + (item["count"] - 1) * stride + element_size
        if end > view["byteLength"]:
            raise GlbValidationError("accessor exceeds bufferView")
        return item, view, fmt, component_size, width, stride

    def values(index):
        item, view, fmt, component_size, width, stride = accessor(index)
        base = view.get("byteOffset", 0) + item.get("byteOffset", 0)
        row_format = "<" + fmt * width
        row_size = component_size * width
        with binary_path.open("rb") as stream:
            for row in range(item["count"]):
                stream.seek(binary_offset + base + row * stride)
                raw = stream.read(row_size)
                if len(raw) != row_size:
                    raise GlbValidationError("truncated accessor data")
                result = struct.unpack(row_format, raw)
                if item["componentType"] == 5126 and any(not math.isfinite(value) for value in result):
                    raise GlbValidationError("non-finite accessor data")
                yield result

    def consume(index):
        for _row in values(index):
            pass

    for index in range(len(accessors)):
        accessor(index)

    parents = {}
    for node_index, node in enumerate(nodes):
        if "mesh" in node and (not _integer(node["mesh"]) or node["mesh"] >= len(meshes)):
            raise GlbValidationError("invalid node mesh")
        if "skin" in node and (
            "mesh" not in node or not _integer(node["skin"]) or node["skin"] >= len(skins)
        ):
            raise GlbValidationError("invalid node skin")
        if "children" in node:
            children = node["children"]
            if (
                not isinstance(children, list)
                or any(not _integer(child) or child >= len(nodes) for child in children)
                or len(set(children)) != len(children)
            ):
                raise GlbValidationError("invalid node child")
            for child in children:
                if child in parents:
                    raise GlbValidationError("node has multiple parents")
                parents[child] = node_index
    for start in range(len(nodes)):
        visited = set()
        current = start
        while current in parents:
            if current in visited:
                raise GlbValidationError("node hierarchy contains a cycle")
            visited.add(current)
            current = parents[current]
    scenes = document.get("scenes")
    if not isinstance(scenes, list) or not scenes:
        raise GlbValidationError("missing scenes")
    if "scene" in document and (not _integer(document["scene"]) or document["scene"] >= len(scenes)):
        raise GlbValidationError("invalid default scene")
    for scene in scenes:
        if not isinstance(scene, dict) or not isinstance(scene.get("nodes", []), list):
            raise GlbValidationError("invalid scene")
        if any(not _integer(node) or node >= len(nodes) for node in scene.get("nodes", [])):
            raise GlbValidationError("invalid scene node")

    default_scene = scenes[document.get("scene", 0)]
    reachable = set()
    pending = list(default_scene.get("nodes", []))
    while pending:
        node_index = pending.pop()
        if node_index in reachable:
            continue
        reachable.add(node_index)
        pending.extend(nodes[node_index].get("children", []))

    animations = document.get("animations")
    if not isinstance(animations, list) or not animations:
        raise GlbValidationError("missing animation")
    animated_nodes = set()
    for animation in animations:
        if not isinstance(animation, dict):
            raise GlbValidationError("invalid animation")
        channels, samplers = animation.get("channels"), animation.get("samplers")
        if not isinstance(channels, list) or not channels or not isinstance(samplers, list) or not samplers:
            raise GlbValidationError("incomplete animation")
        for sampler in samplers:
            if (
                not isinstance(sampler, dict)
                or sampler.get("interpolation", "LINEAR") not in {"LINEAR", "STEP", "CUBICSPLINE"}
                or not _integer(sampler.get("input")) or not _integer(sampler.get("output"))
            ):
                raise GlbValidationError("invalid animation sampler")
            input_index, output_index = sampler["input"], sampler["output"]
            input_accessor = accessors[input_index] if input_index < len(accessors) else None
            output_accessor = accessors[output_index] if output_index < len(accessors) else None
            if not input_accessor or not output_accessor:
                raise GlbValidationError("invalid sampler accessor")
            accessor(input_index)
            accessor(output_index)
            if input_accessor.get("componentType") != 5126 or input_accessor.get("type") != "SCALAR":
                raise GlbValidationError("invalid sampler input")
            previous_time = None
            for row in values(input_index):
                if previous_time is not None and row[0] <= previous_time:
                    raise GlbValidationError("sampler times must increase")
                previous_time = row[0]
            consume(output_index)
        animated_targets = set()
        for channel in channels:
            target = channel.get("target") if isinstance(channel, dict) else None
            if (
                not isinstance(channel, dict) or not _integer(channel.get("sampler"))
                or channel["sampler"] >= len(samplers) or not isinstance(target, dict)
                or not _integer(target.get("node")) or target["node"] >= len(nodes)
                or target.get("path") not in {"translation", "rotation", "scale", "weights"}
            ):
                raise GlbValidationError("invalid animation channel")
            target_key = (target["node"], target["path"])
            if target_key in animated_targets:
                raise GlbValidationError("duplicate animation target")
            animated_targets.add(target_key)
            animated_nodes.add(target["node"])
            sampler = samplers[channel["sampler"]]
            input_accessor = accessors[sampler["input"]]
            output_accessor = accessors[sampler["output"]]
            expected_type = {
                "translation": "VEC3", "rotation": "VEC4", "scale": "VEC3", "weights": "SCALAR",
            }[target["path"]]
            if output_accessor.get("componentType") != 5126 or output_accessor.get("type") != expected_type:
                raise GlbValidationError("sampler output does not match its target")
            multiplier = 3 if sampler.get("interpolation", "LINEAR") == "CUBICSPLINE" else 1
            if target["path"] == "weights":
                target_node = nodes[target["node"]]
                mesh = meshes[target_node["mesh"]] if "mesh" in target_node else None
                primitives = mesh.get("primitives") if isinstance(mesh, dict) else None
                if not isinstance(primitives, list):
                    raise GlbValidationError("weights animation requires a mesh")
                target_counts = {
                    len(primitive.get("targets", []))
                    for primitive in primitives if isinstance(primitive, dict)
                    and isinstance(primitive.get("targets", []), list)
                }
                if not target_counts and isinstance(mesh.get("weights"), list):
                    target_counts.add(len(mesh["weights"]))
                if len(target_counts) != 1 or not next(iter(target_counts)):
                    raise GlbValidationError("invalid morph-target animation")
                multiplier *= target_counts.pop()
            if output_accessor["count"] != input_accessor["count"] * multiplier:
                raise GlbValidationError("sampler keyframe counts disagree")

    if not animated_nodes or not animated_nodes.issubset(reachable):
        raise GlbValidationError("animation targets must be reachable from the default scene")
    if require_mesh and (not meshes or not skins):
        raise GlbValidationError("animated mesh and skin are required")
    for mesh in meshes:
        primitives = mesh.get("primitives") if isinstance(mesh, dict) else None
        if not isinstance(primitives, list) or not primitives:
            raise GlbValidationError("mesh has no primitives")
        for primitive in primitives:
            attributes = primitive.get("attributes") if isinstance(primitive, dict) else None
            if not isinstance(attributes, dict) or "POSITION" not in attributes:
                raise GlbValidationError("mesh has no positions")
            position_index = attributes["POSITION"]
            position, _view, _fmt, _size, _width, _stride = accessor(position_index)
            if position["componentType"] != 5126 or position["type"] != "VEC3":
                raise GlbValidationError("invalid positions")
            consume(position_index)
            for attribute_index in attributes.values():
                accessor(attribute_index)
            targets = primitive.get("targets", [])
            if not isinstance(targets, list):
                raise GlbValidationError("invalid morph targets")
            for target in targets:
                target_position = target.get("POSITION") if isinstance(target, dict) else None
                target_accessor, _view, _fmt, _size, _width, _stride = accessor(target_position)
                if (
                    target_accessor["componentType"] != 5126 or target_accessor["type"] != "VEC3"
                    or target_accessor["count"] != position["count"]
                ):
                    raise GlbValidationError("invalid morph positions")
                consume(target_position)
            if "indices" in primitive:
                indices = accessors[primitive["indices"]] if _integer(primitive["indices"]) and primitive["indices"] < len(accessors) else None
                if not indices or indices["type"] != "SCALAR" or indices["componentType"] not in {5121, 5123, 5125}:
                    raise GlbValidationError("invalid indices")
                index_values = values(primitive["indices"])
                if any(row[0] >= position["count"] for row in index_values):
                    raise GlbValidationError("index exceeds positions")
    for skin in skins:
        joints = skin.get("joints") if isinstance(skin, dict) else None
        if (
            not isinstance(joints, list) or not joints
            or any(not _integer(joint) or joint >= len(nodes) for joint in joints)
            or len(set(joints)) != len(joints)
        ):
            raise GlbValidationError("invalid skin joints")
        if "inverseBindMatrices" in skin:
            ibm_index = skin["inverseBindMatrices"]
            ibm = accessors[ibm_index] if _integer(ibm_index) and ibm_index < len(accessors) else None
            if not ibm or ibm["type"] != "MAT4" or ibm["componentType"] != 5126 or ibm["count"] != len(joints):
                raise GlbValidationError("invalid inverse bind matrices")
            consume(ibm_index)
        if "skeleton" in skin and (
            not _integer(skin["skeleton"]) or skin["skeleton"] not in joints
        ):
            raise GlbValidationError("invalid skeleton root")
    skinned_nodes = [(index, node) for index, node in enumerate(nodes) if "mesh" in node and "skin" in node]
    if require_mesh and not skinned_nodes:
        raise GlbValidationError("an associated animated mesh and skin are required")
    for node_index, node in skinned_nodes:
        skin = skins[node["skin"]]
        if (
            node_index not in reachable or not set(skin["joints"]).issubset(reachable)
            or not animated_nodes.intersection(skin["joints"])
        ):
            raise GlbValidationError("animated mesh must target its scene-reachable exported rig")
        for primitive in meshes[node["mesh"]]["primitives"]:
            attributes = primitive["attributes"]
            joint_index, weight_index = attributes.get("JOINTS_0"), attributes.get("WEIGHTS_0")
            joint_accessor, _view, _fmt, _size, _width, _stride = accessor(joint_index)
            weight_accessor, _view, _fmt, _size, _width, _stride = accessor(weight_index)
            position_count = accessors[attributes["POSITION"]]["count"]
            if (
                joint_accessor["type"] != "VEC4" or joint_accessor["componentType"] not in {5121, 5123}
                or weight_accessor["type"] != "VEC4"
                or weight_accessor["componentType"] not in {5121, 5123, 5126}
                or joint_accessor["count"] != position_count or weight_accessor["count"] != position_count
                or (weight_accessor["componentType"] != 5126 and weight_accessor.get("normalized") is not True)
            ):
                raise GlbValidationError("invalid skinning attributes")
            if any(
                joint >= len(skin["joints"])
                for row in values(joint_index) for joint in row
            ):
                raise GlbValidationError("skinning joint exceeds skin joints")
            if any(weight < 0 for row in values(weight_index) for weight in row):
                raise GlbValidationError("skinning weights must be non-negative")
    return document


def validate_glb(path, *, require_mesh):
    try:
        return _validate_glb(path, require_mesh=require_mesh)
    except GlbValidationError:
        raise
    except (TypeError, KeyError, IndexError, OverflowError, struct.error) as error:
        raise GlbValidationError("invalid glTF structure") from error
