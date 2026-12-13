"""
Builds the family for Mosquito with MPFB (MakeHuman for Blender) and exports
one GLB per person to public/models/humans/<id>.glb.

Run inside Blender (MPFB 2 and the MakeHuman system asset pack installed):
    exec(open(r"C:/Users/sak78/Desktop/Mosquito/blender/build_family.py").read())

What happens per person
1. MPFB makes the body from macro settings (gender, age, weight, ...), with
   its "default" rig, a skin, eyes, brows, lashes, hair and a garment.
2. Garments are trimmed (a tee becomes a vest, jeans become shorts, sleeves
   end at the elbow) and recoloured; the body under the clothes is removed.
3. The body is moved onto the game's skeleton (bone names from
   build_human.py: hips, spine, chest, neck, head, lid_*, clavicle_*, ...):
   joints are taken from the fitted MPFB rig and MPFB's skin weights are
   merged into the game's bones.
4. Body faces get clothing-zone materials (HU_Torso, HU_Forearm, ...) so the
   game knows what is bare skin; the pose clips from build_human.py are
   rebuilt on this skeleton; the GLB is exported with WEBP textures.
"""
import importlib.util
import math
import os

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

from bl_ext.blender_org.mpfb.services.humanservice import HumanService
from bl_ext.blender_org.mpfb.services.locationservice import LocationService
from bl_ext.blender_org.mpfb.services.targetservice import TargetService

PROJECT = r"C:/Users/sak78/Desktop/Mosquito"
OUT_DIR = os.path.join(PROJECT, "public", "models", "humans")
TEX_DIR = os.path.join(PROJECT, "blender", "family_textures")
BLEND_PATH = os.path.join(PROJECT, "blender", "family.blend")
ASSETS = LocationService.get_user_data()


def _load_build_human():
    p = os.path.join(PROJECT, "blender", "build_human.py")
    spec = importlib.util.spec_from_file_location("build_human", p)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


HB = _load_build_human()  # pose library: make_armature, build_clips

# Ages: MakeHuman maps 0 -> 1 y, 0.1875 -> 11 y, 0.5 -> 25 y, 1 -> 90 y.
def age(years):
    if years <= 25:
        return 0.1875 + (years - 11) / 14 * 0.3125
    return 0.5 + (years - 25) / 65 * 0.5


SOUTH_ASIAN = {"asian": 0.2, "caucasian": 0.6, "african": 0.2}

PEOPLE = [
    dict(id="grandpa", macro=dict(gender=1.0, age=age(76), weight=0.42, muscle=0.35, height=0.45),
         skin="old_asian_male", skin_rgb="#b98566", hair="short02", hair_rgb="#8e8982", brows="eyebrow001", brow_rgb="#6f6a63",
         lashes="eyelashes01", garment="male_casualsuit06",
         parts={"top": ("tint", "#ece8df"), "bottom": ("check", "#7d8ca6", "#c9cfd9")}, cuts=["vest"]),
    dict(id="dad", macro=dict(gender=1.0, age=age(46), weight=0.66, muscle=0.5, height=0.56),
         skin="middleage_asian_male", skin_rgb="#a87452", hair="short02", hair_rgb="#16110e", brows="eyebrow001", brow_rgb="#16110e",
         lashes="eyelashes01", garment="male_casualsuit06",
         parts={"top": ("tint", "#2c4c78"), "bottom": ("tint", "#857a60")}, cuts=["shorts"]),
    dict(id="mum", macro=dict(gender=0.0, age=age(42), weight=0.56, muscle=0.4, height=0.5),
         skin="middleage_asian_female", skin_rgb="#c08b68", hair="braid01", hair_rgb="#110c0a", brows="eyebrow009", brow_rgb="#140e0b",
         lashes="eyelashes02", garment="female_elegantsuit01",
         parts={"top": ("tint", "#7a1f3b"), "bottom": ("tint", "#e2d6bb")}, cuts=["elbow"]),
    dict(id="teen", macro=dict(gender=1.0, age=age(17), weight=0.45, muscle=0.45, height=0.68),
         skin="young_asian_male", skin_rgb="#b07b5a", hair="short04", hair_rgb="#1d1511", brows="eyebrow001", brow_rgb="#1d1511",
         lashes="eyelashes01", garment="male_casualsuit02",
         parts={"top": ("tint", "#3b4048"), "bottom": ("tint", "#1f232a")}, cuts=[], racket=True),
]

TEX_SIZE = {"skin": 2048, "cloth": 1024, "normal": 1024, "hair": 1024, "brow": 256, "lashes": 256, "eyes": 256}


# ---------------------------------------------------------------- helpers
def hex_rgb(h):
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)], dtype=np.float32)


