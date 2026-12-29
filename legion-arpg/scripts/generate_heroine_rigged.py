"""
Blender 5.0 Headless Rigged Anime Heroine Generator (with Armature + 11 Action Clips).
Run with:
  "C:\Program Files\Blender Foundation\Blender 5.0\blender.exe" --background --python scripts/generate_heroine_rigged.py

Generates:
  public/models/heroine_rigged.glb
Contains:
  - Full articulated humanoid armature (Pelvis, Spine, Chest, Neck, Head,
    UpperArm_L/R, Forearm_L/R, Hand_L/R, Thigh_L/R, Shin_L/R, Foot_L/R,
    Cape, HairTail)
  - Smooth anime cel-ready character meshes skinned cleanly to their bones
    (material names: Mat_Uniform, Mat_Accent, Mat_Navy, Mat_Skin, Mat_Face, Mat_Hair, Mat_Glow)
  - 11 keyframed Action clips with anticipation, follow-through, and recovery:
    Idle, Run, Melee1, Melee2, Melee3, RangedIdle, RangedFire, Evade, Guard, Skill, Hit
"""

import math
import os
import bpy
from mathutils import Euler, Matrix

OUT_PATH = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "public", "models", "heroine_rigged.glb")
)
os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, rgba):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = rgba
        bsdf.inputs["Roughness"].default_value = 0.5
    return mat


def set_smooth(obj):
    if obj.type == "MESH" and obj.data:
        for p in obj.data.polygons:
            p.use_smooth = True


def add_mesh_to_bone(mesh_obj, arm_obj, bone_name, mat):
    """Assigns 100% weight of mesh_obj to bone_name and parents with Armature modifier."""
    if mat:
        mesh_obj.data.materials.append(mat)
    set_smooth(mesh_obj)
    vg = mesh_obj.vertex_groups.new(name=bone_name)
    all_verts = [v.index for v in mesh_obj.data.vertices]
    vg.add(all_verts, 1.0, "REPLACE")
    mesh_obj.parent = arm_obj
    mod = mesh_obj.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = arm_obj
    return mesh_obj


def add_bevel(obj, width=0.015, segs=2):
    mod = obj.modifiers.new(name="Bevel", type="BEVEL")
    mod.width = width
    mod.segments = segs
    mod.limit_method = "ANGLE"
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)


def create_armature():
    """
    Creates an articulated anime humanoid skeleton.
    Blender coordinate convention:
      +Z = Up, +Y = Character Forward (maps to -Z in Three.js glTF!), +X = Character Left/Right
    Wait: in glTF export (export_yup=True):
      Blender (X, Y, Z) -> Three.js (X, Z, -Y)
      So Blender +Y maps to Three.js -Z (unit forward)!
      Blender +X maps to Three.js +X (unit right)!
      Blender +Z maps to Three.js +Y (up)!
    """
    arm_data = bpy.data.armatures.new("HeroineArmature")
    arm_obj = bpy.data.objects.new("HeroineArmature", arm_data)
    bpy.context.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")

    eb = arm_data.edit_bones

    def add_bone(name, head, tail, parent_name=None):
        b = eb.new(name)
        b.head = head
        b.tail = tail
        if parent_name:
            b.parent = eb[parent_name]
        return b

    # Core spine
    add_bone("Pelvis", (0, 0, 0.86), (0, 0, 0.98))
    add_bone("Spine", (0, 0, 0.98), (0, 0, 1.18), "Pelvis")
    add_bone("Chest", (0, 0, 1.18), (0, 0, 1.38), "Spine")
    add_bone("Neck", (0, 0, 1.38), (0, 0, 1.46), "Chest")
    add_bone("Head", (0, 0, 1.46), (0, 0, 1.72), "Neck")

    # Flowing cape & back hair tail bones
    add_bone("Cape", (0, -0.14, 1.34), (0, -0.24, 0.72), "Chest")
    add_bone("HairTail", (0, -0.16, 1.58), (0, -0.28, 1.12), "Head")

    # Left Arm (-X side — placed cleanly outside torso/collar radius to prevent shoulder clipping)
    add_bone("UpperArm_L", (-0.255, 0, 1.33), (-0.295, 0, 1.08), "Chest")
    add_bone("Forearm_L", (-0.295, 0, 1.08), (-0.305, 0, 0.84), "UpperArm_L")
    add_bone("Hand_L", (-0.305, 0, 0.84), (-0.305, 0, 0.74), "Forearm_L")

    # Right Arm (+X side — CHARM weapon mounts to Hand_R!)
    add_bone("UpperArm_R", (0.255, 0, 1.33), (0.295, 0, 1.08), "Chest")
    add_bone("Forearm_R", (0.295, 0, 1.08), (0.305, 0, 0.84), "UpperArm_R")
    add_bone("Hand_R", (0.305, 0, 0.84), (0.305, 0, 0.74), "Forearm_R")

    # Left Leg (-X side)
    add_bone("Thigh_L", (-0.11, 0, 0.82), (-0.11, 0, 0.44), "Pelvis")
    add_bone("Shin_L", (-0.11, 0, 0.44), (-0.11, 0, 0.10), "Thigh_L")
    add_bone("Foot_L", (-0.11, 0, 0.10), (-0.11, 0.14, 0.04), "Shin_L")

    # Right Leg (+X side)
    add_bone("Thigh_R", (0.11, 0, 0.82), (0.11, 0, 0.44), "Pelvis")
    add_bone("Shin_R", (0.11, 0, 0.44), (0.11, 0, 0.10), "Thigh_R")
    add_bone("Foot_R", (0.11, 0, 0.10), (0.11, 0.14, 0.04), "Shin_R")

    bpy.ops.object.mode_set(mode="OBJECT")
    return arm_obj


