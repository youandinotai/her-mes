#!/usr/bin/env python3
"""Render proof images from the exported GLB files, not from the build scene.

The turntable imports mannequin-lod0.glb once and moves the camera. The
lineup imports all three levels of detail and places them side by side. This
proves that Blender can read the exported GLBs, as well as that the export
produced them.

Run from the repository root:

    blender -b -P tools/blender/render_mannequin.py -- \
        --glb assets/studio/mannequin --out docs/proof/2026-12-09-studio-pipeline
"""
import argparse
import os
import sys

import bpy
from mathutils import Vector


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_material(name, color, roughness=0.9, metallic=0.0):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    shader = material.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*color, 1.0)
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Metallic"].default_value = metallic
    return material


def setup_world():
    world = bpy.data.worlds.new("StudioWorld")
    world.use_nodes = True
    background = world.node_tree.nodes["Background"]
    background.inputs["Color"].default_value = (0.012, 0.016, 0.019, 1.0)
    background.inputs["Strength"].default_value = 1.0
    bpy.context.scene.world = world


def add_floor():
    bpy.ops.mesh.primitive_plane_add(size=8.0, location=(0, 0, 0))
    floor = bpy.context.object
    floor.name = "StudioFloor"
    floor.data.materials.append(make_material("StudioFloor", (0.018, 0.022, 0.026), roughness=0.75))


def add_light(name, location, energy, size, color=(1.0, 1.0, 1.0)):
    data = bpy.data.lights.new(name, type="AREA")
    data.energy = energy
    data.shape = "DISK"
    data.size = size
    data.color = color
    light = bpy.data.objects.new(name, data)
    light.location = location
    direction = Vector((0, 0, 1.0)) - light.location
    light.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    bpy.context.collection.objects.link(light)


def add_camera():
    data = bpy.data.cameras.new("StudioCamera")
    data.type = "ORTHO"
    data.ortho_scale = 2.15
    camera = bpy.data.objects.new("StudioCamera", data)
    bpy.context.collection.objects.link(camera)
    bpy.context.scene.camera = camera
    return camera


def aim(camera, location, target=(0, 0, 0.92)):
    camera.location = location
    direction = Vector(target) - camera.location
    camera.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def configure_render(width, height, samples, path):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.film_transparent = False
    scene.render.filepath = path


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [obj for obj in bpy.data.objects if obj not in before]


def move(objects, offset):
    # The glTF importer parents the skinned mesh to its armature. Move only the
    # root objects so a child does not receive the offset twice.
    for obj in objects:
        if obj.parent is None:
            obj.location.x += offset


def render_turntable(glb_path, out_dir):
    reset_scene()
    setup_world()
    add_floor()
    add_light("Key", (2.6, -2.8, 3.4), 420.0, 3.0, (1.0, 0.96, 0.90))
    add_light("Fill", (-2.8, -1.6, 1.7), 150.0, 2.5, (0.82, 0.92, 1.0))
    add_light("Rim", (-1.6, 2.6, 2.8), 380.0, 2.0, (1.0, 0.78, 0.44))
    camera = add_camera()
    import_glb(os.path.join(glb_path, "mannequin-lod0.glb"))

    views = [
        ("front", (0.0, -4.2, 0.95)),
        ("three-quarter", (2.95, -3.05, 1.02)),
        ("side", (4.2, 0.0, 0.95)),
        ("back", (0.0, 4.2, 0.95)),
    ]
    for name, location in views:
        aim(camera, location)
        configure_render(720, 900, 28, os.path.join(out_dir, f"turntable-{name}.png"))
        bpy.ops.render.render(write_still=True)


def render_lod_lineup(glb_path, out_dir):
    reset_scene()
    setup_world()
    add_floor()
    add_light("Key", (2.6, -2.8, 3.4), 420.0, 3.0, (1.0, 0.96, 0.90))
    add_light("Fill", (-2.8, -1.6, 1.7), 150.0, 2.5, (0.82, 0.92, 1.0))
    add_light("Rim", (-1.6, 2.6, 2.8), 380.0, 2.0, (1.0, 0.78, 0.44))
    camera = add_camera()
    # Landscape output: ortho_scale spans the width, so cover 2.05 m of height.
    camera.data.ortho_scale = 2.05 * (1000 / 700)

    for index, lod in enumerate(("lod0", "lod1", "lod2")):
        objects = import_glb(os.path.join(glb_path, f"mannequin-{lod}.glb"))
        move(objects, (index - 1) * 0.72)
    aim(camera, (0.0, -4.6, 1.0))
    configure_render(1000, 700, 28, os.path.join(out_dir, "lod-lineup.png"))
    bpy.ops.render.render(write_still=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--glb", default="assets/studio/mannequin")
    parser.add_argument("--out", default="docs/proof/2026-12-09-studio-pipeline")
    parser.add_argument("--only", choices=["turntable", "lineup"], default=None)
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    args = parser.parse_args(argv)
    root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    glb_dir = os.path.abspath(os.path.join(root, args.glb))
    out_dir = os.path.abspath(os.path.join(root, args.out))
    os.makedirs(out_dir, exist_ok=True)

    if args.only in (None, "turntable"):
        render_turntable(glb_dir, out_dir)
    if args.only in (None, "lineup"):
        render_lod_lineup(glb_dir, out_dir)
    print("STUDIO_RENDER_OK")


if __name__ == "__main__":
    main()