def asset(kind, name, ext=".mhclo"):
    d = os.path.join(ASSETS, kind, name)
    for f in os.listdir(d):
        if f.endswith(ext):
            return os.path.join(d, f)
    raise FileNotFoundError(d)


def pixels(img):
    w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    return a.reshape(h, w, 4)


def new_image(name, arr, path):
    h, w = arr.shape[:2]
    old = bpy.data.images.get(name)
    if old:
        bpy.data.images.remove(old)
    img = bpy.data.images.new(name, w, h, alpha=True)
    img.pixels.foreach_set(np.ascontiguousarray(arr, dtype=np.float32).ravel())
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    return img


def scaled(img, size):
    c = img.copy()
    if c.size[0] != size:
        c.scale(size, size)
    return c


def mat_images(mat):
    """{'base': node, 'normal': node} image texture nodes of a material."""
    out = {}
    for n in mat.node_tree.nodes:
        if n.type != "TEX_IMAGE" or not n.image:
            continue
        to = [l.to_node.type for l in n.outputs["Color"].links]
        if "NORMAL_MAP" in to:
            out["normal"] = n
        elif "base" not in out:
            out["base"] = n
    return out


def blur(a, r):
    """Cheap box blur (separable, repeated) for 2-D arrays."""
    k = 2 * r + 1
    for _ in range(2):
        c = np.cumsum(np.pad(a, ((r + 1, r), (0, 0)), mode="edge"), axis=0)
        a = (c[k:] - c[:-k]) / k
        c = np.cumsum(np.pad(a, ((0, 0), (r + 1, r)), mode="edge"), axis=1)
        a = (c[:, k:] - c[:, :-k]) / k
    return a


def raster_uv_mask(obj, faces, size):
    """Boolean mask of the texels covered by the given faces' UVs (with a small bleed)."""
    me = obj.data
    uv = me.uv_layers.active.data
    mask = np.zeros((size, size), dtype=bool)
    for fi in faces:
        p = me.polygons[fi]
        pts = np.array([uv[li].uv[:] for li in p.loop_indices]) * (size - 1)
        for k in range(1, len(pts) - 1):
            tri = pts[[0, k, k + 1]]
            x0, y0 = np.floor(tri.min(0)).astype(int) - 1
            x1, y1 = np.ceil(tri.max(0)).astype(int) + 1
            x0, y0 = max(x0, 0), max(y0, 0)
            x1, y1 = min(x1, size - 1), min(y1, size - 1)
            if x1 < x0 or y1 < y0:
                continue
            xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
            (ax, ay), (bx, by), (cx, cy) = tri
            d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
            if abs(d) < 1e-9:
                continue
            l1 = ((by - cy) * (xs - cx) + (cx - bx) * (ys - cy)) / d
            l2 = ((cy - ay) * (xs - cx) + (ax - cx) * (ys - cy)) / d
            l3 = 1 - l1 - l2
            e = -2.0 / max(abs(d), 1e-6) ** 0.5  # ~ a texel of bleed
            inside = (l1 >= e) & (l2 >= e) & (l3 >= e)
            mask[y0:y1 + 1, x0:x1 + 1] |= inside
    return mask


def islands(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.faces.ensure_lookup_table()
    seen, out = set(), []
    for f in bm.faces:
        if f.index in seen:
            continue
        stack, isl = [f], []
        seen.add(f.index)
        while stack:
            g = stack.pop()
            isl.append(g.index)
            for e in g.edges:
                for h in e.link_faces:
                    if h.index not in seen:
                        seen.add(h.index)
                        stack.append(h)
        out.append(isl)
    bm.free()
    return out


def group_weights(obj, names):
    """Per-vertex summed weight of the given vertex groups."""
    idx = {obj.vertex_groups[n].index for n in names if n in obj.vertex_groups}
    w = np.zeros(len(obj.data.vertices), dtype=np.float32)
    for v in obj.data.vertices:
        for g in v.groups:
            if g.group in idx:
                w[v.index] += g.weight
    return w


def delete_faces(obj, face_ids):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.faces[i] for i in face_ids], context="FACES")
    loose = [v for v in bm.verts if not v.link_faces]
    bmesh.ops.delete(bm, geom=loose, context="VERTS")
    bm.to_mesh(obj.data)
    bm.free()


def delete_verts(obj, vert_ids):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.verts[i] for i in vert_ids], context="VERTS")
    bm.to_mesh(obj.data)
    bm.free()


