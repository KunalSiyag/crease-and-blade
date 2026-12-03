"""
Blender 5.3 headless asset optimizer & animation trimmer/merger for Crease & Blade.
- Strips glTF helper meshes (Icosphere)
- Rotates Tripo +X rigs by -90 deg Z so characters face +Z in Three.js
- Normalizes exact height & feet-at-y=0 pivot
- Trims Tripo retarget animation clips to crisp active motion windows (eliminating dead lead-in & tail bloat!)
- Exports compact WebP albedo-only GLBs (~500-900KB each)
"""
import bpy
import sys
import os
import math
from mathutils import Vector

# Active frame windows discovered from Tripo biped preset keyframe curves (24fps):
# - slash: dead frames 0..25, explosive swing 26..66, dead tail 67..158
# - hurt: crisp hit recoil 0..42, idle tail 43..332
# - idle: clean breathing loop 0..112 (trimming redundant 113..368)
TRIM_WINDOWS = {
    "idle": (0, 112),
    "slash": (26, 66),
    "hurt": (0, 42),
    "run": (0, 30),
    "walk": (0, 56),
}

def parse_args():
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1:]
    else:
        argv = []
    cfg = {
        "base": None,
        "out": None,
        "height": 1.9,
        "tris": 6000,
        "tex": 512,
        "anims": [],
        "rot_z_deg": -90.0,
    }
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--base":
            cfg["base"] = argv[i + 1]; i += 2
        elif a == "--out":
            cfg["out"] = argv[i + 1]; i += 2
        elif a == "--height":
            cfg["height"] = float(argv[i + 1]); i += 2
        elif a == "--tris":
            cfg["tris"] = int(argv[i + 1]); i += 2
        elif a == "--tex":
            cfg["tex"] = int(argv[i + 1]); i += 2
        elif a == "--rot-z":
            cfg["rot_z_deg"] = float(argv[i + 1]); i += 2
        elif a == "--anim":
            k, v = argv[i + 1].split("=", 1)
            cfg["anims"].append((k, v)); i += 2
        else:
            i += 1
    return cfg

def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def get_mesh_bounds(meshes):
    mins = Vector((1e9, 1e9, 1e9))
    maxs = Vector((-1e9, -1e9, -1e9))
    for obj in meshes:
        for v in obj.bound_box:
            w = obj.matrix_world @ Vector(v)
            mins.x = min(mins.x, w.x); mins.y = min(mins.y, w.y); mins.z = min(mins.z, w.z)
            maxs.x = max(maxs.x, w.x); maxs.y = max(maxs.y, w.y); maxs.z = max(maxs.z, w.z)
    return mins, maxs

def decimate_mesh(obj, target_tris):
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    cur_tris = sum(max(1, len(p.vertices) - 2) for p in obj.data.polygons)
    if cur_tris <= target_tris:
        obj.select_set(False)
        return cur_tris
    ratio = max(0.05, min(1.0, float(target_tris) / float(cur_tris)))
    mod = obj.modifiers.new(name="DecimateOrigami", type='DECIMATE')
    mod.decimate_type = 'COLLAPSE'
    mod.ratio = ratio
    mod.use_collapse_triangulate = True
    if len(obj.modifiers) > 1:
        bpy.ops.object.modifier_move_to_index(modifier=mod.name, index=0)
    bpy.ops.object.modifier_apply(modifier=mod.name)
    new_tris = sum(max(1, len(p.vertices) - 2) for p in obj.data.polygons)
    obj.select_set(False)
    return new_tris

def strip_to_albedo_only():
    used_images = set()
    for mat in bpy.data.materials:
        if not mat.use_nodes or not mat.node_tree:
            continue
        nt = mat.node_tree
        bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        if not bsdf:
            continue
        base_img = None
        bc = bsdf.inputs.get('Base Color')
        if bc and bc.is_linked:
            src = bc.links[0].from_node
            if src.type == 'TEX_IMAGE' and src.image:
                base_img = src.image
        for inp in bsdf.inputs:
            if inp.name != 'Base Color':
                for lnk in list(inp.links):
                    nt.links.remove(lnk)
        if base_img is not None:
            used_images.add(base_img)
    for img in list(bpy.data.images):
        if img not in used_images:
            bpy.data.images.remove(img)

def resize_images(max_size):
    for img in bpy.data.images:
        if img.size[0] == 0 or img.size[1] == 0:
            continue
        w, h = img.size[0], img.size[1]
        if w > max_size or h > max_size:
            scale = float(max_size) / float(max(w, h))
            nw = max(64, int(round(w * scale)))
            nh = max(64, int(round(h * scale)))
            try:
                img.scale(nw, nh)
                img.pack()
            except Exception as e:
                print(f"[warn] Could not resize image {img.name}: {e}")

def get_action_fcurves(action):
    # Blender 5.x layered actions + legacy fcurves compatibility
    if hasattr(action, "layers") and action.layers:
        curves = []
        for layer in action.layers:
            for strip in layer.strips:
                if hasattr(strip, "channelbags"):
                    for bag in strip.channelbags:
                        curves.extend(list(bag.fcurves))
        if curves:
            return curves
    if hasattr(action, "fcurves"):
        return list(action.fcurves)
    return []

def trim_action_window(action, start_f, end_f):
    fcurves = get_action_fcurves(action)
    for fc in fcurves:
        # Ensure exact boundary keys exist before removing outside frames
        v_start = fc.evaluate(start_f)
        v_end = fc.evaluate(end_f)
        # Remove keyframes outside [start_f, end_f]
        to_remove = [kp for kp in fc.keyframe_points if kp.co.x < start_f - 0.01 or kp.co.x > end_f + 0.01]
        for kp in reversed(to_remove):
            fc.keyframe_points.remove(kp)
        fc.keyframe_points.insert(start_f, v_start, options={'FAST'})
        fc.keyframe_points.insert(end_f, v_end, options={'FAST'})
        # Shift window so animation starts cleanly at frame 0
        for kp in fc.keyframe_points:
            kp.co.x -= start_f
            kp.handle_left.x -= start_f
            kp.handle_right.x -= start_f
        fc.update()

