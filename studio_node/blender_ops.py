"""Blender side of the studio node.

Called headless:
    blender --background --python blender_ops.py -- <job.json> <artifacts dir>

Builds the world scene from the same JSON the app previews, then exports GLB,
renders a still, renders a turntable MP4, or exports VRM when the addon is
installed.
"""

import json
import math
import os
import sys
import traceback

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mannequin as mannequin_pipeline

SHAPES = ("box", "sphere", "cylinder", "torus", "cone", "plane")
STATE = {"files": [], "assetReport": []}


def rgba(value, alpha=1.0):
    raw = (value or "#888888").lstrip("#")
    if len(raw) != 6:
        raw = "888888"
    return (
        int(raw[0:2], 16) / 255.0,
        int(raw[2:4], 16) / 255.0,
        int(raw[4:6], 16) / 255.0,
        alpha,
    )


def clear_scene():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for block in (bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras):
        for item in list(block):
            if item.users == 0:
                block.remove(item)


def make_material(name, color, rough=0.42, metal=0.35):
    material = bpy.data.materials.get(name)
    if material:
        return material
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    shader = material.node_tree.nodes.get("Principled BSDF")
    if shader:
        shader.inputs["Base Color"].default_value = rgba(color)
        shader.inputs["Roughness"].default_value = rough
        shader.inputs["Metallic"].default_value = metal
    return material


def add_shape(shape, color, location, scale, name):
    if shape == "sphere":
        bpy.ops.mesh.primitive_uv_sphere_add(segments=28, ring_count=18, radius=0.5, location=location)
    elif shape == "cylinder":
        bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=0.5, depth=1.8, location=location)
    elif shape == "cone":
        bpy.ops.mesh.primitive_cone_add(vertices=28, radius1=0.7, depth=1.8, location=location)
    elif shape == "torus":
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.62, minor_radius=0.2, major_segments=32, minor_segments=16, location=location
        )
    elif shape == "plane":
        bpy.ops.mesh.primitive_plane_add(size=2.1, location=location)
    else:
        bpy.ops.mesh.primitive_cube_add(size=1.1, location=location)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = (scale, scale, scale)
    obj.data.materials.append(make_material("%s-%s" % (name, color), color))
    return obj


def bevel_object(obj, width=0.06, segments=3):
    if width:
        modifier = obj.modifiers.new("Soft manufactured edges", "BEVEL")
        modifier.width = width
        modifier.segments = segments
        modifier.limit_method = "ANGLE"
        normals = obj.modifiers.new("Weighted corner normals", "WEIGHTED_NORMAL")
        normals.keep_sharp = True
    return obj


def box(name, location, dimensions, color, rough=0.42, metal=0.35, edge=0.06):
    bpy.ops.mesh.primitive_cube_add(size=1, location=location)
    obj = bpy.context.active_object
    obj.name = name
    obj.dimensions = dimensions
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(make_material(name + " material", color, rough=rough, metal=metal))
    return bevel_object(obj, edge)


def emissive_material(name, color, strength=2.0):
    material = make_material(name, color, rough=0.25, metal=0.15)
    shader = material.node_tree.nodes.get("Principled BSDF")
    if shader:
        socket = shader.inputs.get("Emission Color") or shader.inputs.get("Emission")
        if socket:
            socket.default_value = rgba(color)
        power = shader.inputs.get("Emission Strength")
        if power:
            power.default_value = strength
    return material


def build_cable(name, points, color="#202b38", radius=0.025):
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "3D"
    curve.resolution_u = 12
    curve.bevel_depth = radius
    curve.bevel_resolution = 3
    spline = curve.splines.new("BEZIER")
    spline.bezier_points.add(len(points) - 1)
    for point, coordinate in zip(spline.bezier_points, points):
        point.co = coordinate
        point.handle_left_type = "AUTO"
        point.handle_right_type = "AUTO"
    obj = bpy.data.objects.new(name, curve)
    bpy.context.collection.objects.link(obj)
    curve.materials.append(make_material(name + " insulation", color, rough=0.7, metal=0.1))
    return obj