# ---------------------------------------------------------------- rig mapping
def game_bone(n):
    """MPFB default-rig bone -> game bone (build_human.py names)."""
    if n in ("root", "pelvis.L", "pelvis.R", "spine05"):
        return "hips"
    if n in ("spine04", "spine03"):
        return "spine"
    if n in ("spine02", "spine01") or n.startswith("breast"):
        return "chest"
    if n.startswith("neck"):
        return "neck"
    side = "_L" if n.endswith(".L") else "_R" if n.endswith(".R") else ""
    base = n[:-2] if side else n
    if base == "orbicularis03":
        return "lid" + side
    if base in ("clavicle", "shoulder01"):
        return "clavicle" + side
    if base.startswith("upperarm"):
        return "upperarm" + side
    if base.startswith("lowerarm"):
        return "forearm" + side
    if base == "wrist" or base.startswith("metacarpal"):
        return "hand" + side
    if base.startswith("finger1-"):
        return "thumb" + side
    if base.startswith("finger"):
        return "fingers" + side
    if base.startswith("upperleg"):
        return "thigh" + side
    if base.startswith("lowerleg"):
        return "shin" + side
    if base == "foot":
        return "foot" + side
    if base.startswith("toe"):
        return "toe" + side
    return "head"  # jaw, eyes, the rest of the face


def joints(mrig):
    """Game skeleton (head, tail, parent) from the fitted MPFB rig."""
    mw = mrig.matrix_world
    H = lambda n: mw @ mrig.data.bones[n].head_local
    T = lambda n: mw @ mrig.data.bones[n].tail_local
    B = {}
    B["root"] = (Vector((0, 0, 0)), Vector((0, 0, 0.1)), None)
    B["hips"] = (H("spine05"), H("spine04"), "root")
    B["spine"] = (H("spine04"), H("spine02"), "hips")
    B["chest"] = (H("spine02"), H("neck01"), "spine")
    B["neck"] = (H("neck01"), H("head"), "chest")
    B["head"] = (H("head"), T("head"), "neck")
    for s, m in (("L", ".L"), ("R", ".R")):
        e = H("eye" + m)
        B[f"lid_{s}"] = (e.copy(), e + Vector((0, -0.02, 0)), "head")
        B[f"clavicle_{s}"] = (H("clavicle" + m), H("upperarm01" + m), "chest")
        B[f"upperarm_{s}"] = (H("upperarm01" + m), H("lowerarm01" + m), f"clavicle_{s}")
        B[f"forearm_{s}"] = (H("lowerarm01" + m), H("wrist" + m), f"upperarm_{s}")
        B[f"hand_{s}"] = (H("wrist" + m), H("finger3-1" + m), f"forearm_{s}")
        B[f"fingers_{s}"] = (H("finger3-1" + m), T("finger3-3" + m), f"hand_{s}")
        B[f"thumb_{s}"] = (H("finger1-1" + m), T("finger1-3" + m), f"hand_{s}")
        B[f"thigh_{s}"] = (H("upperleg01" + m), H("lowerleg01" + m), "hips")
        B[f"shin_{s}"] = (H("lowerleg01" + m), H("foot" + m), f"thigh_{s}")
        B[f"foot_{s}"] = (H("foot" + m), H("toe3-1" + m), f"shin_{s}")
        tb = H("toe3-1" + m)
        B[f"toe_{s}"] = (tb, tb + Vector((0, -0.055, -0.006)), f"foot_{s}")
    return B


def remap_weights(obj, mrig_bones):
    """Merge MPFB bone vertex groups into game-bone groups (other groups dropped)."""
    me = obj.data
    names = {g.index: g.name for g in obj.vertex_groups}
    acc = [dict() for _ in me.vertices]
    for v in me.vertices:
        for g in v.groups:
            n = names[g.group]
            if n in mrig_bones and g.weight > 0:
                gb = game_bone(n)
                acc[v.index][gb] = acc[v.index].get(gb, 0.0) + g.weight
    for g in list(obj.vertex_groups):
        obj.vertex_groups.remove(g)
    groups = {}
    for i, d in enumerate(acc):
        tot = sum(d.values())
        if tot <= 0:
            d = {"head": 1.0} if obj.get("rigid") == "head" else {"hips": 1.0}
            tot = 1.0
        for gb, w in d.items():
            if gb not in groups:
                groups[gb] = obj.vertex_groups.new(name=gb)
            groups[gb].add([i], w / tot, "REPLACE")
    return acc


def bind(obj, rig):
    for m in list(obj.modifiers):
        if m.type in ("ARMATURE", "MASK"):
            obj.modifiers.remove(m)
    mw = obj.matrix_world.copy()
    obj.parent = rig
    obj.matrix_world = mw
    mod = obj.modifiers.new("Armature", "ARMATURE")
    mod.object = rig


