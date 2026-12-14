#!/usr/bin/env python3
"""Build the studio rig fixture with Blender, headless.

The fixture is an original, fully clothed mannequin. It is not Claudia and not
a game character. It exists so the studio pipeline has a rigged, all-audience
asset that builds from a clean checkout and proves the VRM bone names, the
outfit coverage, the morph targets and the three levels of detail.

Run from the repository root:

    blender -b -P tools/blender/build_mannequin.py -- --out assets/studio/mannequin

Every input is code in this file. No downloaded mesh, texture or rig is used.
The script writes the three GLB files and their manifest, including SHA-256.
"""
import argparse
import hashlib
import json
import math
import os
import sys

import bpy
from mathutils import Vector

# The core VRM humanoid bones, in the same order as the sheet gate.
CORE_BONES = [
    "hips",
    "spine",
    "chest",
    "upperChest",
    "neck",
    "head",
    "leftUpperLeg",
    "leftLowerLeg",
    "leftFoot",
    "rightUpperLeg",
    "rightLowerLeg",
    "rightFoot",
    "leftShoulder",
    "leftUpperArm",
    "leftLowerArm",
    "leftHand",
    "rightShoulder",
    "rightUpperArm",
    "rightLowerArm",
    "rightHand",
]

EYE_BONES = ["leftEye", "rightEye"]
EXPRESSIONS = ["blink", "happy", "aa"]

MATERIALS = [
    ("coat", "#27515f", 0.50, 0.42, 0.0),
    ("coatLight", "#356a7a", 0.45, 0.42, 0.0),
    ("coatDark", "#18343e", 0.60, 0.38, 0.0),
    ("shell", "#bfe2e6", 0.60, 0.30, 0.0),
    ("visor", "#06141b", 0.75, 0.16, 0.0),
    ("cyan", "#7fd4ff", 0.0, 1.0, 0.8),
    ("amber", "#ffc44d", 0.0, 1.0, 0.6),
]
MAT_INDEX = {name: index for index, (name, *_rest) in enumerate(MATERIALS)}

# name: (head, tail, parent, connected)
BONES = [
    ("hips", (0.0, 0.0, 0.94), (0.0, 0.0, 1.02), None, False),
    ("spine", (0.0, 0.0, 1.02), (0.0, 0.0, 1.16), "hips", True),
    ("chest", (0.0, 0.0, 1.16), (0.0, 0.0, 1.30), "spine", True),
    ("upperChest", (0.0, 0.0, 1.30), (0.0, 0.0, 1.44), "chest", True),
    ("neck", (0.0, 0.0, 1.44), (0.0, 0.0, 1.54), "upperChest", True),
    ("head", (0.0, 0.0, 1.54), (0.0, 0.0, 1.78), "neck", True),
    ("leftEye", (0.037, -0.10, 1.672), (0.037, -0.16, 1.672), "head", False),
    ("rightEye", (-0.037, -0.10, 1.672), (-0.037, -0.16, 1.672), "head", False),
    ("jaw", (0.0, -0.095, 1.638), (0.0, -0.14, 1.615), "head", False),
    ("leftUpperLeg", (0.085, 0.0, 0.92), (0.09, 0.0, 0.51), "hips", False),
    ("leftLowerLeg", (0.09, 0.0, 0.51), (0.09, 0.0, 0.10), "leftUpperLeg", True),
    ("leftFoot", (0.09, 0.0, 0.10), (0.09, -0.13, 0.03), "leftLowerLeg", True),
    ("rightUpperLeg", (-0.085, 0.0, 0.92), (-0.09, 0.0, 0.51), "hips", False),
    ("rightLowerLeg", (-0.09, 0.0, 0.51), (-0.09, 0.0, 0.10), "rightUpperLeg", True),
    ("rightFoot", (-0.09, 0.0, 0.10), (-0.09, -0.13, 0.03), "rightLowerLeg", True),
    ("leftShoulder", (0.04, 0.0, 1.41), (0.19, 0.0, 1.41), "upperChest", False),
    ("leftUpperArm", (0.19, 0.0, 1.41), (0.255, 0.0, 1.17), "leftShoulder", True),
    ("leftLowerArm", (0.255, 0.0, 1.17), (0.285, 0.0, 0.94), "leftUpperArm", True),
    ("leftHand", (0.285, 0.0, 0.94), (0.29, -0.01, 0.86), "leftLowerArm", True),
    ("rightShoulder", (-0.04, 0.0, 1.41), (-0.19, 0.0, 1.41), "upperChest", False),
    ("rightUpperArm", (-0.19, 0.0, 1.41), (-0.255, 0.0, 1.17), "rightShoulder", True),
    ("rightLowerArm", (-0.255, 0.0, 1.17), (-0.285, 0.0, 0.94), "rightUpperArm", True),
    ("rightHand", (-0.285, 0.0, 0.94), (-0.29, -0.01, 0.86), "rightLowerArm", True),
]

