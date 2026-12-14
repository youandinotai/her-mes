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

SHAPES = ("box", "sphere", "cylinder", "torus", "cone", "plane")
STATE = {"files": []}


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


def build_world(world):
    clear_scene()
    bpy.context.scene.render.film_transparent = False
    bpy.context.scene.world.color = (0.02, 0.02, 0.03)

    floor = bpy.ops.mesh.primitive_plane_add(size=26, location=(0, 0, -0.02))
    ground = bpy.context.active_object
    ground.name = "Ground"
    ground.data.materials.append(make_material("ground", "#0b0b0f", rough=0.9, metal=0.3))

    for item in world.get("objects", []):
        shape = item.get("shape") if item.get("shape") in SHAPES else "box"
        position = item.get("position") or [0, 0.5, 0]
        add_shape(
            shape,
            item.get("color", "#888888"),
            (float(position[0]), float(position[2]), float(position[1])),
            float(item.get("scale", 1)),
            item.get("name", "Object"),
        )

    cast = world.get("characters", [])
    total = max(len(cast), 1)
    for index, character in enumerate(cast):
        angle = index / total * math.tau - math.pi / 2
        radius = 4.1 if len(cast) > 4 else 3.3
        x, z = math.cos(angle) * radius, math.sin(angle) * radius
        color = character.get("color", "#ff8a3d")
        body = add_shape("cylinder", color, (x, z, 0.95), 1.0, "%s Body" % character.get("name", "Cast"))
        body.scale = (0.52, 0.52, 1.1)
        head = add_shape("sphere", "#dedee6", (x, z, 1.68), 0.46, "%s Head" % character.get("name", "Cast"))
        head.data.materials.append(make_material("skin", "#dedee6", rough=0.6, metal=0.05))

    # Stage lights: key, rim in the lane accent, cool fill.
    bpy.ops.object.light_add(type="AREA", location=(6, 7, 8))
    key = bpy.context.active_object
    key.name = "Key"
    key.data.energy = 900
    key.data.size = 6

    bpy.ops.object.light_add(type="POINT", location=(-6, -4, 3.4))
    rim = bpy.context.active_object
    rim.name = "Rim"
    rim.data.color = rgba(world.get("accent") or "#57c5b6")[:3]
    rim.data.energy = 500

    bpy.ops.object.light_add(type="AREA", location=(6, 6, 3.4))
    fill = bpy.context.active_object
    fill.name = "Fill"
    fill.data.energy = 260
    fill.data.size = 5

    bpy.ops.object.camera_add(location=(8.4, 5.6, 9.6))
    camera = bpy.context.active_object
    camera.name = "StudioCamera"
    target = Vector((0, 1.0, 0))
    camera.rotation_euler = (target - camera.location).to_track_quat("-Z", "Y").to_euler()
    bpy.context.scene.camera = camera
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
        for curve in pivot.animation_data.action.fcurves:
            for key in curve.keyframe_points:
                key.interpolation = "LINEAR"

    scene.render.image_settings.file_format = "FFMPEG"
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
    print("STUDIO_RESULT " + json.dumps({"files": STATE["files"]}))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:  # noqa: BLE001 - Blender must exit non-zero on failure
        traceback.print_exc()
        print("STUDIO_ERROR " + str(error))
        sys.exit(1)