# ---------------------------------------------------------------- body zones
def zone_slots(body, B):
    """Clothing-zone material slot per face (same zones as build_human.py)."""
    me = body.data
    gname = {g.index: g.name for g in body.vertex_groups}
    neck_base = B["neck"][0].z
    hips_z = B["hips"][0].z
    zones = []
    for p in me.polygons:
        tot = {}
        for vi in p.vertices:
            for g in me.vertices[vi].groups:
                tot[gname[g.group]] = tot.get(gname[g.group], 0) + g.weight
        bone = max(tot, key=tot.get) if tot else "head"
        c = p.center
        h, t, _ = B.get(bone, B["head"])
        ax = t - h
        tt = max(0.0, min(1.0, (c - h).dot(ax) / max(ax.length_squared, 1e-9)))
        b = bone.rsplit("_", 1)[0] if bone.endswith(("_L", "_R")) else bone
        if b in ("head", "lid"):
            z = "Skin"
        elif b == "neck":
            z = "Torso" if c.z < neck_base - 0.012 + 0.03 * max(0.0, min(1.0, (c.y + 0.02) / 0.06)) else "Skin"
        elif b in ("chest", "spine", "clavicle"):
            z = "Torso"
        elif b == "hips":
            z = "Hips" if c.z < hips_z + 0.04 else "Torso"
        elif b == "upperarm":
            z = "SleeveShort" if tt < 0.42 else "SleeveLong"
        elif b == "forearm":
            z = "Forearm" if tt < 0.93 else "Skin"
        elif b in ("hand", "fingers", "thumb"):
            z = "Skin"
        elif b == "thigh":
            z = "ThighUpper" if tt < 0.5 else "ThighLower"
        elif b == "shin":
            z = "Shin" if tt < 0.86 else "Feet"
        else:
            z = "Feet"
        zones.append(z)
    return zones


# ---------------------------------------------------------------- textures
def skin_texture(body, person):
    mat = body.material_slots[0].material
    node = mat_images(mat)["base"]
    img = scaled(node.image, TEX_SIZE["skin"])
    a = pixels(img)
    bpy.data.images.remove(img)
    rgb = a[..., :3]
    lum = rgb.mean(-1)
    sel = (lum > 0.25) & (lum < 0.95)
    mean = rgb[sel].mean(0)
    # match the person's skin colour (a little deeper: the textures are lit bright)
    a[..., :3] = np.clip(rgb * (hex_rgb(person["skin_rgb"]) * 0.9 / mean), 0, 1)
    a[..., 3] = 1
    return new_image(f"{person['id']}_skin", a, os.path.join(TEX_DIR, f"{person['id']}_skin.png"))


def tinted_alpha_texture(obj, person, key, rgb_hex, size):
    mat = obj.material_slots[0].material
    node = mat_images(mat)["base"]
    img = scaled(node.image, size)
    a = pixels(img)
    bpy.data.images.remove(img)
    lum = a[..., :3].mean(-1, keepdims=True)
    sel = a[..., 3] > 0.5
    m = lum[sel].mean() if sel.any() else 0.5
    shade = np.clip(lum / max(m, 1e-3), 0.35, 1.6)
    a[..., :3] = np.clip(hex_rgb(rgb_hex) * shade, 0, 1)
    return new_image(f"{person['id']}_{key}", a, os.path.join(TEX_DIR, f"{person['id']}_{key}.png"))