# Which bones may skin each part. The nearest two segments share the weight.
PART_BONES = {
    "torso": ["hips", "spine", "chest", "upperChest"],
    "skirt": ["hips", "spine"],
    "pelvis": ["hips", "spine"],
    "neck": ["neck", "head", "upperChest"],
    "head": ["head"],
    "visor": ["head"],
    "headsetL": ["head"],
    "headsetR": ["head"],
    "eyeL": ["leftEye"],
    "eyeR": ["rightEye"],
    "mouth": ["jaw", "head"],
    "shoulderL": ["leftShoulder", "leftUpperArm", "upperChest"],
    "shoulderR": ["rightShoulder", "rightUpperArm", "upperChest"],
    "armL": ["leftShoulder", "leftUpperArm", "leftLowerArm", "leftHand"],
    "armR": ["rightShoulder", "rightUpperArm", "rightLowerArm", "rightHand"],
    "gloveL": ["leftHand"],
    "gloveR": ["rightHand"],
    "legL": ["leftUpperLeg", "leftLowerLeg", "leftFoot"],
    "legR": ["rightUpperLeg", "rightLowerLeg", "rightFoot"],
    "bootL": ["leftFoot", "leftLowerLeg"],
    "bootR": ["rightFoot", "rightLowerLeg"],
}


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_material(name, hex_color, metallic, roughness, emission):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    material.diffuse_color = (*hex_to_rgb(hex_color), 1.0)
    nodes = material.node_tree.nodes
    nodes.clear()
    output = nodes.new("ShaderNodeOutputMaterial")
    shader = nodes.new("ShaderNodeBsdfPrincipled")
    shader.inputs["Base Color"].default_value = (*hex_to_rgb(hex_color), 1.0)
    shader.inputs["Metallic"].default_value = metallic
    shader.inputs["Roughness"].default_value = roughness
    if emission > 0.0:
        shader.inputs["Emission Color"].default_value = (*hex_to_rgb(hex_color), 1.0)
        shader.inputs["Emission Strength"].default_value = emission
    material.node_tree.links.new(shader.outputs["BSDF"], output.inputs["Surface"])
    return material


def hex_to_rgb(value):
    text = value.lstrip("#")
    return tuple(int(text[i : i + 2], 16) / 255.0 for i in (0, 2, 4))