def build_display_wall(origin=(0, 4.8, 2.6), accent="#57c5b6"):
    x, y, z = origin
    box("Display wall housing", (x, y, z), (8.8, 0.32, 3.5), "#111b28", edge=0.12)
    box("Display wall inner frame", (x, y - 0.2, z), (8.25, 0.08, 2.95), "#26394b", edge=0.03)
    screen = box("Display wall glass", (x, y - 0.26, z), (7.85, 0.035, 2.55), "#07151e", rough=0.18, metal=0.45, edge=0.02)
    screen.data.materials.clear()
    screen.data.materials.append(emissive_material("Display wall phosphor", "#0b3540", strength=0.65))
    for index in range(5):
        bar = box("Telemetry bar %02d" % index, (x - 3.1 + index * 1.5, y - 0.3, z - 0.65 + (index % 3) * 0.42), (0.85, 0.025, 0.06), accent, edge=0.01)
        bar.data.materials.clear()
        bar.data.materials.append(emissive_material("Telemetry glow %02d" % index, accent, strength=3.0))
    for side in (-1, 1):
        box("Display wall vertical trim", (x + side * 4.25, y - 0.28, z), (0.08, 0.08, 3.0), accent, edge=0.015)
    build_cable("Display wall cable loom", [(x - 3.7, y + 0.1, z - 1.7), (x - 3.7, y + 0.5, 1.0), (x - 2.8, y + 0.5, 0.2)], radius=0.045)