def import_and_attach_anim(base_arm, anim_name, anim_path):
    before_objs = set(bpy.data.objects)
    before_actions = set(bpy.data.actions)
    bpy.ops.import_scene.gltf(filepath=anim_path)
    new_objs = [o for o in bpy.data.objects if o not in before_objs]
    new_actions = [a for a in bpy.data.actions if a not in before_actions]

    chosen = None
    for o in new_objs:
        if o.type == 'ARMATURE' and o.animation_data and o.animation_data.action:
            chosen = o.animation_data.action
            break
    if chosen is None and new_actions:
        chosen = new_actions[0]

    if chosen is not None:
        raw_start, raw_end = chosen.frame_range[0], chosen.frame_range[1]
        win = TRIM_WINDOWS.get(anim_name)
        if win is not None:
            s_f = max(raw_start, float(win[0]))
            e_f = min(raw_end, float(win[1]))
            if e_f > s_f + 4:
                trim_action_window(chosen, s_f, e_f)

        chosen.name = anim_name
        chosen.use_fake_user = True
        if base_arm is not None:
            if not base_arm.animation_data:
                base_arm.animation_data_create()
            track = base_arm.animation_data.nla_tracks.new()
            track.name = anim_name
            r0, r1 = chosen.frame_range[0], chosen.frame_range[1]
            strip = track.strips.new(anim_name, int(round(r0)), chosen)
            strip.name = anim_name
            strip.frame_end = max(strip.frame_start + 1, int(round(r1)))
        print(f"[anim] Attached '{anim_name}' (raw {raw_start:.0f}..{raw_end:.0f} -> trimmed {chosen.frame_range[0]:.0f}..{chosen.frame_range[1]:.0f})")
    else:
        print(f"[warn] No action found in {anim_path}")

    for o in new_objs:
        bpy.data.objects.remove(o, do_unlink=True)

def main():
    cfg = parse_args()
    if not cfg["base"] or not cfg["out"]:
        raise SystemExit("Missing --base or --out")

    clear_scene()
    bpy.ops.import_scene.gltf(filepath=cfg["base"])

    armatures = [o for o in bpy.data.objects if o.type == 'ARMATURE']
    base_arm = armatures[0] if armatures else None

    if base_arm is not None:
        for b in base_arm.pose.bones:
            b.custom_shape = None
        for o in list(bpy.data.objects):
            if o.type == 'MESH' and (o.name.startswith("Icosphere") or (o.parent is None and len(o.vertex_groups) == 0)):
                bpy.data.objects.remove(o, do_unlink=True)

    meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    if not meshes:
        raise SystemExit("No character mesh objects remained after cleanup!")

    if cfg["anims"] and base_arm and base_arm.animation_data:
        base_arm.animation_data.action = None
        while base_arm.animation_data.nla_tracks:
            base_arm.animation_data.nla_tracks.remove(base_arm.animation_data.nla_tracks[0])

    roots = [o for o in bpy.data.objects if o.parent is None]
    for r in roots:
        if abs(cfg["rot_z_deg"]) > 1e-3:
            r.rotation_mode = 'XYZ'
            r.rotation_euler.z += math.radians(cfg["rot_z_deg"])
    bpy.context.view_layer.update()

    mins, maxs = get_mesh_bounds(meshes)
    cur_h = max(1e-4, maxs.z - mins.z)
    scale_factor = cfg["height"] / cur_h
    for r in roots:
        r.scale = (r.scale.x * scale_factor, r.scale.y * scale_factor, r.scale.z * scale_factor)
    bpy.context.view_layer.update()

    mins, maxs = get_mesh_bounds(meshes)
    cx = (mins.x + maxs.x) * 0.5
    cy = (mins.y + maxs.y) * 0.5
    cz = mins.z
    for r in roots:
        r.location.x -= cx
        r.location.y -= cy
        r.location.z -= cz
    bpy.context.view_layer.update()

    total_cur = sum(sum(max(1, len(p.vertices) - 2) for p in m.data.polygons) for m in meshes)
    if total_cur > cfg["tris"]:
        for m in meshes:
            m_tris = sum(max(1, len(p.vertices) - 2) for p in m.data.polygons)
            share = max(250, int(cfg["tris"] * (m_tris / float(total_cur))))
            decimate_mesh(m, share)

    for m in meshes:
        for p in m.data.polygons:
            p.use_smooth = False

    strip_to_albedo_only()
    resize_images(cfg["tex"])

    for anim_name, anim_path in cfg["anims"]:
        if os.path.exists(anim_path):
            import_and_attach_anim(base_arm, anim_name, anim_path)

    if base_arm and base_arm.animation_data:
        base_arm.animation_data.action = None

    os.makedirs(os.path.dirname(os.path.abspath(cfg["out"])), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=cfg["out"],
        export_format='GLB',
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
        export_image_format='WEBP',
        export_image_quality=82,
        export_animations=True,
        export_animation_mode='NLA_TRACKS' if cfg["anims"] else 'ACTIONS',
        export_optimize_animation_size=True,
        export_anim_slide_to_zero=True,
        export_skins=True,
        export_yup=True,
    )
    sz = os.path.getsize(cfg["out"])
    print(f"[done] Exported {cfg['out']} ({sz / 1024:.1f} KB)")

if __name__ == "__main__":
    main()