class MeshBuilder:
    """Collect verts and faces, and remember which part each vertex belongs to."""

    def __init__(self):
        self.verts = []
        self.faces = []
        self.face_mats = []
        self.face_smooth = []
        self.parts = {}
        self._part = None
        self._start = 0

    def begin(self, part):
        self._part = part
        self._start = len(self.verts)

    def end(self):
        if self._part is None:
            return
        previous = self.parts.get(self._part)
        start = self._start if previous is None else min(previous[0], self._start)
        self.parts[self._part] = (start, len(self.verts))
        self._part = None

    def add_face(self, indices, material, smooth):
        self.faces.append(tuple(indices))
        self.face_mats.append(MAT_INDEX[material])
        self.face_smooth.append(smooth)

    def sphere(self, part, center, radius, material, segs=28, rings=16, scale=(1, 1, 1), smooth=True):
        self.begin(part)
        cx, cy, cz = center
        sx, sy, sz = scale
        base = len(self.verts)
        top = base
        self.verts.append((cx, cy, cz + radius * sz))
        ring_start = len(self.verts)
        for ring in range(1, rings):
            theta = math.pi * ring / rings
            z = math.cos(theta)
            r = math.sin(theta)
            for seg in range(segs):
                phi = 2.0 * math.pi * seg / segs
                self.verts.append(
                    (cx + radius * r * math.cos(phi) * sx, cy + radius * r * math.sin(phi) * sy, cz + radius * z * sz)
                )
        bottom = len(self.verts)
        self.verts.append((cx, cy, cz - radius * sz))
        first_ring = ring_start
        for seg in range(segs):
            nxt = (seg + 1) % segs
            self.add_face([top, first_ring + seg, first_ring + nxt], material, smooth)
        for ring in range(rings - 2):
            a = ring_start + ring * segs
            b = a + segs
            for seg in range(segs):
                nxt = (seg + 1) % segs
                self.add_face([a + seg, b + seg, b + nxt, a + nxt], material, smooth)
        last_ring = ring_start + (rings - 2) * segs
        for seg in range(segs):
            nxt = (seg + 1) % segs
            self.add_face([last_ring + seg, bottom, last_ring + nxt], material, smooth)
        self.end()

    def cylinder(self, part, p0, p1, r0, r1, material, sides=20, smooth=True):
        self.begin(part)
        a = Vector(p0)
        b = Vector(p1)
        axis = (b - a).normalized()
        helper = Vector((0.0, 0.0, 1.0)) if abs(axis.z) < 0.9 else Vector((1.0, 0.0, 0.0))
        u = axis.cross(helper).normalized()
        v = axis.cross(u).normalized()
        base = len(self.verts)
        for radius, point in ((r0, a), (r1, b)):
            for side in range(sides):
                angle = 2.0 * math.pi * side / sides
                offset = u * (math.cos(angle) * radius) + v * (math.sin(angle) * radius)
                self.verts.append(tuple(point + offset))
        for side in range(sides):
            nxt = (side + 1) % sides
            self.add_face([base + side, base + sides + side, base + sides + nxt, base + nxt], material, smooth)
        self.add_face([base + i for i in range(sides)][::-1], material, False)
        self.add_face([base + sides + i for i in range(sides)], material, False)
        self.end()

    def loft(self, part, rings, material, sides=32, smooth=True):
        """rings: [(center, rx, ry), ...] from bottom to top."""
        self.begin(part)
        base = len(self.verts)
        for center, rx, ry in rings:
            cx, cy, cz = center
            for side in range(sides):
                angle = 2.0 * math.pi * side / sides
                self.verts.append((cx + math.cos(angle) * rx, cy + math.sin(angle) * ry, cz))
        for ring in range(len(rings) - 1):
            a = base + ring * sides
            b = a + sides
            for side in range(sides):
                nxt = (side + 1) % sides
                self.add_face([a + side, b + side, b + nxt, a + nxt], material, smooth)
        self.add_face([base + i for i in range(sides)][::-1], material, False)
        top = base + (len(rings) - 1) * sides
        self.add_face([top + i for i in range(sides)], material, False)
        self.end()

    def box(self, part, center, size, material, smooth=False):
        self.begin(part)
        cx, cy, cz = center
        sx, sy, sz = (value / 2.0 for value in size)
        base = len(self.verts)
        for dz in (-1, 1):
            for dy in (-1, 1):
                for dx in (-1, 1):
                    self.verts.append((cx + dx * sx, cy + dy * sy, cz + dz * sz))
        quads = [
            (0, 1, 3, 2),
            (4, 6, 7, 5),
            (0, 4, 5, 1),
            (2, 3, 7, 6),
            (0, 2, 6, 4),
            (1, 5, 7, 3),
        ]
        for quad in quads:
            self.add_face([base + index for index in quad], material, smooth)
        self.end()