def build_heroine_meshes(arm_obj):
    m_uniform = make_mat("Mat_Uniform", (0.95, 0.97, 1.0, 1.0))
    m_accent = make_mat("Mat_Accent", (0.98, 0.80, 0.15, 1.0))
    m_navy = make_mat("Mat_Navy", (0.12, 0.15, 0.25, 1.0))
    m_skin = make_mat("Mat_Skin", (1.0, 0.92, 0.84, 1.0))
    m_face = make_mat("Mat_Face", (1.0, 0.92, 0.84, 1.0))
    m_hair = make_mat("Mat_Hair", (1.0, 0.94, 0.76, 1.0))
    m_glow = make_mat("Mat_Glow", (0.98, 0.82, 0.20, 1.0))

    # Pelvis: Pleated flared battle skirt + hem + belt
    bpy.ops.mesh.primitive_cone_add(vertices=16, radius1=0.35, radius2=0.15, depth=0.34, location=(0, 0, 0.79))
    skirt = bpy.context.active_object
    skirt.name = "Mesh_Skirt"
    add_mesh_to_bone(skirt, arm_obj, "Pelvis", m_navy)

    bpy.ops.mesh.primitive_torus_add(major_radius=0.345, minor_radius=0.018, major_segments=20, minor_segments=8, location=(0, 0, 0.63))
    hem = bpy.context.active_object
    hem.name = "Mesh_SkirtHem"
    add_mesh_to_bone(hem, arm_obj, "Pelvis", m_accent)

    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.165, depth=0.07, location=(0, 0, 0.95))
    belt = bpy.context.active_object
    belt.name = "Mesh_Belt"
    add_mesh_to_bone(belt, arm_obj, "Pelvis", m_accent)

    # Spine & Chest: Fitted anime tunic + sailor collar + ribbon + shoulder armor
    bpy.ops.mesh.primitive_cone_add(vertices=14, radius1=0.145, radius2=0.185, depth=0.22, location=(0, 0, 1.08))
    waist_tunic = bpy.context.active_object
    waist_tunic.name = "Mesh_Waist"
    add_mesh_to_bone(waist_tunic, arm_obj, "Spine", m_uniform)

    bpy.ops.mesh.primitive_cone_add(vertices=14, radius1=0.185, radius2=0.17, depth=0.22, location=(0, 0, 1.28))
    chest = bpy.context.active_object
    chest.name = "Mesh_Chest"
    add_mesh_to_bone(chest, arm_obj, "Chest", m_uniform)

    bpy.ops.mesh.primitive_cone_add(vertices=14, radius1=0.23, radius2=0.19, depth=0.11, location=(0, -0.02, 1.35))
    collar = bpy.context.active_object
    collar.name = "Mesh_Collar"
    add_mesh_to_bone(collar, arm_obj, "Chest", m_navy)

    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.06, location=(0, 0.18, 1.27))
    ribbon = bpy.context.active_object
    ribbon.name = "Mesh_ChestRibbon"
    ribbon.scale = (1.3, 0.45, 0.85)
    bpy.ops.object.transform_apply(scale=True)
    add_mesh_to_bone(ribbon, arm_obj, "Chest", m_glow)

    for side, tag in [(-1, "L"), (1, "R")]:
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(side * 0.25, 0, 1.37))
        pad = bpy.context.active_object
        pad.name = f"Mesh_Pauldron_{tag}"
        pad.scale = (0.14, 0.18, 0.08)
        pad.rotation_euler = (0, side * 0.22, 0)
        bpy.ops.object.transform_apply(scale=True, rotation=True)
        add_bevel(pad, 0.015, 2)
        add_mesh_to_bone(pad, arm_obj, "Chest", m_accent)

    # Flowing Cape
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, -0.20, 1.04))
    cape = bpy.context.active_object
    cape.name = "Mesh_Cape"
    cape.scale = (0.38, 0.04, 0.62)
    cape.rotation_euler = (0.14, 0, 0)
    bpy.ops.object.transform_apply(scale=True, rotation=True)
    add_bevel(cape, 0.01, 2)
    add_mesh_to_bone(cape, arm_obj, "Cape", m_accent)

    # Neck & Head (Face UV sphere + Anime Hair Crown + Bangs + Side Locks + Headband)
    bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.055, depth=0.10, location=(0, 0, 1.42))
    neck = bpy.context.active_object
    neck.name = "Mesh_Neck"
    add_mesh_to_bone(neck, arm_obj, "Neck", m_skin)

    # Face sphere rotated so UV u=0.5 faces +Y in Blender (-Z in Three.js)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=16, radius=0.18, location=(0, 0, 1.59))
    face = bpy.context.active_object
    face.name = "Mesh_Face"
    face.scale = (0.95, 0.93, 1.02)
    face.rotation_euler = (0, 0, -math.pi / 2)
    bpy.ops.object.transform_apply(scale=True, rotation=True)
    add_mesh_to_bone(face, arm_obj, "Head", m_face)

    # Hair crown positioned slightly back & high so the anime face eyes stay completely uncovered!
    bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=14, radius=0.192, location=(0, -0.055, 1.64))
    hair_top = bpy.context.active_object
    hair_top.name = "Mesh_HairCrown"
    hair_top.scale = (1.03, 0.96, 0.94)
    bpy.ops.object.transform_apply(scale=True)
    add_mesh_to_bone(hair_top, arm_obj, "Head", m_hair)

    # Front Bangs (4 locks)
    for i, (bx, by, bz, ry) in enumerate([
        (-0.095, 0.155, 1.65, -0.18),
        (-0.032, 0.172, 1.66, -0.05),
        (0.035, 0.172, 1.66, 0.05),
        (0.098, 0.155, 1.65, 0.18),
    ]):
        bpy.ops.mesh.primitive_cone_add(vertices=6, radius1=0.042, radius2=0.0, depth=0.14, location=(bx, by, bz))
        bang = bpy.context.active_object
        bang.name = f"Mesh_Bang_{i}"
        bang.rotation_euler = (math.pi - 0.16, ry, 0)
        bpy.ops.object.transform_apply(rotation=True)
        add_mesh_to_bone(bang, arm_obj, "Head", m_hair)

    # Side locks
    for side, tag in [(-1, "L"), (1, "R")]:
        bpy.ops.mesh.primitive_cone_add(vertices=7, radius1=0.048, radius2=0.0, depth=0.28, location=(side * 0.155, 0.07, 1.50))
        sl = bpy.context.active_object
        sl.name = f"Mesh_SideLock_{tag}"
        sl.rotation_euler = (math.pi, 0, 0)
        bpy.ops.object.transform_apply(rotation=True)
        add_mesh_to_bone(sl, arm_obj, "Head", m_hair)

    # Headband
    bpy.ops.mesh.primitive_torus_add(major_radius=0.19, minor_radius=0.016, major_segments=20, minor_segments=8, location=(0, 0.01, 1.65))
    hb = bpy.context.active_object
    hb.name = "Mesh_Headband"
    hb.rotation_euler = (0.32, 0, 0)
    bpy.ops.object.transform_apply(rotation=True)
    add_mesh_to_bone(hb, arm_obj, "Head", m_glow)

    # Flowing Back Hair Tail (skinned to HairTail bone)
    bpy.ops.mesh.primitive_cone_add(vertices=10, radius1=0.16, radius2=0.02, depth=0.56, location=(0, -0.22, 1.38))
    tail = bpy.context.active_object
    tail.name = "Mesh_HairTail"
    tail.rotation_euler = (math.pi + 0.22, 0, 0)
    bpy.ops.object.transform_apply(rotation=True)
    add_mesh_to_bone(tail, arm_obj, "HairTail", m_hair)

    # Arms (UpperArm, Forearm, Hand — aligned cleanly with outer shoulder bones at +-0.255..0.305)
    for side, tag in [(-1, "L"), (1, "R")]:
        bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.050, depth=0.25, location=(side * 0.275, 0, 1.205))
        ua = bpy.context.active_object
        ua.name = f"Mesh_UpperArm_{tag}"
        add_mesh_to_bone(ua, arm_obj, f"UpperArm_{tag}", m_uniform)

        bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.044, depth=0.24, location=(side * 0.30, 0, 0.96))
        fa = bpy.context.active_object
        fa.name = f"Mesh_Forearm_{tag}"
        add_mesh_to_bone(fa, arm_obj, f"Forearm_{tag}", m_navy)

        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=8, radius=0.046, location=(side * 0.305, 0.0, 0.82))
        hd = bpy.context.active_object
        hd.name = f"Mesh_Hand_{tag}"
        add_mesh_to_bone(hd, arm_obj, f"Hand_{tag}", m_skin)

    # Legs (Thigh, Shin, Foot — 2-segment articulated legs with knees!)
    for side, tag in [(-1, "L"), (1, "R")]:
        bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.064, depth=0.38, location=(side * 0.11, 0, 0.63))
        th = bpy.context.active_object
        th.name = f"Mesh_Thigh_{tag}"
        add_mesh_to_bone(th, arm_obj, f"Thigh_{tag}", m_skin)

        bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.056, depth=0.34, location=(side * 0.11, 0, 0.27))
        sh = bpy.context.active_object
        sh.name = f"Mesh_Shin_{tag}"
        add_mesh_to_bone(sh, arm_obj, f"Shin_{tag}", m_navy)

        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(side * 0.11, 0.05, 0.07))
        ft = bpy.context.active_object
        ft.name = f"Mesh_Foot_{tag}"
        ft.scale = (0.115, 0.22, 0.13)
        bpy.ops.object.transform_apply(scale=True)
        add_bevel(ft, 0.018, 2)
        add_mesh_to_bone(ft, arm_obj, f"Foot_{tag}", m_uniform)


