"""
Blender 5.0 Headless Asset Generator for Legion ARPG (Anime-Style 3D Models).
Run with:
  "C:\Program Files\Blender Foundation\Blender 5.0\blender.exe" --background --python scripts/generate_anime_assets.py

Generates high-detail beveled/sculpted anime-style GLB models in public/models/:
  - charm_weapon.glb  (mechanical transforming CHARM with named articulated parts)
  - enemy_small.glb   (sleek armored quadruped HUGE stalker with dorsal crystals)
  - enemy_medium.glb  (horned armored juggernaut knight with energy cleaver)
  - enemy_large.glb   (colossal seraph-titan boss with 6 articulated crystal wings & greatsword)
"""

import math
import os
import bpy
import bmesh

OUT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "public", "models"))
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, rgba, metallic=0.2, roughness=0.45, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = rgba
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Roughness"].default_value = roughness
        if emission is not None and "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = emission
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def add_bevel(obj, width=0.015, segments=2):
    mod = obj.modifiers.new(name="Bevel", type="BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)


def set_smooth(obj):
    if obj.type == "MESH" and obj.data:
        for p in obj.data.polygons:
            p.use_smooth = True


def make_empty(name, location=(0, 0, 0), parent=None):
    empty = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(empty)
    empty.location = location
    if parent:
        empty.parent = parent
    return empty


def create_box(name, size, location=(0, 0, 0), rotation=(0, 0, 0), mat=None, bevel=0.015, parent=None):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=location, rotation=rotation)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel > 0:
        add_bevel(obj, bevel, 2)
    if mat:
        obj.data.materials.append(mat)
    if parent:
        obj.parent = parent
    return obj


def create_cylinder(name, radius, depth, verts=16, location=(0, 0, 0), rotation=(0, 0, 0), mat=None, parent=None, bevel=0.008):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=location, rotation=rotation)
    obj = bpy.context.active_object
    obj.name = name
    if bevel > 0:
        add_bevel(obj, bevel, 2)
    set_smooth(obj)
    if mat:
        obj.data.materials.append(mat)
    if parent:
        obj.parent = parent
    return obj


def create_cone(name, r1, r2, depth, verts=8, location=(0, 0, 0), rotation=(0, 0, 0), mat=None, parent=None):
    bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=r1, radius2=r2, depth=depth, location=location, rotation=rotation)
    obj = bpy.context.active_object
    obj.name = name
    set_smooth(obj)
    if mat:
        obj.data.materials.append(mat)
    if parent:
        obj.parent = parent
    return obj


def create_blade_mesh(name, length, width, thickness, mat, parent=None, location=(0, 0, 0), flip_z=False):
    """Creates a sharp sculpted anime sword/CHARM blade extending along +Y in Blender (-Z in glTF)."""
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bm = bmesh.new()

    s = -1.0 if flip_z else 1.0
    # 5 cross-sections along +Y (which maps to -Z forward in Three.js glTF)
    # Profile: diamond cross-section tapering sharply to a spear-like anime point
    sections = [
        (0.0, width * 0.85, thickness * 0.9),
        (length * 0.18, width * 1.12, thickness),
        (length * 0.72, width * 0.92, thickness * 0.85),
        (length * 0.92, width * 0.42, thickness * 0.45),
    ]
    rings = []
    for y, w, th in sections:
        v_top = bm.verts.new((0, y, s * w * 0.65))
        v_r = bm.verts.new((th * 0.5, y, 0))
        v_bot = bm.verts.new((0, y, -s * w * 0.35))
        v_l = bm.verts.new((-th * 0.5, y, 0))
        rings.append([v_top, v_r, v_bot, v_l])

    tip = bm.verts.new((0, length, s * width * 0.15))

    # Connect rings
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for j in range(4):
            jn = (j + 1) % 4
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))

    # Cap base
    bm.faces.new((rings[0][3], rings[0][2], rings[0][1], rings[0][0]))
    # Connect last ring to tip
    last = rings[-1]
    for j in range(4):
        jn = (j + 1) % 4
        bm.faces.new((last[j], last[jn], tip))

    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()

    obj.location = location
    if mat:
        obj.data.materials.append(mat)
    if parent:
        obj.parent = parent
    return obj