def build_mesh():
    builder = MeshBuilder()
    # Torso jacket, short coat hem and trousers waist.
    builder.loft(
        "torso",
        [
            ((0, 0, 0.92), 0.165, 0.105),
            ((0, 0, 1.02), 0.172, 0.108),
            ((0, 0, 1.14), 0.186, 0.112),
            ((0, 0, 1.28), 0.200, 0.115),
            ((0, 0, 1.40), 0.205, 0.115),
            ((0, 0, 1.46), 0.188, 0.100),
        ],
        "coat",
    )
    builder.loft(
        "skirt",
        [
            ((0, 0, 0.82), 0.212, 0.132),
            ((0, 0, 0.88), 0.198, 0.122),
            ((0, 0, 0.94), 0.180, 0.112),
        ],
        "coat",
    )
    builder.loft(
        "pelvis",
        [
            ((0, 0, 0.84), 0.150, 0.095),
            ((0, 0, 0.90), 0.158, 0.098),
            ((0, 0, 0.96), 0.165, 0.102),
        ],
        "coatDark",
    )
    # Neck and head shell.
    builder.cylinder("neck", (0, 0, 1.44), (0, 0, 1.565), 0.052, 0.045, "coatDark", sides=18)
    builder.sphere("head", (0, 0, 1.665), 0.105, "shell", segs=32, rings=18, scale=(1.0, 0.94, 1.06))
    builder.box("visor", (0, -0.094, 1.668), (0.162, 0.032, 0.062), "visor")
    builder.cylinder("headsetL", (0.100, 0, 1.665), (0.130, 0, 1.665), 0.031, 0.031, "amber", sides=18)
    builder.cylinder("headsetR", (-0.100, 0, 1.665), (-0.130, 0, 1.665), 0.031, 0.031, "amber", sides=18)
    builder.sphere("eyeL", (0.037, -0.112, 1.672), 0.0125, "cyan", segs=16, rings=10, scale=(1.0, 0.5, 1.0))
    builder.sphere("eyeR", (-0.037, -0.112, 1.672), 0.0125, "cyan", segs=16, rings=10, scale=(1.0, 0.5, 1.0))
    builder.box("mouth", (0, -0.111, 1.632), (0.036, 0.010, 0.011), "cyan")
    # Shoulders, arms and gloves.
    for side, sign in (("L", 1), ("R", -1)):
        builder.sphere(f"shoulder{side}", (sign * 0.185, 0, 1.410), 0.066, "coatLight", segs=20, rings=12, scale=(1, 0.92, 0.92))
        builder.cylinder(f"arm{side}", (sign * 0.195, 0, 1.410), (sign * 0.255, 0, 1.170), 0.055, 0.048, "coat", sides=20)
        builder.sphere(f"arm{side}", (sign * 0.255, 0, 1.170), 0.050, "coat", segs=16, rings=10)
        builder.cylinder(f"arm{side}", (sign * 0.255, 0, 1.170), (sign * 0.285, 0, 0.940), 0.048, 0.038, "coat", sides=20)
        builder.sphere(f"glove{side}", (sign * 0.289, -0.005, 0.890), 0.050, "coatDark", segs=20, rings=12, scale=(0.9, 1.05, 1.15))
    # Legs and boots.
    for side, sign in (("L", 1), ("R", -1)):
        builder.cylinder(f"leg{side}", (sign * 0.085, 0, 0.920), (sign * 0.090, 0, 0.510), 0.072, 0.058, "coatDark", sides=20)
        builder.sphere(f"leg{side}", (sign * 0.090, 0, 0.510), 0.060, "coatDark", segs=18, rings=10)
        builder.cylinder(f"leg{side}", (sign * 0.090, 0, 0.510), (sign * 0.090, 0, 0.120), 0.058, 0.045, "coatDark", sides=20)
        builder.box(f"boot{side}", (sign * 0.090, -0.030, 0.065), (0.120, 0.245, 0.130), "coatDark")
        builder.cylinder(f"boot{side}", (sign * 0.090, 0.005, 0.130), (sign * 0.090, 0.005, 0.190), 0.058, 0.055, "coatDark", sides=18)

    mesh = bpy.data.meshes.new("StudioMannequin")
    mesh.from_pydata(builder.verts, [], builder.faces)
    mesh.validate(verbose=False)
    mesh.update()
    for index, polygon in enumerate(mesh.polygons):
        polygon.material_index = builder.face_mats[index]
        polygon.use_smooth = builder.face_smooth[index]
    return mesh, builder