def build_console(origin=(0, 0, 0), accent="#57c5b6", name="Command console"):
    x, y, z = origin
    box(name + " pedestal", (x, y, z + 0.55), (3.8, 1.35, 1.1), "#172532", edge=0.12)
    box(name + " worktop", (x, y - 0.08, z + 1.18), (4.25, 1.65, 0.18), "#344858", rough=0.3, edge=0.05)
    box(name + " front trim", (x, y - 0.86, z + 0.7), (3.2, 0.035, 0.08), accent, edge=0.01)
    for index in range(3):
        monitor = box(name + " monitor %d" % index, (x - 1.35 + index * 1.35, y + 0.15, z + 1.85), (1.08, 0.12, 0.72), "#0b1c29", edge=0.04)
        monitor.rotation_euler[0] = math.radians(-12)
        glass = box(name + " monitor glass %d" % index, (x - 1.35 + index * 1.35, y + 0.07, z + 1.85), (0.9, 0.025, 0.52), accent, edge=0.01)
        glass.data.materials.clear()
        glass.data.materials.append(emissive_material(name + " screen %d" % index, accent, strength=1.4))
    for index in range(12):
        box(name + " key %02d" % index, (x - 1.35 + (index % 6) * 0.42, y - 0.48 + (index // 6) * 0.25, z + 1.31), (0.25, 0.14, 0.045), "#8ca4b5", rough=0.5, edge=0.015)
    build_cable(name + " cable", [(x + 1.5, y + 0.4, z + 0.5), (x + 2.0, y + 0.8, z + 0.2), (x + 2.4, y + 0.8, z + 0.05)])


def build_architecture(accent="#57c5b6"):
    box("Floor foundation", (0, 0, -0.18), (18, 15, 0.35), "#0b121b", rough=0.82, metal=0.25, edge=0.08)
    for ix in range(-4, 5):
        for iy in range(-3, 4):
            box("Floor inset panel %d %d" % (ix, iy), (ix * 1.9, iy * 1.8, 0.02), (1.78, 1.68, 0.06), "#172630", rough=0.62, metal=0.5, edge=0.025)
    box("Rear architectural wall", (0, 5.8, 3.0), (17, 0.35, 6.2), "#101b28", edge=0.1)
    for x in (-7.2, -4.0, 4.0, 7.2):
        box("Structural support column", (x, 5.35, 3.0), (0.42, 0.65, 6.0), "#2a3c4b", edge=0.06)
        box("Column light strip", (x, 4.99, 3.0), (0.06, 0.025, 4.8), accent, edge=0.01)
    for z in (4.8, 5.5):
        box("Overhead cable rail", (0, 3.9, z), (15.5, 0.18, 0.16), "#334b5c", edge=0.03)
    for x in (-6.5, 6.5):
        box("Side equipment cabinet", (x, 2.8, 1.5), (1.4, 1.0, 3.0), "#1b2b38", edge=0.08)
        for index in range(4):
            box("Cabinet vent", (x, 2.26, 0.65 + index * 0.48), (0.85, 0.03, 0.06), "#587080", edge=0.01)
    build_display_wall(accent=accent)
    build_console(origin=(0, 0.3, 0), accent=accent)
    build_cable("Floor power trunk", [(-6, 2.2, 0.12), (-3, 1.8, 0.12), (0, 1.4, 0.12), (3, 1.8, 0.12), (6, 2.2, 0.12)], color="#101010", radius=0.06)
    bpy.ops.object.text_add(location=(-3.4, 5.52, 4.9), rotation=(math.pi / 2, 0, 0))
    label = bpy.context.active_object
    label.name = "Mission Control signage"
    label.data.body = "MISSION CONTROL  //  LOCAL OPERATIONS"
    label.data.size = 0.28
    label.data.extrude = 0.008
    label.data.materials.append(emissive_material("Signage phosphor", accent, strength=2.0))


def diagnostic_blockout(name, location, color):
    root = box(name + " diagnostic_blockout_body", location, (0.55, 0.38, 1.0), color, edge=0.12)
    root["diagnostic_blockout"] = True
    box(name + " diagnostic_blockout_head", (location[0], location[1], location[2] + 0.78), (0.42, 0.36, 0.42), "#c5d0d8", edge=0.12)
    return root


def import_mannequin(character, index, location):
    name = str(character.get("name") or "Cast %d" % index)
    lod = int(character.get("lod", 1))
    if lod not in (0, 1, 2):
        raise ValueError("Mannequin LOD must be 0, 1 or 2")
    try:
        report = mannequin_pipeline.inspect(lod)
        if not report.get("ok"):
            raise RuntimeError("Verified mannequin failed inspection")
        source = mannequin_pipeline.MANNEQUIN_DIR / report["file"]
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=str(source))
        imported = [obj for obj in bpy.data.objects if obj not in before]
        if not imported:
            raise RuntimeError("Blender imported no mannequin objects")
        bpy.ops.object.empty_add(type="PLAIN_AXES", location=location)
        root = bpy.context.active_object
        root.name = name + " rigged avatar"
        for obj in imported:
            if obj.parent is None:
                matrix = obj.matrix_world.copy()
                obj.parent = root
                obj.matrix_world = matrix
        meshes = [obj for obj in imported if obj.type == "MESH"]
        if meshes:
            lowest = min((obj.matrix_world @ Vector(corner)).z for obj in meshes for corner in obj.bound_box)
            highest = max((obj.matrix_world @ Vector(corner)).z for obj in meshes for corner in obj.bound_box)
            height = max(highest - lowest, 0.01)
            factor = 1.85 / height
            root.scale = (factor, factor, factor)
        root["asset_sha256"] = report["sha256"]
        root["asset_lod"] = lod
        root["diagnostic_blockout"] = False
        root.location.z += 0.02
        root.keyframe_insert(data_path="location", frame=1)
        root.location.z += 0.035
        root.keyframe_insert(data_path="location", frame=48)
        root.location.z -= 0.035
        root.keyframe_insert(data_path="location", frame=96)
        STATE["assetReport"].append({"name": name, "lod": lod, "sha256": report["sha256"], "rigged": any(obj.type == "ARMATURE" for obj in imported), "diagnostic_blockout": False})
        return root
    except Exception as error:
        STATE["assetReport"].append({"name": name, "lod": lod, "diagnostic_blockout": True, "error": str(error)[:160]})
        return diagnostic_blockout(name, location, character.get("color", "#ff8a3d"))


def build_world(world):
    clear_scene()
    STATE["assetReport"] = []
    bpy.context.scene.render.film_transparent = False
    bpy.context.scene.world.color = (0.008, 0.012, 0.022)
    accent = world.get("accent") or "#57c5b6"
    build_architecture(accent)
    for item in world.get("objects", []):
        position = item.get("position") or [0, 0.5, 0]
        location = (float(position[0]), float(position[2]), float(position[1]))
        name = str(item.get("name") or "Set dressing")
        color = item.get("color", "#344858")
        scale = max(0.25, min(float(item.get("scale", 1)), 4.0))
        lowered = name.lower()
        if any(token in lowered for token in ("console", "desk", "table", "terminal")):
            build_console(location, color, name)
        elif any(token in lowered for token in ("screen", "display", "monitor")):
            build_display_wall(location, color)
        else:
            shape = str(item.get("shape") or "box").lower()
            if shape not in SHAPES:
                shape = "box"
            obj = add_shape(shape, color, location, scale, name)
            if shape == "box":
                bevel_object(obj, width=0.1 * scale)
            box(name + " access panel", (location[0], location[1] - 0.47 * scale, location[2]), (0.65 * scale, 0.025, 0.42 * scale), accent, edge=0.02)
            build_cable(name + " service cable", [(location[0] + 0.35, location[1], location[2] - 0.4), (location[0] + 0.7, location[1] + 0.2, 0.1)])
    cast = world.get("characters", [])
    total = max(len(cast), 1)
    for index, character in enumerate(cast):
        angle = index / total * math.tau - math.pi / 2
        radius = 3.0 if len(cast) > 4 else 2.35
        import_mannequin(character, index, (math.cos(angle) * radius, math.sin(angle) * radius, 0.05))
    bpy.ops.object.light_add(type="AREA", location=(4, -4, 8))
    key = bpy.context.active_object
    key.name = "Key softbox"
    key.data.energy = 1250
    key.data.shape = "DISK"
    key.data.size = 5
    key.rotation_euler = (Vector((0, 1, 1)) - key.location).to_track_quat("-Z", "Y").to_euler()
    bpy.ops.object.light_add(type="AREA", location=(-5, 2, 5))
    rim = bpy.context.active_object
    rim.name = "Accent rim"
    rim.data.color = rgba(accent)[:3]
    rim.data.energy = 950
    rim.data.size = 4
    rim.rotation_euler = (Vector((0, 1, 1)) - rim.location).to_track_quat("-Z", "Y").to_euler()
    bpy.ops.object.light_add(type="AREA", location=(0, 5, 4))
    fill = bpy.context.active_object
    fill.name = "Display wall bounce"
    fill.data.color = (0.15, 0.45, 0.7)
    fill.data.energy = 700
    fill.data.size = 5
    fill.rotation_euler = (Vector((0, 0, 1)) - fill.location).to_track_quat("-Z", "Y").to_euler()
    bpy.ops.object.camera_add(location=(10.8, -13.5, 8.2))
    camera = bpy.context.active_object
    camera.name = "StudioCamera"
    target = Vector((0, 1.2, 1.8))
    camera.rotation_euler = (target - camera.location).to_track_quat("-Z", "Y").to_euler()
    camera.data.lens = 43
    bpy.context.scene.camera = camera
    bpy.context.scene.view_settings.look = "AgX - Medium High Contrast"
    return camera


def set_engine():
    scene = bpy.context.scene
    for engine in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE", "CYCLES"):
        try:
            scene.render.engine = engine
            if engine == "CYCLES":
                scene.cycles.samples = 48
            return engine
        except Exception:  # noqa: BLE001 - keep trying engines
            continue
    return scene.render.engine


def export_glb(out_dir):
    path = os.path.join(out_dir, "scene-%s.glb" % os.urandom(3).hex())
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", export_apply=True)
    STATE["files"].append(path)


def render_still(out_dir, options):
    set_engine()
    scene = bpy.context.scene
    size = int(options.get("size") or 1024)
    scene.render.resolution_x = size
    scene.render.resolution_y = size
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    path = os.path.join(out_dir, "still-%s.png" % os.urandom(3).hex())
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    STATE["files"].append(path)


def render_turntable(out_dir, options):
    set_engine()
    scene = bpy.context.scene
    size = int(options.get("size") or 900)
    frames = max(24, min(int(options.get("frames") or 60), 240))
    scene.render.resolution_x = size
    scene.render.resolution_y = size
    scene.render.resolution_percentage = 100
    scene.frame_start = 1
    scene.frame_end = frames

    camera = scene.camera
    bpy.ops.object.empty_add(location=(0, 1.0, 0))
    pivot = bpy.context.active_object
    pivot.name = "Turntable"
    camera.parent = pivot
    camera.matrix_parent_inverse = pivot.matrix_world.inverted()

    pivot.rotation_euler = (0, 0, 0)
    pivot.keyframe_insert("rotation_euler", frame=1)
    pivot.rotation_euler = (0, 0, math.tau)
    pivot.keyframe_insert("rotation_euler", frame=frames)
    if pivot.animation_data and pivot.animation_data.action:
        action = pivot.animation_data.action
        curves = getattr(action, "fcurves", None)
        if curves is None:
            curves = []
            for layer in getattr(action, "layers", []):
                for strip in getattr(layer, "strips", []):
                    for bag in getattr(strip, "channelbags", []):
                        curves.extend(getattr(bag, "fcurves", []))
        for curve in curves:
            for key in curve.keyframe_points:
                key.interpolation = "LINEAR"

    image_settings = scene.render.image_settings
    if hasattr(image_settings, "media_type"):
        image_settings.media_type = "VIDEO"
    image_settings.file_format = "FFMPEG"
    scene.render.ffmpeg.format = "MPEG4"
    scene.render.ffmpeg.codec = "H264"
    scene.render.ffmpeg.constant_rate_factor = "MEDIUM"
    path = os.path.join(out_dir, "turntable-%s.mp4" % os.urandom(3).hex())
    scene.render.filepath = path
    bpy.ops.render.render(animation=True)
    STATE["files"].append(path)


def export_vrm(out_dir):
    try:
        bpy.ops.preferences.addon_enable(module="io_scene_vrm")
    except Exception:  # noqa: BLE001 - report the install hint below
        raise RuntimeError(
            "VRM addon is not installed in this Blender. Install the VRM add-on, rig the "
            "avatar, then run the VRM export again. A GLB export works without it."
        )
    armatures = [obj for obj in bpy.data.objects if obj.type == "ARMATURE"]
    if not armatures:
        raise RuntimeError(
            "VRM needs a rigged humanoid armature. The blockout has no bones yet. "
            "Export GLB, rig it in Blender, then run VRM export again."
        )
    path = os.path.join(out_dir, "avatar-%s.vrm" % os.urandom(3).hex())
    bpy.ops.export_scene.vrm(filepath=path)
    STATE["files"].append(path)


def main():
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    spec_path, out_dir = argv[0], argv[1]
    with open(spec_path, "r", encoding="utf-8") as handle:
        spec = json.load(handle)
    kind = spec.get("kind")
    world = spec.get("world") or {}
    options = spec.get("options") or {}

    camera = build_world(world)
    if kind == "render_still":
        target = Vector((0, 1.0, 0))
        camera.rotation_euler = (target - camera.location).to_track_quat("-Z", "Y").to_euler()
        render_still(out_dir, options)
    elif kind == "turntable":
        render_turntable(out_dir, options)
    elif kind == "vrm":
        export_vrm(out_dir)
    else:
        export_glb(out_dir)
    print("STUDIO_RESULT " + json.dumps({"files": STATE["files"], "assetReport": STATE["assetReport"], "renderProfile": "detailed-control-room-v1"}))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:  # noqa: BLE001 - Blender must exit non-zero on failure
        traceback.print_exc()
        print("STUDIO_ERROR " + str(error))
        sys.exit(1)