def export_glb(filename):
    path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=False,
        export_yup=True,
        export_apply=False,
    )
    print(f"[OK] Exported {path}")


def build_charm_weapon():
    """
    High-detail mechanical CHARM transforming weapon.
    Blender +Y maps to Three.js -Z (weapon forward).
    Named nodes match TransformingWeaponRig parts:
      Receiver, BladeUpper, BladeLower, BarrelSlide, WingL, WingR, MagiCore
    """
    clear_scene()
    m_metal = make_mat("CHARM_Metal", (0.90, 0.94, 0.98, 1.0), metallic=0.75, roughness=0.22)
    m_dark = make_mat("CHARM_Dark", (0.14, 0.18, 0.28, 1.0), metallic=0.55, roughness=0.35)
    m_accent = make_mat("CHARM_Accent", (0.22, 0.72, 0.98, 1.0), metallic=0.35, roughness=0.28)
    m_glow = make_mat("CHARM_Glow", (0.85, 0.96, 1.0, 1.0), metallic=0.1, roughness=0.15, emission=(0.4, 0.85, 1.0, 1.0), emission_strength=3.5)

    root = make_empty("CHARM_Root")

    # Receiver housing + tactical rail + energy cylinder
    receiver = make_empty("Receiver", (0, 0, 0), root)
    create_box("Rec_Chassis", (0.11, 0.56, 0.13), (0, 0.26, 0), mat=m_dark, bevel=0.018, parent=receiver)
    create_box("Rec_TopRail", (0.065, 0.50, 0.042), (0, 0.28, 0.08), mat=m_metal, bevel=0.008, parent=receiver)
    create_box("Rec_Grip", (0.065, 0.10, 0.16), (0, 0.05, -0.10), rotation=(0.25, 0, 0), mat=m_dark, bevel=0.01, parent=receiver)
    create_cylinder("Rec_CylL", 0.024, 0.36, 12, (-0.065, 0.30, 0.02), (math.pi / 2, 0, 0), mat=m_metal, parent=receiver, bevel=0.004)
    create_cylinder("Rec_CylR", 0.024, 0.36, 12, (0.065, 0.30, 0.02), (math.pi / 2, 0, 0), mat=m_metal, parent=receiver, bevel=0.004)

    # Rotating Magi Crystal Core
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.075, location=(0, 0.34, 0.01))
    core = bpy.context.active_object
    core.name = "MagiCore"
    core.scale = (0.85, 1.35, 0.85)
    bpy.ops.object.transform_apply(scale=True)
    core.data.materials.append(m_glow)
    core.parent = root

    # Upper & Lower Sculpted Blades
    blade_u = make_empty("BladeUpper", (0, 0.18, 0.055), root)
    create_blade_mesh("BladeU_Steel", 1.18, 0.11, 0.04, m_metal, parent=blade_u, location=(0, 0, 0))
    create_blade_mesh("BladeU_Edge", 1.14, 0.125, 0.014, m_glow, parent=blade_u, location=(0, 0.02, 0.01))

    blade_l = make_empty("BladeLower", (0, 0.18, -0.055), root)
    create_blade_mesh("BladeL_Steel", 0.96, 0.085, 0.036, m_dark, parent=blade_l, location=(0, 0, 0), flip_z=True)
    create_blade_mesh("BladeL_Edge", 0.92, 0.095, 0.012, m_glow, parent=blade_l, location=(0, 0.02, -0.01), flip_z=True)

    # Telescoping Rifle Barrel + Muzzle Brake
    barrel = make_empty("BarrelSlide", (0, 0, 0), root)
    create_cylinder("Barrel_Tube", 0.030, 1.05, 14, (0, 0.50, 0), (math.pi / 2, 0, 0), mat=m_metal, parent=barrel, bevel=0.004)
    create_box("Muzzle_Brake", (0.088, 0.17, 0.088), (0, 1.02, 0), mat=m_dark, bevel=0.012, parent=barrel)
    create_cylinder("Muzzle_Emitter", 0.038, 0.06, 10, (0, 1.11, 0), (math.pi / 2, 0, 0), mat=m_glow, parent=barrel, bevel=0.002)

    # Mechanical Lock Wings (left & right)
    wing_l = make_empty("WingL", (-0.10, 0.34, 0), root)
    create_box("WingL_Plate", (0.18, 0.42, 0.04), (-0.04, 0, 0), rotation=(0, 0, 0.18), mat=m_accent, bevel=0.01, parent=wing_l)
    create_box("WingL_Trim", (0.12, 0.32, 0.05), (-0.02, 0.02, 0), mat=m_glow, bevel=0.005, parent=wing_l)

    wing_r = make_empty("WingR", (0.10, 0.34, 0), root)
    create_box("WingR_Plate", (0.18, 0.42, 0.04), (0.04, 0, 0), rotation=(0, 0, -0.18), mat=m_accent, bevel=0.01, parent=wing_r)
    create_box("WingR_Trim", (0.12, 0.32, 0.05), (0.02, 0.02, 0), mat=m_glow, bevel=0.005, parent=wing_r)

    export_glb("charm_weapon.glb")