def build_armature():
    armature = bpy.data.armatures.new("StudioRig")
    rig = bpy.data.objects.new("StudioRig", armature)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    for name, head, tail, parent, connected in BONES:
        bone = armature.edit_bones.new(name)
        bone.head = head
        bone.tail = tail
        if parent:
            bone.parent = armature.edit_bones[parent]
            bone.use_connect = connected
    bpy.ops.object.mode_set(mode="OBJECT")
    rig.select_set(False)
    return rig


def distance_to_segment(point, head, tail):
    p = Vector(point)
    a = Vector(head)
    b = Vector(tail)
    ab = b - a
    length_sq = ab.length_squared
    if length_sq == 0.0:
        return (p - a).length
    t = max(0.0, min(1.0, (p - a).dot(ab) / length_sq))
    return (p - (a + ab * t)).length


def skin_mesh(obj, rig, builder):
    bone_segments = {name: (head, tail) for name, head, tail, _parent, _connected in BONES}
    groups = {name: obj.vertex_groups.new(name=name) for name in bone_segments}
    deliver = {name: [] for name in bone_segments}
    for part, (start, end) in builder.parts.items():
        candidates = PART_BONES[part]
        for index in range(start, end):
            point = obj.data.vertices[index].co
            if len(candidates) == 1:
                deliver[candidates[0]].append((index, 1.0))
                continue
            scored = sorted(
                ((distance_to_segment(point, *bone_segments[bone]), bone) for bone in candidates),
                key=lambda entry: entry[0],
            )[:2]
            weights = [(bone, 1.0 / (distance + 0.01) ** 3) for distance, bone in scored]
            total = sum(weight for _bone, weight in weights)
            for bone, weight in weights:
                deliver[bone].append((index, weight / total))
    for bone, entries in deliver.items():
        for index, weight in entries:
            groups[bone].add([index], weight, "REPLACE")
    # The armature modifier does the skinning. Do not parent the mesh to the
    # armature object: the glTF validator warns when a skinned mesh is not a
    # root node, and the parent transform is not needed here.
    modifier = obj.modifiers.new("Armature", "ARMATURE")
    modifier.object = rig


def add_expressions(obj, builder):
    obj.shape_key_add(name="Basis", from_mix=False)
    verts = [vertex.co.copy() for vertex in obj.data.vertices]

    def add_key(name, changes):
        key = obj.shape_key_add(name=name, from_mix=False)
        for index, co in enumerate(verts):
            key.data[index].co = co
        for index, co in changes.items():
            key.data[index].co = co
        key.value = 0.0

    blink = {}
    for part in ("eyeL", "eyeR"):
        start, end = builder.parts[part]
        center_z = 1.672
        for index in range(start, end):
            x, y, z = verts[index]
            blink[index] = Vector((x, y, center_z + (z - center_z) * 0.10))
    add_key("blink", blink)

    happy = {}
    start, end = builder.parts["mouth"]
    for index in range(start, end):
        x, y, z = verts[index]
        if abs(x) > 0.010:
            happy[index] = Vector((x, y, z + 0.009))
    add_key("happy", happy)

    aa = {}
    start, end = builder.parts["mouth"]
    center_z = 1.632
    for index in range(start, end):
        x, y, z = verts[index]
        if z < center_z:
            aa[index] = Vector((x, y, z - 0.010))
        else:
            aa[index] = Vector((x, y, z + 0.002))
    add_key("aa", aa)