def garment_textures(g, person, part_faces):
    """Recolour each garment part, using the ambient-occlusion map for shading."""
    mat = g.material_slots[0].material
    nodes = mat_images(mat)
    size = TEX_SIZE["cloth"]
    img = scaled(nodes["base"].image, size)
    a = pixels(img)
    bpy.data.images.remove(img)
    src = os.path.dirname(bpy.path.abspath(nodes["base"].image.filepath))
    ao = None
    for f in os.listdir(src):
        if f.endswith("_ao.png"):
            ai = bpy.data.images.load(os.path.join(src, f), check_existing=False)
            ai2 = scaled(ai, size)
            ao = pixels(ai2)[..., 0]
            bpy.data.images.remove(ai)
            bpy.data.images.remove(ai2)
    rng = np.random.default_rng(len(person["id"]))
    weave = 0.96 + 0.08 * blur(rng.random((size, size)).astype(np.float32), 1)
    lum = a[..., :3].mean(-1)
    for part, faces in part_faces.items():
        mode = person["parts"].get(part, ("keep",))
        if mode[0] not in ("tint", "check") or not faces:
            continue
        mask = raster_uv_mask(g, faces, size)  # rows = v, like Blender's bottom-up pixel rows
        if ao is not None:
            shade = np.clip(ao, 0.2, 1.0) ** 1.15
        else:
            m = lum[mask].mean()
            shade = np.clip(blur(lum / max(m, 1e-3), 3), 0.5, 1.25)
        col = hex_rgb(mode[1])[None, None, :] * np.ones((size, size, 1), dtype=np.float32)
        if mode[0] == "check":
            # soft gingham: two stripe sets crossing
            yy, xx = np.mgrid[0:size, 0:size]
            per = size // 40
            sx = ((xx // per) % 2).astype(np.float32)
            sy = ((yy // per) % 2).astype(np.float32)
            g = blur(0.5 * (sx + sy), 1)[..., None]
            col = col * (1 - g) + hex_rgb(mode[2])[None, None, :] * g
        col = col * (shade * weave)[..., None]
        a[..., :3] = np.where(mask[..., None], np.clip(col, 0, 1), a[..., :3])
    a[..., 3] = 1
    base = new_image(f"{person['id']}_cloth", a, os.path.join(TEX_DIR, f"{person['id']}_cloth.png"))
    nrm = None
    if "normal" in nodes:
        ni = scaled(nodes["normal"].image, TEX_SIZE["normal"])
        nrm = new_image(f"{person['id']}_cloth_n", pixels(ni), os.path.join(TEX_DIR, f"{person['id']}_cloth_n.png"))
        bpy.data.images.remove(ni)
        nrm.colorspace_settings.name = "Non-Color"
    return base, nrm


def simple_material(name, base, normal=None, alpha=False, rough=0.6):
    m = bpy.data.materials.get(name)
    if m:
        bpy.data.materials.remove(m)
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = rough
    if base is not None:
        t = nt.nodes.new("ShaderNodeTexImage")
        t.image = base
        nt.links.new(t.outputs["Color"], bsdf.inputs["Base Color"])
        if alpha:
            nt.links.new(t.outputs["Alpha"], bsdf.inputs["Alpha"])
    if normal is not None:
        t = nt.nodes.new("ShaderNodeTexImage")
        t.image = normal
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nt.links.new(t.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    return m


# ---------------------------------------------------------------- racket
def add_racket(rig, B, coll):
    hand_h, knuck = B["hand_R"][0], B["hand_R"][1]
    grip = hand_h + (knuck - hand_h) * 0.55 + Vector((0, 0, -0.012))
    axis = Vector((0, -1, 0))
    bm = bmesh.new()
    rot_x = Matrix.Rotation(math.pi / 2, 4, "X")
    bmesh.ops.create_cone(bm, cap_ends=True, segments=16, radius1=0.016, radius2=0.014, depth=0.2,
                          matrix=Matrix.Translation(grip + axis * 0.04) @ rot_x)
    bmesh.ops.create_cone(bm, cap_ends=True, segments=10, radius1=0.009, radius2=0.012, depth=0.06,
                          matrix=Matrix.Translation(grip + axis * 0.155) @ rot_x)
    hc = grip + axis * 0.27
    pts = [hc + Vector((0, 0.125 * math.sin(a), 0.1 * math.cos(a))) for a in (k * 2 * math.pi / 40 for k in range(40))]
    for k in range(40):
        p0, p1 = pts[k], pts[(k + 1) % 40]
        mid, dd = (p0 + p1) / 2, (p1 - p0)
        q = Vector((0, 0, 1)).rotation_difference(dd.normalized())
        bmesh.ops.create_cone(bm, cap_ends=False, segments=8, radius1=0.007, radius2=0.007, depth=dd.length * 1.05,
                              matrix=Matrix.Translation(mid) @ q.to_matrix().to_4x4())
    n_frame = len(bm.faces)
    bmesh.ops.create_circle(bm, cap_ends=True, segments=40, radius=1.0,
                            matrix=Matrix.Translation(hc) @ Matrix.Rotation(math.pi / 2, 4, "Y") @ Matrix.Diagonal((0.096, 0.121, 1, 1)))
    bm.faces.ensure_lookup_table()
    for i, f in enumerate(bm.faces):
        f.material_index = 0 if i < n_frame else 1
    me = bpy.data.meshes.new("Racket")
    bm.to_mesh(me)
    bm.free()
    # flat UVs for the net (the game draws a wire grid on it)
    uv = me.uv_layers.new(name="UVMap")
    for p in me.polygons:
        for li in p.loop_indices:
            co = me.vertices[me.loops[li].vertex_index].co
            uv.data[li].uv = ((co.y - hc.y) / 0.25 + 0.5, (co.z - hc.z) / 0.2 + 0.5)
    ob = bpy.data.objects.new("Racket", me)
    coll.objects.link(ob)
    for name, col in (("HU_RacketFrame", (0.95, 0.75, 0.1, 1)), ("HU_RacketNet", (0.6, 0.6, 0.62, 1))):
        m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
        m.use_nodes = True
        m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = col
        ob.data.materials.append(m)
    g = ob.vertex_groups.new(name="hand_R")
    g.add(list(range(len(me.vertices))), 1.0, "REPLACE")
    bind(ob, rig)
    return ob


# ---------------------------------------------------------------- person
def build_person(P, coll):
    macro = TargetService.get_default_macro_info_dict()
    macro.update(P["macro"])
    macro["race"] = dict(SOUTH_ASIAN)
    body = HumanService.create_human(mask_helpers=True, detailed_helpers=True, extra_vertex_groups=True,
                                     feet_on_ground=True, scale=0.1, macro_detail_dict=macro)
    mrig = HumanService.add_builtin_rig(body, "default", import_weights=True)
    HumanService.set_character_skin(asset("skins", P["skin"], ".mhmat"), body, skin_type="GAMEENGINE")
    parts = {}
    for kind, folder, name in (("Eyes", "eyes", "low-poly"), ("Eyebrows", "eyebrows", P["brows"]),
                               ("Eyelashes", "eyelashes", P["lashes"]), ("Hair", "hair", P["hair"]),
                               ("Clothes", "clothes", P["garment"])):
        parts[kind] = HumanService.add_mhclo_asset(asset(folder, name), body, asset_type=kind, subdiv_levels=0,
                                                   material_type="GAMEENGINE")
    TargetService.bake_targets(body)
    bpy.context.view_layer.update()
    mrig_bones = {b.name for b in mrig.data.bones}
    B = joints(mrig)
    garment = parts["Clothes"]
    if P.get("balding"):
        # thin on top: keep the hair over the ears and round the back
        hair = parts["Hair"]
        top = B["lid_L"][0].z + 0.06
        delete_faces(hair, [p.index for p in hair.data.polygons if (hair.matrix_world @ p.center).z > top])

    # --- garment parts (islands above/below the hips) and trims
    hip_z = B["hips"][0].z
    knee_z = B["shin_L"][0].z
    isl = islands(garment)
    me = garment.data
    part_of_face = {}
    for faces in isl:
        cz = sum(me.polygons[f].center.z for f in faces) / len(faces)
        for f in faces:
            part_of_face[f] = "top" if cz > hip_z else "bottom"
    if "shorts" in P["cuts"]:
        # a clean hem a hand's width above the knee
        bm = bmesh.new()
        bm.from_mesh(me)
        bm.faces.ensure_lookup_table()
        fs_ = [bm.faces[i] for i, pt in part_of_face.items() if pt == "bottom"]
        vs_ = list({v for f in fs_ for v in f.verts})
        es_ = list({e for f in fs_ for e in f.edges})
        bmesh.ops.bisect_plane(bm, geom=vs_ + es_ + fs_, plane_co=(0, 0, knee_z + 0.1), plane_no=(0, 0, 1), clear_inner=True)
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
        bm.to_mesh(me)
        bm.free()
        isl = islands(garment)
        part_of_face = {}
        for faces in isl:
            cz = sum(me.polygons[f].center.z for f in faces) / len(faces)
            for f in faces:
                part_of_face[f] = "top" if cz > hip_z else "bottom"
    def plane_cut(groups, co, no, min_w, min_z=None):
        """Split the sleeve region (faces weighted to the given bones) along a plane and drop the far side."""
        bm = bmesh.new()
        bm.from_mesh(garment.data)
        dl = bm.verts.layers.deform.active
        gidx = {garment.vertex_groups[n].index for n in groups if n in garment.vertex_groups}

        def arm(f):
            return sum(sum(w for gi_, w in v[dl].items() if gi_ in gidx) for v in f.verts) / len(f.verts)

        def near(f):
            if min_z is not None:
                return f.calc_center_median().z > min_z
            return arm(f) > min_w

        sel = [f for f in bm.faces if near(f)]
        geom = sel + list({e for f in sel for e in f.edges}) + list({v for f in sel for v in f.verts})
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=co, plane_no=no)
        kill = [f for f in bm.faces if (f.calc_center_median().z > min_z if min_z is not None else arm(f) > min_w * 0.5)
                and (f.calc_center_median() - co).dot(no) > 0]
        bmesh.ops.delete(bm, geom=kill, context="FACES")
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
        bm.to_mesh(garment.data)
        bm.free()

    arm_bones = lambda m: [f"upperarm01{m}", f"upperarm02{m}", f"lowerarm01{m}", f"lowerarm02{m}", f"wrist{m}", f"shoulder01{m}"]
    for s, m, sx in (("L", ".L", 1), ("R", ".R", -1)):
        sh = B[f"upperarm_{s}"][0]
        if "vest" in P["cuts"]:
            # armhole: a vertical plane just inside the shoulder joint, down to the armpit
            plane_cut(arm_bones(m), Vector((sh.x - sx * 0.018, 0, 0)), Vector((sx, 0, 0)), 0.0, min_z=sh.z - 0.2)
        if "elbow" in P["cuts"]:
            el, wr = B[f"forearm_{s}"][0], B[f"forearm_{s}"][1]
            d = (wr - el).normalized()
            plane_cut(arm_bones(m)[1:5], el + d * 0.035, d, 0.25)
    isl = islands(garment)
    me = garment.data
    part_of_face = {}
    for faces in isl:
        cz = sum(me.polygons[f].center.z for f in faces) / len(faces)
        for f in faces:
            part_of_face[f] = "top" if cz > hip_z else "bottom"

    # --- remove the body under the clothes (only where cloth still is) and helper geometry
    dg = bpy.context.evaluated_depsgraph_get()
    g_eval = garment.evaluated_get(dg)
    gm = g_eval.to_mesh()
    bvh = BVHTree.FromPolygons([garment.matrix_world @ v.co for v in gm.vertices], [p.vertices for p in gm.polygons])
    # garment edges (hems, cuffs, armholes): keep the skin near them, so no gap shows
    edge_pts = []
    g_eval.to_mesh_clear()
    gbm = bmesh.new()
    gbm.from_mesh(garment.data)
    for e in gbm.edges:
        if e.is_boundary:
            a, b = garment.matrix_world @ e.verts[0].co, garment.matrix_world @ e.verts[1].co
            for k in range(4):
                edge_pts.append(a.lerp(b, k / 4))
    gbm.free()
    kd = KDTree(len(edge_pts))
    for i, pt in enumerate(edge_pts):
        kd.insert(pt, i)
    kd.balance()
    gi = {g.name: g.index for g in body.vertex_groups}
    body_g = gi.get("body")
    # only the garment's mask: the scalp under the hair cards must stay
    delete_g = {gi[m.vertex_group] for m in body.modifiers if m.type == "MASK" and m.name.startswith("Delete.") and P["garment"] in m.name}
    kill = []
    for v in body.data.vertices:
        gs = {g.group for g in v.groups if g.weight > 0}
        if body_g not in gs:
            kill.append(v.index)
            continue
        if gs & delete_g:
            # covered only if the garment lies right above the skin (along its normal)
            co = body.matrix_world @ v.co
            n = (body.matrix_world.to_3x3() @ v.normal).normalized()
            hit = bvh.ray_cast(co - n * 0.002, n, 0.045)
            if hit[0] is not None and kd.find(co)[2] > 0.035:
                kill.append(v.index)
    delete_verts(body, kill)

    # --- the game's skeleton
    rig = HB.make_armature(B)
    rig.name = f"Rig_{P['id']}"
    for o in list(rig.users_collection):
        o.objects.unlink(rig)
    coll.objects.link(rig)
    meshes = [body] + [parts[k] for k in ("Eyes", "Eyebrows", "Eyelashes", "Hair", "Clothes")]
    for o in meshes[1:4]:
        o["rigid"] = "head"
    for o in meshes:
        remap_weights(o, mrig_bones)
        bind(o, rig)
        for c in list(o.users_collection):
            c.objects.unlink(o)
        coll.objects.link(o)
    bpy.data.objects.remove(mrig)

    # --- materials
    skin_img = skin_texture(body, P)
    zones = zone_slots(body, B)
    body.data.materials.clear()
    zmat = {}
    for z in sorted(set(zones)):
        zmat[z] = len(body.data.materials)
        body.data.materials.append(simple_material(f"HU_{z}", skin_img, rough=0.55))
    for p, z in zip(body.data.polygons, zones):
        p.material_index = zmat[z]
    eyes_img = scaled(mat_images(parts["Eyes"].material_slots[0].material)["base"].image, TEX_SIZE["eyes"])
    eyes_img = new_image(f"{P['id']}_eyes", pixels(eyes_img), os.path.join(TEX_DIR, f"{P['id']}_eyes.png"))
    for key, obj, mname, rgb, size in (("hair", parts["Hair"], "HU_Hair", P["hair_rgb"], TEX_SIZE["hair"]),
                                       ("brow", parts["Eyebrows"], "HU_Brow", P["brow_rgb"], TEX_SIZE["brow"]),
                                       ("lashes", parts["Eyelashes"], "HU_Lashes", "#0b0807", TEX_SIZE["lashes"])):
        img = tinted_alpha_texture(obj, P, key, rgb, size)
        obj.data.materials.clear()
        obj.data.materials.append(simple_material(mname, img, alpha=True, rough=0.45))
    parts["Eyes"].data.materials.clear()
    parts["Eyes"].data.materials.append(simple_material("HU_Eyes", eyes_img, rough=0.1))
    part_faces = {"top": [f for f, p in part_of_face.items() if p == "top"], "bottom": [f for f, p in part_of_face.items() if p == "bottom"]}
    cb, cn = garment_textures(garment, P, part_faces)
    garment.data.materials.clear()
    garment.data.materials.append(simple_material("HU_Cloth", cb, cn, rough=0.85))
    for o, n in zip(meshes, ("body", "eyes", "brows", "lashes", "hair", "clothes")):
        o.name = f"{P['id']}_{n}"
    if P.get("racket"):
        meshes.append(add_racket(rig, B, coll))

    clips = HB.build_clips(rig)
    for tr in rig.animation_data.nla_tracks:
        tr.name = tr.name.split(".")[0]
    return rig, meshes, clips, B


def export(P, rig, meshes):
    os.makedirs(OUT_DIR, exist_ok=True)
    path = os.path.join(OUT_DIR, f"{P['id']}.glb")
    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    for m in meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = rig
    props = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
    kw = dict(filepath=path, export_format="GLB", use_selection=True, use_active_scene=True,
              export_animations=True, export_animation_mode="NLA_TRACKS", export_force_sampling=True,
              export_skins=True, export_morph=False, export_yup=True, export_apply=False,
              export_texcoords=True, export_normals=True, export_materials="EXPORT")
    if "export_image_format" in props:
        kw["export_image_format"] = "WEBP"
    if "export_image_quality" in props:
        kw["export_image_quality"] = 82
    bpy.ops.export_scene.gltf(**kw)
    for pb in rig.pose.bones:
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.location = (0, 0, 0)
    return path


def fresh_scene():
    sc = bpy.data.scenes.get("Family")
    if sc:
        for o in list(sc.objects):
            bpy.data.objects.remove(o)
    else:
        sc = bpy.data.scenes.new("Family")
    bpy.context.window.scene = sc
    for c in list(sc.collection.children):
        bpy.data.collections.remove(c)
    for a in list(bpy.data.actions):
        if ":HU_" in a.name:
            bpy.data.actions.remove(a)
    return sc


def free_names(P, rig, meshes, clips):
    """Rename this person's datablocks so the next person can use the plain HU_ names."""
    seen = set()
    for o in meshes:
        for ms in o.material_slots:
            m = ms.material
            if m and m.name not in seen and m.name.startswith("HU_") and not m.name.startswith("HU_Racket"):
                seen.add(m.name)
                m.name = f"{P['id']}:{m.name}"
    for a in clips:
        a.name = f"{P['id']}:{a.name}"


def main(only=None):
    sc = fresh_scene()
    out = {}
    for i, P in enumerate(PEOPLE):
        if only and P["id"] not in only:
            continue
        coll = bpy.data.collections.new(f"Person_{P['id']}")
        sc.collection.children.link(coll)
        rig, meshes, clips, B = build_person(P, coll)
        path = export(P, rig, meshes)
        free_names(P, rig, meshes, clips)
        rig.location.x = (i - 1.5) * 0.9  # side by side for the preview
        top = max((rig.matrix_world @ v.co).z for v in meshes[0].data.vertices)
        out[P["id"]] = {"height_m": round(top, 3), "tris": sum(sum(len(p.vertices) - 2 for p in m.data.polygons) for m in meshes),
                        "kb": round(os.path.getsize(path) / 1024), "hips_z": round(B["hips"][0].z, 3), "eye_z": round(B["lid_L"][0].z, 3)}
    preview(sc)
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_PATH)
    return out


def preview(sc):
    cam = bpy.data.objects.new("FP_Cam", bpy.data.cameras.new("FP_Cam"))
    sc.collection.objects.link(cam)
    for name, loc, e in (("FP_Key", (1.5, -2.5, 2.2), 250), ("FP_Fill", (-2.5, -1.5, 1.5), 90), ("FP_Rim", (0, 2.5, 2.2), 160)):
        ld = bpy.data.lights.new(name, "AREA")
        ld.energy, ld.size = e, 1.5
        lo = bpy.data.objects.new(name, ld)
        lo.location = loc
        lo.rotation_euler = (Vector((0, 0, 1.2)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        sc.collection.objects.link(lo)
    w = bpy.data.worlds.get("FP_World") or bpy.data.worlds.new("FP_World")
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs["Color"].default_value = (0.15, 0.15, 0.16, 1)
    sc.world = w
    sc.camera = cam
    sc.render.engine = "BLENDER_EEVEE"
    sc.render.resolution_x, sc.render.resolution_y = 1200, 800
    sc.view_settings.view_transform = "AgX"
    cam.data.lens = 35
    cam.location = (0.3, -4.6, 1.2)
    cam.rotation_euler = (Vector((0, 0, 0.92)) - cam.location).to_track_quat("-Z", "Y").to_euler()


if __name__ == "__main__":
    RESULT = main()