def build_enemy_small():
    """High-detail anime quadruped HUGE beast (Small)."""
    clear_scene()
    m_armor = make_mat("EnemyArmor", (0.52, 0.08, 0.22, 1.0), metallic=0.45, roughness=0.32)
    m_dark = make_mat("EnemyDark", (0.12, 0.08, 0.16, 1.0), metallic=0.35, roughness=0.45)
    m_bone = make_mat("EnemyBone", (0.86, 0.84, 0.82, 1.0), metallic=0.1, roughness=0.4)
    m_glow = make_mat("EnemyGlow", (1.0, 0.18, 0.35, 1.0), emission=(1.0, 0.15, 0.32, 1.0), emission_strength=4.0)

    body = make_empty("Body", (0, 0, 0.64))
    create_box("Torso_Core", (0.58, 1.05, 0.42), (0, 0, 0), mat=m_armor, bevel=0.09, parent=body)
    create_box("Shoulder_Shell", (0.70, 0.44, 0.48), (0, 0.26, 0.04), mat=m_dark, bevel=0.08, parent=body)

    # Dorsal crystal ridge
    for i in range(4):
        create_cone(
            f"Spine_{i}", 0.10 - i * 0.015, 0.0, 0.42 - i * 0.05, 5,
            location=(0, 0.34 - i * 0.28, 0.32),
            rotation=(-0.38, 0, 0),
            mat=m_glow, parent=body,
        )

    # Tail blade
    create_blade_mesh("Tail_Blade", 0.78, 0.16, 0.05, m_bone, parent=body, location=(0, -0.52, 0.14))

    # Predator head with triple glowing eyes & jaw fangs
    head = make_empty("Head", (0, 0.64, 0.16), body)
    create_cone("Skull", 0.28, 0.05, 0.62, 6, (0, 0.24, 0), (-math.pi / 2, 0, 0), mat=m_dark, parent=head)
    for idx, (ex, ey, ez) in enumerate([(-0.11, 0.28, 0.08), (0.11, 0.28, 0.08), (0, 0.34, 0.14)]):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.055, location=(ex, ey, ez))
        eye = bpy.context.active_object
        eye.name = f"Eye_{idx}"
        eye.data.materials.append(m_glow)
        eye.parent = head

    # 4 articulated clawed legs
    for name, lx, ly in [("LegFL", -0.34, 0.34), ("LegFR", 0.34, 0.34), ("LegBL", -0.34, -0.36), ("LegBR", 0.34, -0.36)]:
        leg = make_empty(name, (lx, ly, -0.08), body)
        create_box(f"{name}_Upper", (0.15, 0.18, 0.42), (0, 0, -0.22), mat=m_dark, bevel=0.04, parent=leg)
        create_cone(f"{name}_Claw", 0.08, 0.0, 0.24, 4, (0, 0.10, -0.48), (-math.pi / 2, 0, 0), mat=m_bone, parent=leg)

    export_glb("enemy_small.glb")