def create_actions(arm_obj):
    """
    Creates 11 smooth, expressive anime combat Action clips using WORLD-SPACE angle semantics
    converted mathematically into each bone's exact local rest basis so upward & downward bones
    never tilt sideways by mistake!

    World angle convention (Blender: +X right, +Y forward, +Z up):
      (pitch_deg, roll_deg, yaw_deg):
        - pitch > 0 : lean forward (for torso/head) / swing limb FORWARD (+Y)
        - roll  > 0 : tilt right (clockwise from front) / abduct limb outward
        - yaw   > 0 : twist LEFT (counter-clockwise looking from above, around +Z)
    """
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="POSE")

    for pb in arm_obj.pose.bones:
        pb.rotation_mode = "XYZ"

    # Precompute each bone's rest rotation matrix (3x3) in armature space
    rest_rot = {b.name: b.matrix_local.to_3x3() for b in arm_obj.data.bones}

    if not arm_obj.animation_data:
        arm_obj.animation_data_create()

    def reset_pose():
        for pb in arm_obj.pose.bones:
            pb.location = (0, 0, 0)
            pb.rotation_euler = (0, 0, 0)

    def world_deg_to_bone_local_euler(bone_name, pitch_deg, roll_deg, yaw_deg):
        # World rotation in Blender (+X right, +Y forward, +Z up):
        #   - Upward bones: -pitch_deg around +X leans forward (+Y); +roll_deg around +Y tilts right (+X)
        #   - Downward limbs: +pitch_deg around +X swings forward (+Y); -roll_deg around +Y swings RIGHT (+X)!
        #     So with ry = -roll_deg for downward limbs, positive roll_deg ALWAYS swings toward +X (right),
        #     and negative roll_deg ALWAYS swings toward -X (left).
        #     -> Right arm abduction (outward): roll_deg > 0 (+X)
        #     -> Left arm abduction (outward):  roll_deg < 0 (-X)
        b = arm_obj.data.bones[bone_name]
        is_downward = (b.tail_local.z - b.head_local.z) < 0.0
        rx = math.radians(pitch_deg if is_downward else -pitch_deg)
        ry = math.radians(-roll_deg if is_downward else roll_deg)
        rz = math.radians(yaw_deg)
        R_world = Euler((rx, ry, rz), "XYZ").to_matrix()
        R_rest = rest_rot[bone_name]
        R_local = R_rest.inverted() @ R_world @ R_rest
        return R_local.to_euler("XYZ")

    def key_pose(frame, bone_rots, pelvis_loc=(0, 0, 0)):
        reset_pose()
        # Convert world pelvis offset (dx, dy_fwd, dz_up) into Pelvis bone local space
        R_pelvis = rest_rot["Pelvis"]
        local_loc = R_pelvis.inverted() @ Matrix.Translation(pelvis_loc).to_translation()
        arm_obj.pose.bones["Pelvis"].location = local_loc
        for bname, degs in bone_rots.items():
            pb = arm_obj.pose.bones[bname]
            pb.rotation_euler = world_deg_to_bone_local_euler(bname, degs[0], degs[1], degs[2])
        for pb in arm_obj.pose.bones:
            pb.keyframe_insert(data_path="rotation_euler", frame=frame)
        arm_obj.pose.bones["Pelvis"].keyframe_insert(data_path="location", frame=frame)

    def build_action(name, keyframes):
        act = bpy.data.actions.new(name=name)
        arm_obj.animation_data.action = act
        for frame, rots, loc in keyframes:
            key_pose(frame, rots, loc)
        track = arm_obj.animation_data.nla_tracks.new()
        track.name = name
        strip = track.strips.new(name, int(keyframes[0][0]), act)
        strip.action_frame_start = keyframes[0][0]
        strip.action_frame_end = keyframes[-1][0]

    # Note: Pelvis stays level (roll=0, mild pitch) so legs stay firmly planted!
    # 1. Idle (upright anime combat-ready stance, sword held forward-right)
    idle_a = {
        "Pelvis": (0, 0, -6),
        "Chest": (3, 0, 6),
        "UpperArm_L": (14, -10, 0), "Forearm_L": (28, 0, 0),
        "UpperArm_R": (26, 12, 0), "Forearm_R": (36, 0, 0),
        "Thigh_L": (6, -3, 0), "Shin_L": (-10, 0, 0),
        "Thigh_R": (-6, 3, 0), "Shin_R": (-8, 0, 0),
        "Cape": (-10, 0, 0), "HairTail": (-8, 0, 0),
    }
    idle_b = {
        "Pelvis": (0, 0, -6),
        "Chest": (6, 0, 6),
        "UpperArm_L": (18, -12, 0), "Forearm_L": (32, 0, 0),
        "UpperArm_R": (22, 10, 0), "Forearm_R": (32, 0, 0),
        "Thigh_L": (8, -3, 0), "Shin_L": (-12, 0, 0),
        "Thigh_R": (-4, 3, 0), "Shin_R": (-10, 0, 0),
        "Cape": (-15, 0, 0), "HairTail": (-12, 0, 0),
    }
    build_action("Idle", [(0, idle_a, (0, 0, 0)), (24, idle_b, (0, 0, -0.02)), (48, idle_a, (0, 0, 0))])

    # 2. Run (crisp forward-lean anime sprint with zero sideways roll)
    run_1 = {
        "Pelvis": (8, 0, 6), "Chest": (10, 0, -10), "Head": (-12, 0, 4),
        "Thigh_L": (46, 0, 0), "Shin_L": (-24, 0, 0), "Foot_L": (10, 0, 0),
        "Thigh_R": (-38, 0, 0), "Shin_R": (-58, 0, 0), "Foot_R": (-14, 0, 0),
        "UpperArm_L": (-36, -8, 0), "Forearm_L": (64, 0, 0),
        "UpperArm_R": (32, 12, 0), "Forearm_R": (48, 0, 0),
        "Cape": (-34, 0, 0), "HairTail": (-26, 0, 0),
    }
    run_mid1 = {
        "Pelvis": (8, 0, 0), "Chest": (10, 0, 0), "Head": (-12, 0, 0),
        "Thigh_L": (8, 0, 0), "Shin_L": (-20, 0, 0),
        "Thigh_R": (10, 0, 0), "Shin_R": (-72, 0, 0),
        "UpperArm_L": (0, -8, 0), "Forearm_L": (56, 0, 0),
        "UpperArm_R": (12, 12, 0), "Forearm_R": (50, 0, 0),
        "Cape": (-40, 0, 0), "HairTail": (-32, 0, 0),
    }
    run_2 = {
        "Pelvis": (8, 0, -6), "Chest": (10, 0, 10), "Head": (-12, 0, -4),
        "Thigh_L": (-38, 0, 0), "Shin_L": (-58, 0, 0), "Foot_L": (-14, 0, 0),
        "Thigh_R": (46, 0, 0), "Shin_R": (-24, 0, 0), "Foot_R": (10, 0, 0),
        "UpperArm_L": (42, -8, 0), "Forearm_L": (54, 0, 0),
        "UpperArm_R": (-20, 14, 0), "Forearm_R": (56, 0, 0),
        "Cape": (-34, 0, 0), "HairTail": (-26, 0, 0),
    }
    run_mid2 = {
        "Pelvis": (8, 0, 0), "Chest": (10, 0, 0), "Head": (-12, 0, 0),
        "Thigh_L": (10, 0, 0), "Shin_L": (-72, 0, 0),
        "Thigh_R": (8, 0, 0), "Shin_R": (-20, 0, 0),
        "UpperArm_L": (0, -8, 0), "Forearm_L": (56, 0, 0),
        "UpperArm_R": (12, 12, 0), "Forearm_R": (50, 0, 0),
        "Cape": (-40, 0, 0), "HairTail": (-32, 0, 0),
    }
    build_action("Run", [
        (0, run_1, (0, 0, 0.03)),
        (6, run_mid1, (0, 0, -0.04)),
        (12, run_2, (0, 0, 0.03)),
        (18, run_mid2, (0, 0, -0.04)),
        (24, run_1, (0, 0, 0.03)),
    ])

    # 3. Melee1 (Wide horizontal anime slash — level pelvis, crisp torso yaw twist!)
    m1_wind = {
        "Pelvis": (4, 0, -18), "Chest": (6, 0, -34), "Head": (-4, 0, 44),
        "UpperArm_R": (64, 38, -30), "Forearm_R": (26, 0, 0),
        "UpperArm_L": (30, -18, 0), "Forearm_L": (42, 0, 0),
        "Thigh_L": (22, -4, 0), "Shin_L": (-28, 0, 0),
        "Thigh_R": (-18, 4, 0), "Shin_R": (-20, 0, 0),
        "Cape": (-22, 0, -18), "HairTail": (-18, 0, -16),
    }
    m1_hit = {
        "Pelvis": (6, 0, 22), "Chest": (10, 0, 42), "Head": (-8, 0, -52),
        "UpperArm_R": (84, -22, 36), "Forearm_R": (12, 0, 0),
        "UpperArm_L": (-28, -24, 0), "Forearm_L": (48, 0, 0),
        "Thigh_L": (32, -4, 0), "Shin_L": (-36, 0, 0),
        "Thigh_R": (-26, 4, 0), "Shin_R": (-22, 0, 0),
        "Cape": (-42, 0, 28), "HairTail": (-32, 0, 24),
    }
    build_action("Melee1", [
        (0, idle_a, (0, 0, 0)),
        (4, m1_wind, (0, -0.04, -0.05)),
        (10, m1_hit, (0, 0.12, -0.07)),
        (18, idle_a, (0, 0, 0)),
    ])

    # 4. Melee2 (Rising diagonal reverse-kesa slash)
    m2_wind = {
        "Pelvis": (6, 0, 18), "Chest": (10, 0, 26), "Head": (-8, 0, -34),
        "UpperArm_R": (24, -18, 22), "Forearm_R": (42, 0, 0),
        "UpperArm_L": (22, -16, 0), "Forearm_L": (42, 0, 0),
        "Thigh_R": (24, 4, 0), "Shin_R": (-32, 0, 0),
        "Thigh_L": (-18, -4, 0), "Shin_L": (-20, 0, 0),
        "Cape": (-22, 0, 16),
    }
    m2_hit = {
        "Pelvis": (-2, 0, -18), "Chest": (-6, 0, -34), "Head": (6, 0, 44),
        "UpperArm_R": (132, 22, -20), "Forearm_R": (12, 0, 0),
        "UpperArm_L": (-20, -24, 0), "Forearm_L": (54, 0, 0),
        "Thigh_R": (28, 4, 0), "Shin_R": (-26, 0, 0),
        "Thigh_L": (-22, -4, 0), "Shin_L": (-16, 0, 0),
        "Cape": (-36, 0, -24), "HairTail": (-30, 0, -20),
    }
    build_action("Melee2", [
        (0, idle_a, (0, 0, 0)),
        (4, m2_wind, (0, -0.03, -0.06)),
        (10, m2_hit, (0, 0.12, 0.03)),
        (18, idle_a, (0, 0, 0)),
    ])

    # 5. Melee3 (Overhead cleave finisher — upright jump windup -> forward lunge cleave)
    m3_wind = {
        "Pelvis": (-4, 0, -10), "Chest": (-10, 0, -14), "Head": (8, 0, 16),
        "UpperArm_R": (152, 12, 0), "Forearm_R": (22, 0, 0),
        "UpperArm_L": (136, -12, 0), "Forearm_L": (26, 0, 0),
        "Thigh_L": (28, -4, 0), "Shin_L": (-48, 0, 0),
        "Thigh_R": (20, 4, 0), "Shin_R": (-38, 0, 0),
        "Cape": (-44, 0, 0), "HairTail": (-36, 0, 0),
    }
    m3_hit = {
        "Pelvis": (10, 0, 16), "Chest": (18, 0, 24), "Head": (-18, 0, -28),
        "UpperArm_R": (36, -14, 14), "Forearm_R": (10, 0, 0),
        "UpperArm_L": (-30, -26, 0), "Forearm_L": (42, 0, 0),
        "Thigh_L": (36, -4, 0), "Shin_L": (-48, 0, 0),
        "Thigh_R": (-30, 4, 0), "Shin_R": (-26, 0, 0),
        "Cape": (-54, 0, 14), "HairTail": (-42, 0, 10),
    }
    build_action("Melee3", [
        (0, idle_a, (0, 0, 0)),
        (6, m3_wind, (0, -0.05, 0.12)),
        (12, m3_hit, (0, 0.18, -0.10)),
        (22, idle_a, (0, 0, 0)),
    ])

    # 6. RangedIdle (Straight-forward rifle aim: mild torso offset cancelled by UpperArm_R yaw so barrel points DEAD CENTER FORWARD!)
    r_aim = {
        "Pelvis": (2, 0, -8), "Chest": (2, 0, -8), "Head": (-2, 0, 16),
        "UpperArm_R": (84, 8, 16), "Forearm_R": (6, 0, 0),
        "UpperArm_L": (64, -12, -16), "Forearm_L": (24, 0, 0),
        "Thigh_L": (14, -5, 0), "Shin_L": (-18, 0, 0),
        "Thigh_R": (-14, 5, 0), "Shin_R": (-14, 0, 0),
        "Cape": (-12, 0, 0), "HairTail": (-10, 0, 0),
    }
    r_aim2 = dict(r_aim)
    r_aim2["Chest"] = (4, 0, -8)
    build_action("RangedIdle", [(0, r_aim, (0, 0, 0)), (20, r_aim2, (0, 0, -0.015)), (40, r_aim, (0, 0, 0))])

    # 7. RangedFire (Crisp straight-back shoulder recoil keeping barrel aimed forward)
    r_kick = {
        "Pelvis": (0, 0, -10), "Chest": (-5, 0, -8), "Head": (5, 0, 18),
        "UpperArm_R": (96, 8, 18), "Forearm_R": (12, 0, 0),
        "UpperArm_L": (74, -12, -16), "Forearm_L": (30, 0, 0),
        "Thigh_L": (16, -5, 0), "Shin_L": (-20, 0, 0),
        "Thigh_R": (-16, 5, 0), "Shin_R": (-18, 0, 0),
        "Cape": (-24, 0, 0), "HairTail": (-20, 0, 0),
    }
    build_action("RangedFire", [(0, r_aim, (0, 0, 0)), (3, r_kick, (0, -0.06, -0.02)), (12, r_aim, (0, 0, 0))])

    # 8. Evade (Low athletic forward anime dash-step, zero sideways roll)
    evade_pose = {
        "Pelvis": (14, 0, 6), "Chest": (18, 0, -8), "Head": (-22, 0, 2),
        "UpperArm_L": (-46, -14, 0), "Forearm_L": (36, 0, 0),
        "UpperArm_R": (-42, 16, 0), "Forearm_R": (32, 0, 0),
        "Thigh_L": (46, -3, 0), "Shin_L": (-64, 0, 0),
        "Thigh_R": (-38, 3, 0), "Shin_R": (-34, 0, 0),
        "Cape": (-58, 0, 0), "HairTail": (-48, 0, 0),
    }
    build_action("Evade", [(0, idle_a, (0, 0, 0)), (4, evade_pose, (0, 0.10, -0.14)), (14, evade_pose, (0, 0.08, -0.12)), (20, idle_a, (0, 0, 0))])

    # 9. Guard / Parry deflect stance (upright braced stance, CHARM held defensively in front)
    guard_pose = {
        "Pelvis": (4, 0, -16), "Chest": (8, 0, -16), "Head": (-6, 0, 28),
        "UpperArm_R": (68, -18, 28), "Forearm_R": (48, 0, 0),
        "UpperArm_L": (54, 18, -16), "Forearm_L": (58, 0, 0),
        "Thigh_L": (22, -5, 0), "Shin_L": (-28, 0, 0),
        "Thigh_R": (-18, 5, 0), "Shin_R": (-22, 0, 0),
        "Cape": (-20, 0, 0), "HairTail": (-16, 0, 0),
    }
    build_action("Guard", [(0, guard_pose, (0, -0.03, -0.08)), (16, guard_pose, (0, -0.03, -0.08))])

    # 10. Skill / Unique Technique heroic activation pose
    skill_charge = {
        "Pelvis": (2, 0, -14), "Chest": (-8, 0, -12), "Head": (4, 0, 20),
        "UpperArm_R": (146, 16, 0), "Forearm_R": (14, 0, 0),
        "UpperArm_L": (36, -24, 0), "Forearm_L": (54, 0, 0),
        "Thigh_L": (20, -4, 0), "Shin_L": (-24, 0, 0),
        "Thigh_R": (-18, 4, 0), "Shin_R": (-20, 0, 0),
        "Cape": (-48, 0, 0), "HairTail": (-40, 0, 0),
    }
    build_action("Skill", [
        (0, idle_a, (0, 0, 0)),
        (6, skill_charge, (0, 0, 0.05)),
        (14, m3_hit, (0, 0.14, -0.08)),
        (24, idle_a, (0, 0, 0)),
    ])

    # 11. Hit flinch (recoil straight backward, zero sideways roll)
    hit_pose = {
        "Pelvis": (-8, 0, 4), "Chest": (-14, 0, 6), "Head": (-12, 0, -8),
        "UpperArm_L": (26, -28, 0), "Forearm_L": (38, 0, 0),
        "UpperArm_R": (22, 28, 0), "Forearm_R": (38, 0, 0),
        "Thigh_L": (10, -3, 0), "Shin_L": (-18, 0, 0),
        "Thigh_R": (-12, 3, 0), "Shin_R": (-16, 0, 0),
        "Cape": (16, 0, 0),
    }
    build_action("Hit", [(0, hit_pose, (0, -0.08, -0.03)), (12, idle_a, (0, 0, 0))])

    arm_obj.animation_data.action = None
    bpy.ops.object.mode_set(mode="OBJECT")


def main():
    clear_scene()
    arm_obj = create_armature()
    build_heroine_meshes(arm_obj)
    create_actions(arm_obj)

    bpy.ops.export_scene.gltf(
        filepath=OUT_PATH,
        export_format="GLB",
        use_selection=False,
        export_yup=True,
        export_animations=True,
        export_nla_strips=True,
        export_animation_mode="NLA_TRACKS",
        export_skins=True,
    )
    print(f"[OK] Exported rigged anime heroine GLB with 11 animations -> {OUT_PATH}")


if __name__ == "__main__":
    main()