def triangle_count(obj):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh()
    mesh.calc_loop_triangles()
    count = len(mesh.loop_triangles)
    evaluated.to_mesh_clear()
    return count


def export_glb(path, rig, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_animations=False,
        export_skins=True,
        export_morph=True,
        export_morph_normal=True,
        export_morph_tangent=False,
        export_image_format="NONE",
    )
    rig.select_set(False)
    obj.select_set(False)


def decimate_to(obj, target):
    current = triangle_count(obj)
    ratio = min(1.0, target / max(current, 1))
    modifier = obj.modifiers.new("LOD", "DECIMATE")
    modifier.decimate_type = "COLLAPSE"
    modifier.ratio = ratio
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.modifier_move_to_index(modifier=modifier.name, index=0)
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    obj.select_set(False)
    return triangle_count(obj)


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default="assets/studio/mannequin")
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    args = parser.parse_args(argv)
    root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    out_dir = os.path.abspath(os.path.join(root, args.out))

    reset_scene()
    materials = [make_material(*entry) for entry in MATERIALS]
    mesh, builder = build_mesh()
    obj = bpy.data.objects.new("StudioMannequin", mesh)
    bpy.context.collection.objects.link(obj)
    for material in materials:
        obj.data.materials.append(material)
    rig = build_armature()
    skin_mesh(obj, rig, builder)
    add_expressions(obj, builder)

    base_tris = triangle_count(obj)
    if base_tris <= 0:
        raise SystemExit("the mannequin mesh is empty")

    assets = []
    # The budget is a ceiling. LOD1 and LOD2 halve the geometry so the three
    # levels differ even when the full mesh starts below the ceiling.
    targets = [
        ("lod0", None),
        ("lod1", min(8000, max(1, base_tris // 2))),
        ("lod2", min(2000, max(1, base_tris // 4))),
    ]
    for name, target in targets:
        if target is not None:
            if obj.data.shape_keys:
                obj.shape_key_clear()
            actual = decimate_to(obj, target)
        else:
            actual = triangle_count(obj)
        path = os.path.join(out_dir, f"mannequin-{name}.glb")
        export_glb(path, rig, obj)
        size = os.path.getsize(path)
        assets.append(
            {
                "id": f"studio-mannequin-{name}",
                "path": os.path.relpath(path, root).replace(os.sep, "/"),
                "sha256": sha256_file(path),
                "license": "CC0-1.0",
                "source": "Original work made by tools/blender/build_mannequin.py in this repository. No third-party mesh, texture, rig or animation.",
                "triangles": actual,
                "budget": {"lod0": 20000, "lod1": 8000, "lod2": 2000}[name],
                "bytes": size,
                "lod": int(name[-1]),
            }
        )

    manifest = {
        "schemaVersion": 1,
        "character": "studio-mannequin",
        "kind": "studio-rig-fixture",
        "generatedBy": "tools/blender/build_mannequin.py",
        "rig": {
            "standard": "vrm-humanoid",
            "bones": CORE_BONES + EYE_BONES + ["jaw"],
            "expressions": EXPRESSIONS,
        },
        "outfit": {
            "head": "Machine shell, visor and headset",
            "top": "High-collar jacket",
            "bottom": "Full trousers",
            "feet": "Covered boots",
            "hands": "Operator gloves",
            "accessory": "None",
        },
        "materials": [entry[0] for entry in MATERIALS],
        "blenderVersion": bpy.app.version_string,
        "assets": assets,
    }
    manifest_path = os.path.join(out_dir, "manifest.json")
    with open(manifest_path, "w", encoding="utf-8", newline="\n") as handle:
        json.dump(manifest, handle, indent=2)
        handle.write("\n")

    print("STUDIO_BUILD_OK")
    for asset in assets:
        print(f"  {asset['id']}: {asset['triangles']} triangles, {asset['bytes']} bytes, {asset['sha256'][:12]}")


if __name__ == "__main__":
    main()