def build_enemy_medium():
    """High-detail anime Heavy Knight Juggernaut (Medium)."""
    clear_scene()
    m_armor = make_mat("EnemyArmor", (0.42, 0.07, 0.19, 1.0), metallic=0.55, roughness=0.3)
    m_dark = make_mat("EnemyDark", (0.11, 0.08, 0.16, 1.0), metallic=0.4, roughness=0.42)
    m_bone = make_mat("EnemyBone", (0.86, 0.84, 0.82, 1.0), metallic=0.15, roughness=0.35)
    m_glow = make_mat("EnemyGlow", (1.0, 0.22, 0.42, 1.0), emission=(1.0, 0.18, 0.38, 1.0), emission_strength=4.2)
    m_core = make_mat("WeakCore", (1.0, 0.88, 0.25, 1.0), emission=(1.0, 0.85, 0.15, 1.0), emission_strength=4.5)

    body = make_empty("Body", (0, 0, 1.32))
    create_box("Torso_Armor", (1.12, 0.78, 1.15), (0, 0, 0.45), mat=m_armor, bevel=0.12, parent=body)
    create_box("Chest_Plate", (0.94, 0.50, 0.70), (0, 0.24, 0.58), mat=m_dark, bevel=0.08, parent=body)

    # Spiked Shoulder Pauldrons
    for side in (-1, 1):
        create_box(f"Pauldron_{side}", (0.48, 0.74, 0.44), (side * 0.78, 0, 0.94), rotation=(0, -side * 0.22, 0), mat=m_dark, bevel=0.07, parent=body)
        create_cone(f"Horn_{side}", 0.12, 0.0, 0.54, 5, (side * 0.92, 0, 1.24), (0, -side * 0.55, 0), mat=m_bone, parent=body)

    # Horned Knight Helm
    head = make_empty("Head", (0, 0.08, 1.22), body)
    create_box("Helm", (0.46, 0.50, 0.48), (0, 0, 0), mat=m_dark, bevel=0.10, parent=head)
    create_box("Visor", (0.40, 0.10, 0.10), (0, 0.24, 0.02), mat=m_glow, bevel=0.01, parent=head)
    create_cone("Crest", 0.10, 0.0, 0.52, 4, (0, 0.05, 0.42), (0.25, 0, 0), mat=m_bone, parent=head)

    # Arms + Giant Energy Cleaver
    arm_l = make_empty("ArmL", (-0.84, 0, 0.85), body)
    create_box("ArmL_Mesh", (0.30, 0.32, 0.92), (0, 0, -0.44), mat=m_armor, bevel=0.07, parent=arm_l)

    arm_r = make_empty("ArmR", (0.84, 0, 0.85), body)
    create_box("ArmR_Mesh", (0.32, 0.32, 0.92), (0, 0, -0.44), mat=m_armor, bevel=0.07, parent=arm_r)
    create_blade_mesh("Cleaver_Body", 1.95, 0.32, 0.12, m_dark, parent=arm_r, location=(0, 0.10, -0.82))
    create_blade_mesh("Cleaver_Glow", 1.90, 0.35, 0.04, m_glow, parent=arm_r, location=(0, 0.14, -0.82))

    # Heavy Legs
    for name, lx in [("LegL", -0.36), ("LegR", 0.36)]:
        leg = make_empty(name, (lx, 0, -0.10), body)
        create_box(f"{name}_Mesh", (0.36, 0.42, 1.18), (0, 0, -0.58), mat=m_dark, bevel=0.07, parent=leg)

    # Weak Point Crystal
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.30, location=(0, 0.56, 0.48))
    wp = bpy.context.active_object
    wp.name = "WeakCore"
    wp.data.materials.append(m_core)
    wp.parent = body

    export_glb("enemy_medium.glb")


def build_enemy_large():
    """High-detail anime Colossal Seraph-Titan Boss (Large)."""
    clear_scene()
    m_armor = make_mat("EnemyArmor", (0.28, 0.04, 0.14, 1.0), metallic=0.6, roughness=0.28)
    m_dark = make_mat("EnemyDark", (0.10, 0.06, 0.15, 1.0), metallic=0.45, roughness=0.38)
    m_bone = make_mat("EnemyBone", (0.90, 0.87, 0.84, 1.0), metallic=0.15, roughness=0.35)
    m_glow = make_mat("EnemyGlow", (1.0, 0.18, 0.38, 1.0), emission=(1.0, 0.15, 0.36, 1.0), emission_strength=4.5)
    m_core = make_mat("WeakCore", (1.0, 0.90, 0.25, 1.0), emission=(1.0, 0.88, 0.18, 1.0), emission_strength=5.0)

    body = make_empty("Body", (0, 0, 2.08))
    create_cylinder("Torso", 1.05, 2.05, 10, (0, 0, 0.82), mat=m_armor, parent=body, bevel=0.10)
    create_box("Chest_Armor", (1.78, 1.15, 1.15), (0, 0.18, 1.25), mat=m_dark, bevel=0.14, parent=body)

    # 6 Articulated Crystal Wings (WingL / WingR)
    for name, side in [("WingL", -1), ("WingR", 1)]:
        wg = make_empty(name, (side * 1.05, -0.62, 1.55), body)
        for f in range(3):
            create_cone(
                f"{name}_Feather_{f}", 0.32 - f * 0.04, 0.0, 2.45 - f * 0.35, 4,
                location=(side * (0.58 + f * 0.36), -0.15 * f, 0.45 - f * 0.45),
                rotation=(0, side * (0.75 + f * 0.38), 0),
                mat=m_armor if f == 0 else m_glow,
                parent=wg,
            )

    # Crowned Titan Head
    head = make_empty("Head", (0, 0.22, 2.15), body)
    create_box("Skull", (0.78, 0.84, 0.78), (0, 0, 0), mat=m_dark, bevel=0.16, parent=head)
    create_box("Visor", (0.72, 0.18, 0.16), (0, 0.42, 0.04), mat=m_glow, bevel=0.02, parent=head)
    for side in (-1, 1):
        create_cone(f"CrownHorn_{side}", 0.18, 0.0, 1.2, 5, (side * 0.48, 0, 0.68), (0, side * 0.42, 0), mat=m_bone, parent=head)

    # Massive Arms + Colossal Energy Greatsword
    arm_l = make_empty("ArmL", (-1.50, 0, 1.58), body)
    create_box("ArmL_Mesh", (0.56, 0.58, 1.80), (0, 0, -0.82), mat=m_armor, bevel=0.12, parent=arm_l)
    create_cone("ClawL", 0.36, 0.0, 1.30, 5, (0, 0.55, -1.65), (-math.pi / 2, 0, 0), mat=m_glow, parent=arm_l)

    arm_r = make_empty("ArmR", (1.50, 0, 1.58), body)
    create_box("ArmR_Mesh", (0.58, 0.58, 1.80), (0, 0, -0.82), mat=m_armor, bevel=0.12, parent=arm_r)
    create_blade_mesh("Greatsword_Body", 3.25, 0.48, 0.16, m_dark, parent=arm_r, location=(0, 0.12, -1.55))
    create_blade_mesh("Greatsword_Glow", 3.18, 0.52, 0.06, m_glow, parent=arm_r, location=(0, 0.18, -1.55))

    # Titan Legs
    for name, lx in [("LegL", -0.68), ("LegR", 0.68)]:
        leg = make_empty(name, (lx, 0, -0.14), body)
        create_box(f"{name}_Mesh", (0.64, 0.70, 1.92), (0, 0, -0.94), mat=m_dark, bevel=0.12, parent=leg)

    # Exposed Chest Weak Core
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.58, location=(0, 1.10, 1.05))
    wp = bpy.context.active_object
    wp.name = "WeakCore"
    wp.data.materials.append(m_core)
    wp.parent = body

    export_glb("enemy_large.glb")


if __name__ == "__main__":
    build_charm_weapon()
    build_enemy_small()
    build_enemy_medium()
    build_enemy_large()
    print("[DONE] All anime 3D GLB assets generated.")
