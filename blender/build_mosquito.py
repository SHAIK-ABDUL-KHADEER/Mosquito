"""
Builds the hero mosquito (female Aedes aegypti proportions) in Blender:
mesh, rig, engorged-abdomen shape key and animation clips, then exports
public/models/mosquito.glb for the game.

Run inside Blender (Scripting tab or the MCP):
    exec(open(r"C:/Users/sak78/Desktop/Mosquito/blender/build_mosquito.py").read())

Conventions
- 1 Blender unit = 1 millimetre. The game scales the model by 0.1 (to cm).
- Forward = +Y, up = +Z (glTF converts to forward -Z, up +Y).
- Body centre at the origin; when standing, the feet sit on z = -2.2 mm
  (matches CFG.mosquito.perchHeight = 0.22 cm).
- Insects have rigid exoskeletons, so every part is skinned 100% to one bone.
- The rest pose is the standing pose with wings folded over the abdomen.
"""
import math
import os
import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector

PROJECT = r"C:/Users/sak78/Desktop/Mosquito"
GLB_PATH = os.path.join(PROJECT, "public", "models", "mosquito.glb")
BLEND_PATH = os.path.join(PROJECT, "blender", "mosquito.blend")
FPS = 60
UP = Vector((0, 0, 1))
SIDES = {"L": -1, "R": 1}

# ---------------------------------------------------------------- scene
def fresh_scene():
    sc = bpy.data.scenes.get("Mosquito")
    if sc:
        for ob in list(sc.objects):
            bpy.data.objects.remove(ob, do_unlink=True)
        bpy.data.scenes.remove(sc)
    # only remove data this script created on a previous run
    for blk in (bpy.data.meshes, bpy.data.armatures, bpy.data.actions, bpy.data.cameras, bpy.data.lights):
        for d in list(blk):
            if d.name.startswith(("Mosquito", "MQ_")):
                blk.remove(d)
    sc = bpy.data.scenes.new("Mosquito")
    sc.render.fps = FPS
    sc.unit_settings.system = "METRIC"
    sc.unit_settings.scale_length = 0.001
    sc.unit_settings.length_unit = "MILLIMETERS"
    bpy.context.window.scene = sc
    return sc


# ---------------------------------------------------------------- mesh building
class Builder:
    """Accumulates every part into one bmesh with UVs, materials and bone weights."""

    def __init__(self):
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new("UVMap")
        self.deform = self.bm.verts.layers.deform.verify()
        self.groups = []
        self.mats = []

    def gidx(self, bone):
        if bone not in self.groups:
            self.groups.append(bone)
        return self.groups.index(bone)

    def midx(self, mat):
        if mat not in self.mats:
            self.mats.append(mat)
        return self.mats.index(mat)

    def finish_part(self, verts, faces, bone, mat, recalc=True):
        g, m = self.gidx(bone), self.midx(mat)
        for v in verts:
            v[self.deform][g] = 1.0
        for f in faces:
            f.material_index = m
            f.smooth = True
        if recalc:
            bmesh.ops.recalc_face_normals(self.bm, faces=list(faces))

    # A tube along a path with elliptical sections and pole caps.
    def loft(self, centers, rx, rz, sides, bone, mat, up=UP, v_range=(0.0, 1.0), caps=True):
        bm, n = self.bm, len(centers)
        tangents = []
        for i in range(n):
            a = centers[max(0, i - 1)]
            b = centers[min(n - 1, i + 1)]
            tangents.append((b - a).normalized())
        rings = []
        for i, c in enumerate(centers):
            t = tangents[i]
            u = up - t * up.dot(t)
            if u.length < 1e-4:
                u = Vector((1, 0, 0)) - t * t.x
            zax = u.normalized()
            xax = t.cross(zax).normalized()
            ring = []
            for j in range(sides):
                th = 2 * math.pi * j / sides
                ring.append(bm.verts.new(c + xax * math.cos(th) * rx[i] + zax * math.sin(th) * rz[i]))
            rings.append(ring)
        # arc-length v coordinates
        lens = [0.0]
        for i in range(1, n):
            lens.append(lens[-1] + (centers[i] - centers[i - 1]).length)
        total = lens[-1] or 1.0
        vs = [v_range[0] + (v_range[1] - v_range[0]) * l / total for l in lens]
        faces = []
        for i in range(n - 1):
            for j in range(sides):
                j2 = (j + 1) % sides
                f = bm.faces.new((rings[i][j], rings[i + 1][j], rings[i + 1][j2], rings[i][j2]))
                uvs = ((j / sides, vs[i]), (j / sides, vs[i + 1]), ((j + 1) / sides, vs[i + 1]), ((j + 1) / sides, vs[i]))
                for loop, uv in zip(f.loops, uvs):
                    loop[self.uv].uv = uv
                faces.append(f)
        verts = [v for r in rings for v in r]
        if caps:
            for end, ring, vv, sign in ((0, rings[0], vs[0], -1), (n - 1, rings[-1], vs[-1], 1)):
                pole = bm.verts.new(centers[end] + tangents[end] * sign * min(rx[end], rz[end]) * 0.6)
                verts.append(pole)
                for j in range(sides):
                    j2 = (j + 1) % sides
                    f = bm.faces.new((ring[j], ring[j2], pole))
                    for loop, uv in zip(f.loops, ((j / sides, vv), ((j + 1) / sides, vv), ((j + 0.5) / sides, vv))):
                        loop[self.uv].uv = uv
                    faces.append(f)
        self.finish_part(verts, faces, bone, mat)
        return verts

    def sphere(self, center, scale, bone, mat, segs=(24, 16), rot=None):
        m = Matrix.Translation(center) @ (rot.to_matrix().to_4x4() if rot else Matrix.Identity(4)) @ Matrix.Diagonal((*scale, 1))
        res = bmesh.ops.create_uvsphere(self.bm, u_segments=segs[0], v_segments=segs[1], radius=1.0, matrix=m, calc_uvs=True)
        verts = res["verts"]
        faces = list({f for v in verts for f in v.link_faces})
        self.finish_part(verts, faces, bone, mat)
        return verts


def lerp(a, b, t):
    return a + (b - a) * t


def smoothstep(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- anatomy
LEG_SPEC = {
    # pair: coxa attach, coxa end, lengths (femur, tibia, tarsus)
    "F": dict(attach=Vector((0.20, 0.38, -0.36)), coxa_end=Vector((0.32, 0.46, -0.66)), L=(1.8, 1.9, 2.6)),
    "M": dict(attach=Vector((0.24, 0.02, -0.40)), coxa_end=Vector((0.40, 0.00, -0.70)), L=(2.0, 2.0, 2.6)),
    "H": dict(attach=Vector((0.24, -0.30, -0.36)), coxa_end=Vector((0.38, -0.40, -0.66)), L=(2.4, 2.5, 3.2)),
}

# Standing (rest) stance: ankle (tibia end) targets and tarsus directions per pair (right side; mirrored for L)
STANCE = {
    "F": (Vector((1.90, 2.55, -1.95)), Vector((0.45, 0.85, -0.08))),
    "M": (Vector((2.70, 0.10, -1.95)), Vector((1.00, -0.05, -0.08))),
    "H": (Vector((2.00, -2.60, -1.90)), Vector((0.35, -0.90, -0.10))),
}
FLIGHT = {
    "F": (Vector((0.90, 1.90, -2.30)), Vector((0.10, 0.35, -1.0))),
    "M": (Vector((1.30, -1.20, -2.00)), Vector((0.15, -0.70, -0.70))),
    "H": (Vector((0.90, -3.40, -1.20)), Vector((0.08, -1.0, -0.25))),
}
HIND_RAISED = (Vector((1.50, -2.20, 0.20)), Vector((0.30, -0.50, 0.80)))

WING_BASE = Vector((0.28, -0.02, 0.60))
WING_LEN = 2.9


def mirror(v, s):
    return Vector((v.x * s, v.y, v.z))


def two_bone_ik(hip, target, l1, l2, pole):
    d_vec = target - hip
    d = max(abs(l1 - l2) + 1e-3, min(l1 + l2 - 1e-3, d_vec.length))
    u = d_vec.normalized()
    a = (l1 * l1 - l2 * l2 + d * d) / (2 * d)
    h = math.sqrt(max(0.0, l1 * l1 - a * a))
    pv = pole - u * pole.dot(u)
    pv.normalize()
    knee = hip + u * a + pv * h
    ankle = hip + u * d
    return knee, ankle


def leg_joints(pair, side, ankle_target, tarsus_dir):
    spec = LEG_SPEC[pair]
    hip = mirror(spec["coxa_end"], side)
    l1, l2, l3 = spec["L"]
    pole = Vector((0.6 * side, 0, 1)).normalized()
    knee, ankle = two_bone_ik(hip, mirror(ankle_target, side), l1, l2, pole)
    tip = ankle + mirror(tarsus_dir, side).normalized() * l3
    return mirror(spec["attach"], side), hip, knee, ankle, tip


def wing_tip(side):
    return mirror(WING_BASE, side) + mirror(Vector((0.10, -1, 0.03)).normalized(), side) * WING_LEN


def build_mesh(B):
    # ---- thorax (humped scutum) ----
    n = 18
    cs, rx, rz = [], [], []
    for i in range(n):
        t = 0.03 + 0.94 * i / (n - 1)
        s = math.sin(math.pi * t)
        cs.append(Vector((0, lerp(-0.74, 0.70, t), 0.10 + 0.12 * math.sin(math.pi * t * 0.85) - 0.16 * t)))
        rx.append(0.47 * s ** 0.55 * (1 - 0.28 * t))
        rz.append(0.58 * s ** 0.6 * (1 - 0.15 * t))
    B.loft(cs, rx, rz, 28, "root", "Mat_Thorax")
    B.sphere(Vector((0, -0.70, 0.40)), (0.24, 0.10, 0.09), "root", "Mat_Thorax", (16, 10))  # scutellum
    B.loft([Vector((0, 0.58, -0.02)), Vector((0, 0.72, -0.04)), Vector((0, 0.84, -0.05))], [0.16, 0.11, 0.13], [0.15, 0.10, 0.12], 12, "root", "Mat_Thorax")

    # ---- head + compound eyes ----
    B.sphere(Vector((0, 0.96, -0.05)), (0.25, 0.26, 0.26), "head", "Mat_Head", (24, 16))
    for s in (-1, 1):
        B.sphere(Vector((0.12 * s, 1.0, -0.01)), (0.2, 0.25, 0.28), "head", "Mat_Eye", (28, 20))

    # ---- proboscis (slightly curved, labella tip) ----
    p0, p1, p2 = Vector((0, 1.18, -0.22)), Vector((0, 2.0, -0.55)), Vector((0, 3.05, -0.98))
    cs, rr = [], []
    for i in range(16):
        t = i / 15
        cs.append((1 - t) ** 2 * p0 + 2 * (1 - t) * t * p1 + t * t * p2)
        r = lerp(0.055, 0.028, t) + 0.018 * smoothstep(0.86, 0.95, t) * (1 - smoothstep(0.95, 1.0, t))
        rr.append(r)
    B.loft(cs, rr, rr, 8, "proboscis", "Mat_Proboscis")
    # ---- palps (short, female) ----
    for s in (-1, 1):
        a, b = Vector((0.06 * s, 1.20, -0.17)), Vector((0.09 * s, 1.62, -0.36))
        B.loft([a, a.lerp(b, 0.5), b], [0.035, 0.038, 0.03], [0.035, 0.038, 0.03], 6, "head", "Mat_Proboscis")

    # ---- antennae: pedicel + 13 flagellomeres with hair whorls ----
    for side_name, s in SIDES.items():
        bone = f"antenna_{side_name}"
        base = Vector((0.08 * s, 1.20, 0.07))
        d = Vector((0.36 * s, 1.0, 0.36)).normalized()
        B.sphere(base, (0.075, 0.075, 0.075), bone, "Mat_Antenna", (12, 8))
        L = 1.45
        cs, rr = [], []
        segs = 13
        for i in range(segs * 3 + 1):
            t = i / (segs * 3)
            cs.append(base + d * (0.05 + L * t))
            rr.append(0.018 + 0.006 * math.sin(math.pi * ((i % 3) / 3)) - 0.006 * t)
        B.loft(cs, rr, rr, 5, bone, "Mat_Antenna")
        # sparse short hairs (female)
        side_ax = d.cross(UP).normalized()
        up_ax = side_ax.cross(d).normalized()
        for k in range(1, segs + 1):
            c = base + d * (0.05 + L * k / segs)
            for h in range(7):
                a = 2 * math.pi * h / 7 + k
                out = (side_ax * math.cos(a) + up_ax * math.sin(a)).normalized()
                hl = 0.16 * (1 - 0.4 * k / segs)
                tip = c + (out * 0.8 + d * 0.6).normalized() * hl
                B.loft([c, tip], [0.006, 0.002], [0.006, 0.002], 3, bone, "Mat_Antenna", caps=False)

    # ---- abdomen: 8 tergites with intersegmental constrictions ----
    segs, per = 8, 6
    y0, length = -0.55, 3.4
    cs, rx, rz = [], [], []
    count = segs * per + 1
    for i in range(count):
        t = 0.01 + 0.98 * i / (count - 1)
        env = lerp(0.62, 1.0, smoothstep(0.0, 0.22, t)) * lerp(1.0, 0.42, smoothstep(0.72, 1.0, t)) * math.sqrt(1 - 0.85 * smoothstep(0.95, 0.99, t))
        sfrac = (t * segs) % 1.0
        m = 0.93 + 0.07 * math.sin(math.pi * min(1.0, sfrac * 1.12))
        cs.append(Vector((0, y0 - length * t, 0.03 - 0.12 * t)))
        rx.append(0.37 * env * m)
        rz.append(0.31 * env * m)
    B.loft(cs, rx, rz, 24, "abdomen", "Mat_Abdomen")
    # cerci
    for s in (-1, 1):
        a = Vector((0.05 * s, y0 - length * 0.99, -0.08))
        b = a + Vector((0.05 * s, -0.1, 0.02))
        B.loft([a, b], [0.03, 0.012], [0.03, 0.012], 5, "abdomen", "Mat_Abdomen")

    # ---- wings (rest = folded over the abdomen, left on top) ----
    for side_name, s in SIDES.items():
        bone = f"wing_{side_name}"
        base = mirror(WING_BASE, s) + Vector((0, 0, 0.03 if s < 0 else 0.0))
        e1 = mirror(Vector((0.10, -1, 0.03)).normalized(), s)
        e2 = (s * UP.cross(e1)).normalized()
        S, C = 16, 6
        grid = []
        for i in range(S + 1):
            u = i / S
            chord = max(0.08, 0.78 * math.sin(math.pi * min(1.0, u) ** 0.75) ** 0.7)
            le = 0.32 * chord
            row = []
            for k in range(C + 1):
                f = k / C
                p = base + e1 * (WING_LEN * u) + e2 * (le - chord * f) + UP * (0.03 * math.sin(math.pi * f) * chord)
                row.append(B.bm.verts.new(p))
            grid.append(row)
        faces = []
        for i in range(S):
            for k in range(C):
                f = B.bm.faces.new((grid[i][k], grid[i][k + 1], grid[i + 1][k + 1], grid[i + 1][k]))
                for loop, uv in zip(f.loops, ((k / C, i / S), ((k + 1) / C, i / S), ((k + 1) / C, (i + 1) / S), (k / C, (i + 1) / S))):
                    loop[B.uv].uv = uv
                faces.append(f)
        B.finish_part([v for r in grid for v in r], faces, bone, "Mat_Wing", recalc=False)
        for f in faces:
            if f.normal.z < 0:
                f.normal_flip()

    # ---- halteres (balance organs behind the wings) ----
    for side_name, s in SIDES.items():
        bone = f"haltere_{side_name}"
        a = Vector((0.32 * s, -0.55, 0.30))
        b = Vector((0.52 * s, -0.78, 0.22))
        B.loft([a, a.lerp(b, 0.5), b], [0.03, 0.022, 0.02], [0.03, 0.022, 0.02], 6, bone, "Mat_Leg")
        B.sphere(b + (b - a).normalized() * 0.04, (0.05, 0.055, 0.045), bone, "Mat_Leg", (10, 8))

    # ---- legs: coxa, femur, tibia, tarsus (5 tarsomeres + claws) ----
    for pair in ("F", "M", "H"):
        for side_name, s in SIDES.items():
            attach, hip, knee, ankle, tip = leg_joints(pair, s, *STANCE[pair])
            suffix = f"{pair}_{side_name}"
            B.loft([attach, attach.lerp(hip, 0.5), hip], [0.085, 0.095, 0.065], [0.085, 0.095, 0.065], 8, f"coxa_{suffix}", "Mat_Leg")
            cs = [hip.lerp(knee, t) for t in (0, 0.1, 0.35, 0.7, 0.95, 1.0)]
            r = [0.052, 0.058, 0.056, 0.048, 0.043, 0.038]
            B.loft(cs, r, r, 8, f"femur_{suffix}", "Mat_Leg")
            cs = [knee.lerp(ankle, t) for t in (0, 0.05, 0.5, 0.95, 1.0)]
            r = [0.04, 0.042, 0.038, 0.033, 0.03]
            B.loft(cs, r, r, 8, f"tibia_{suffix}", "Mat_Leg")
            # tarsomeres: joints at cumulative fractions, slight bulge at each joint
            fr = [0.42, 0.20, 0.14, 0.10, 0.14]
            cuts = [0.0]
            for x in fr:
                cuts.append(cuts[-1] + x)
            cs, r = [], []
            for k in range(5):
                for q in (0.0, 0.08, 0.5, 0.92):
                    t = cuts[k] + fr[k] * q
                    cs.append(ankle.lerp(tip, t))
                    base_r = lerp(0.029, 0.013, t)
                    r.append(base_r * (1.12 if q in (0.08, 0.92) else 1.0))
            cs.append(tip)
            r.append(0.01)
            B.loft(cs, r, r, 6, f"tarsus_{suffix}", "Mat_Tarsus")
            # claws
            d = (tip - ankle).normalized()
            lat = d.cross(UP).normalized()
            for c in (-1, 1):
                p1 = tip + d * 0.05 + lat * 0.03 * c
                p2 = tip + d * 0.09 + lat * 0.05 * c - UP * 0.06
                B.loft([tip, p1, p2], [0.012, 0.009, 0.003], [0.012, 0.009, 0.003], 4, f"tarsus_{suffix}", "Mat_Leg")


# ---------------------------------------------------------------- materials
def make_materials(names):
    spec = {
        "Mat_Thorax": ((0.06, 0.055, 0.05), 0.45, 0.0),
        "Mat_Head": ((0.04, 0.04, 0.045), 0.45, 0.0),
        "Mat_Eye": ((0.03, 0.012, 0.014), 0.15, 0.0),
        "Mat_Abdomen": ((0.035, 0.034, 0.04), 0.45, 0.0),
        "Mat_Leg": ((0.04, 0.038, 0.042), 0.5, 0.0),
        "Mat_Tarsus": ((0.05, 0.048, 0.05), 0.5, 0.0),
        "Mat_Proboscis": ((0.03, 0.028, 0.03), 0.5, 0.0),
        "Mat_Antenna": ((0.05, 0.045, 0.04), 0.6, 0.0),
        "Mat_Wing": ((0.75, 0.78, 0.82), 0.15, 0.0),
    }
    mats = []
    for name in names:
        mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        col, rough, metal = spec[name]
        bsdf.inputs["Base Color"].default_value = (*col, 1)
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = metal
        if name == "Mat_Wing":
            bsdf.inputs["Alpha"].default_value = 0.3
            mat.surface_render_method = "BLENDED"
            mat.use_backface_culling = False
        if name in ("Mat_Thorax", "Mat_Abdomen"):
            bsdf.inputs["Sheen Weight"].default_value = 0.6
        if name == "Mat_Eye":
            bsdf.inputs["Coat Weight"].default_value = 1.0
        mats.append(mat)
    return mats


# ---------------------------------------------------------------- rig
def bone_defs():
    defs = [
        ("root", Vector((0, -0.1, 0)), Vector((0, 0.45, 0)), None),
        ("head", Vector((0, 0.75, -0.02)), Vector((0, 1.15, -0.05)), "root"),
        ("proboscis", Vector((0, 1.18, -0.22)), Vector((0, 2.05, -0.58)), "head"),
        ("abdomen", Vector((0, -0.55, 0.03)), Vector((0, -2.4, -0.06)), "root"),
    ]
    for n, s in SIDES.items():
        base = Vector((0.08 * s, 1.20, 0.07))
        defs.append((f"antenna_{n}", base, base + Vector((0.36 * s, 1.0, 0.36)).normalized() * 0.8, "head"))
        wb = mirror(WING_BASE, s)
        defs.append((f"wing_{n}", wb, wb.lerp(wing_tip(s), 0.5), "root"))
        defs.append((f"haltere_{n}", Vector((0.32 * s, -0.55, 0.30)), Vector((0.52 * s, -0.78, 0.22)), "root"))
    for pair in ("F", "M", "H"):
        for n, s in SIDES.items():
            attach, hip, knee, ankle, tip = leg_joints(pair, s, *STANCE[pair])
            sfx = f"{pair}_{n}"
            defs += [
                (f"coxa_{sfx}", attach, hip, "root"),
                (f"femur_{sfx}", hip, knee, f"coxa_{sfx}"),
                (f"tibia_{sfx}", knee, ankle, f"femur_{sfx}"),
                (f"tarsus_{sfx}", ankle, tip, f"tibia_{sfx}"),
            ]
    return defs


def build_rig(coll):
    arm_data = bpy.data.armatures.new("MosquitoRig")
    rig = bpy.data.objects.new("MosquitoRig", arm_data)
    coll.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    ebs = {}
    for name, head, tail, parent in bone_defs():
        eb = arm_data.edit_bones.new(name)
        eb.head, eb.tail = head, tail
        d = (tail - head).normalized()
        eb.align_roll(UP if abs(d.dot(UP)) < 0.9 else Vector((1, 0, 0)))
        if parent:
            eb.parent = ebs[parent]
        ebs[name] = eb
    bpy.ops.object.mode_set(mode="OBJECT")
    arm_data.display_type = "STICK"
    return rig


# ---------------------------------------------------------------- posing
class Poser:
    """Sets pose-bone rotations from armature-space target directions."""

    def __init__(self, rig):
        self.rig = rig
        self.order = []

        def walk(b):
            self.order.append(b)
            for c in b.children:
                walk(c)

        for b in rig.data.bones:
            if b.parent is None:
                walk(b)
        self.prev = {}

    def apply(self, dirs, twists=None, root_loc=None):
        twists = twists or {}
        G = {}
        for b in self.order:
            pb = self.rig.pose.bones[b.name]
            Rb = b.matrix_local.to_quaternion()
            if b.parent:
                A = G[b.parent.name] @ b.parent.matrix_local.to_quaternion().inverted() @ Rb
            else:
                A = Rb
            if b.name in dirs:
                d = dirs[b.name].normalized()
                a = A @ Vector((0, 1, 0))
                Gb = Quaternion(d, twists.get(b.name, 0.0)) @ a.rotation_difference(d) @ A
                L = A.inverted() @ Gb
            else:
                L = Quaternion()
                Gb = A
            L.normalize()
            # keep quaternion signs continuous between keys
            p = self.prev.get(b.name)
            if p is not None and p.dot(L) < 0:
                L.negate()
            self.prev[b.name] = L.copy()
            pb.rotation_quaternion = L
            G[b.name] = Gb
        rootpb = self.rig.pose.bones["root"]
        rootpb.location = root_loc if root_loc is not None else Vector()

    def key(self, frame):
        for b in self.order:
            pb = self.rig.pose.bones[b.name]
            pb.keyframe_insert("rotation_quaternion", frame=frame)
        self.rig.pose.bones["root"].keyframe_insert("location", frame=frame)


def leg_dirs(dirs, pair, side_name, ankle_target, tarsus_dir):
    s = SIDES[side_name]
    _, hip, knee, ankle, tip = leg_joints(pair, s, ankle_target, tarsus_dir)
    sfx = f"{pair}_{side_name}"
    dirs[f"femur_{sfx}"] = knee - hip
    dirs[f"tibia_{sfx}"] = ankle - knee
    dirs[f"tarsus_{sfx}"] = tip - ankle


def rest_dir(rig, name):
    b = rig.data.bones[name]
    return (b.tail_local - b.head_local).normalized()


def rot_z(v, ang):
    return Quaternion(UP, ang) @ v


# ---------------------------------------------------------------- clips
def make_clip(rig, poser, name, frames, step, pose_fn):
    act = bpy.data.actions.new("MQ_" + name)
    act.use_fake_user = True
    rig.animation_data_create()
    rig.animation_data.action = act
    poser.prev = {}
    for f in range(0, frames + 1, step):
        t = f / frames
        dirs, twists, loc = pose_fn(t)
        poser.apply(dirs, twists, loc)
        poser.key(f)
    for fc in _fcurves(act):
        for kp in fc.keyframe_points:
            kp.interpolation = "LINEAR"
    return act


def _fcurves(act):
    # Blender 4.4+ layered actions keep fcurves in channelbags
    out = []
    if hasattr(act, "layers") and len(act.layers):
        for layer in act.layers:
            for strip in layer.strips:
                for bag in strip.channelbags:
                    out.extend(bag.fcurves)
    elif hasattr(act, "fcurves"):
        out.extend(act.fcurves)
    return out


def build_clips(rig):
    poser = Poser(rig)
    TAU = 2 * math.pi
    clips = {}

    def stance(dirs):
        for pair in ("F", "M", "H"):
            for n in SIDES:
                leg_dirs(dirs, pair, n, *STANCE[pair])

    def antennae(dirs, t, amp=0.06, speed=1):
        for n, s in SIDES.items():
            d = rest_dir(rig, f"antenna_{n}")
            wob = Vector((math.sin(TAU * t * speed + s) * amp, 0, math.sin(TAU * t * speed * 2 + 1.3 * s) * amp))
            dirs[f"antenna_{n}"] = d + wob

    # --- Fly: one wing-beat cycle; the game speeds it up into a blur ---
    def fly(t):
        dirs, tw = {}, {}
        ph = TAU * t
        for n, s in SIDES.items():
            spread = Vector((0.92 * s, -0.35, 0.10))
            stroke = math.radians(34) * math.sin(ph) * s
            d = rot_z(spread, stroke)
            d.z += 0.28 * math.sin(2 * ph)
            dirs[f"wing_{n}"] = d
            tw[f"wing_{n}"] = math.radians(42) * math.cos(ph) * s
            h = rest_dir(rig, f"haltere_{n}")
            dirs[f"haltere_{n}"] = h + Vector((0, 0, 0.9 * math.sin(ph + math.pi)))
            for pair in ("F", "M", "H"):
                leg_dirs(dirs, pair, n, *FLIGHT[pair])
        dirs["abdomen"] = Vector((0, -1, -0.02))
        antennae(dirs, t, 0.02)
        return dirs, tw, None

    clips["Fly"] = make_clip(rig, poser, "Fly", 12, 1, fly)

    # --- Glide: wings held out, legs trailing ---
    def glide(t):
        dirs = {}
        for n, s in SIDES.items():
            dirs[f"wing_{n}"] = Vector((0.95 * s, -0.25, 0.06))
            for pair in ("F", "M", "H"):
                tgt, td = FLIGHT[pair]
                leg_dirs(dirs, pair, n, tgt + Vector((0, -0.2, 0.15 * math.sin(TAU * t))), td)
        antennae(dirs, t, 0.03)
        return dirs, {}, None

    clips["Glide"] = make_clip(rig, poser, "Glide", 60, 4, glide)

    # --- Perch idle: standing, hind legs raised and slowly waving, breathing ---
    def perch(t):
        dirs = {}
        stance(dirs)
        for n, s in SIDES.items():
            tgt, td = HIND_RAISED
            wave = Vector((0, 0.12 * math.sin(TAU * t * 2 + s), 0.25 * math.sin(TAU * t + (0 if s > 0 else 1.2))))
            leg_dirs(dirs, "H", n, tgt + wave, td)
        dirs["abdomen"] = Vector((0, -1, -0.02 + 0.03 * math.sin(TAU * t * 3)))
        antennae(dirs, t, 0.05, 2)
        return dirs, {}, None

    clips["Perch_Idle"] = make_clip(rig, poser, "Perch_Idle", 240, 2, perch)

    # --- Walk: alternating tripod gait ---
    def walk(t):
        dirs = {}
        ph = TAU * t
        group_a = {("F", "L"), ("M", "R"), ("H", "L")}
        for pair in ("F", "M", "H"):
            for n in SIDES:
                tgt, td = STANCE[pair]
                p = ph + (0 if (pair, n) in group_a else math.pi)
                off = Vector((0, -0.55 * math.cos(p), 0.45 * max(0.0, math.sin(p))))
                leg_dirs(dirs, pair, n, tgt + off, td)
        dirs["abdomen"] = Vector((0.03 * math.sin(2 * ph), -1, -0.02))
        antennae(dirs, t, 0.08, 2)
        return dirs, {}, Vector((0, 0, 0.03 * math.sin(2 * ph)))

    clips["Walk"] = make_clip(rig, poser, "Walk", 30, 1, walk)

    # --- Feed: head down, proboscis probing, abdomen raised and pumping ---
    def feed(t):
        dirs = {}
        stance(dirs)
        for n, s in SIDES.items():
            tgt, td = STANCE["F"]
            leg_dirs(dirs, "F", n, tgt + Vector((0.25, -0.1, 0.0)), td)
            tgt, td = HIND_RAISED
            leg_dirs(dirs, "H", n, tgt + Vector((0, 0.2, 0.3)), td)
        ph = TAU * t
        dirs["head"] = Vector((0, 1, -0.32))
        dirs["proboscis"] = Vector((0, 1, -0.95 - 0.12 * math.sin(ph * 3)))
        dirs["abdomen"] = Vector((0, -1, 0.18 + 0.06 * math.sin(ph * 4)))
        antennae(dirs, t, 0.03, 3)
        return dirs, {}, None

    clips["Feed"] = make_clip(rig, poser, "Feed", 120, 2, feed)

    # --- Groom: hind legs rub together over the abdomen ---
    def groom(t):
        dirs = {}
        stance(dirs)
        ph = TAU * t
        for n, s in SIDES.items():
            rub = 0.35 * math.sin(ph * 4)
            tgt = Vector((0.35, -2.6 + rub * s, 0.35))
            leg_dirs(dirs, "H", n, tgt, Vector((-0.55, -0.6, 0.5)))
        antennae(dirs, t, 0.05, 2)
        dirs["abdomen"] = Vector((0, -1, -0.05))
        return dirs, {}, None

    clips["Groom"] = make_clip(rig, poser, "Groom", 180, 2, groom)

    # leave the rig in the idle clip; reset pose for export
    rig.animation_data.action = clips["Perch_Idle"]
    return clips


# ---------------------------------------------------------------- shape key
def add_engorged(obj):
    obj.shape_key_add(name="Basis", from_mix=False)
    sk = obj.shape_key_add(name="Engorged", from_mix=False)
    gi = obj.vertex_groups["abdomen"].index
    y0, length = -0.55, 3.4
    for v in obj.data.vertices:
        if not any(g.group == gi and g.weight > 0.5 for g in v.groups):
            continue
        co = v.co
        t = max(0.0, min(1.0, (y0 - co.y) / length))
        cz = 0.03 - 0.12 * t
        bulge = math.sin(math.pi * min(1.0, t * 1.15)) ** 0.7
        sx = 1 + 0.85 * bulge
        szu = 1 + 0.7 * bulge
        szd = 1 + 1.05 * bulge  # balloons more ventrally
        dz = co.z - cz
        new = Vector((co.x * sx, y0 - (y0 - co.y) * 1.18, cz + dz * (szu if dz > 0 else szd)))
        sk.data[v.index].co = new


# ---------------------------------------------------------------- preview + export
def setup_preview(sc, coll):
    cam_data = bpy.data.cameras.new("MQ_Cam")
    cam_data.lens = 60
    cam_data.clip_start = 0.1
    cam_data.clip_end = 1000
    cam = bpy.data.objects.new("MQ_Cam", cam_data)
    coll.objects.link(cam)
    cam.location = (13, 9, 7)
    direction = Vector((0, -0.8, -0.8)) - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    sc.camera = cam
    for name, loc, energy, color in (
        ("MQ_Key", (6, 4, 8), 400, (1.0, 0.95, 0.9)),
        ("MQ_Rim", (-5, -7, 4), 300, (0.7, 0.8, 1.0)),
        ("MQ_Fill", (-6, 6, 2), 120, (1, 1, 1)),
    ):
        ld = bpy.data.lights.new(name, "AREA")
        ld.energy = energy
        ld.color = color
        ld.size = 4
        lo = bpy.data.objects.new(name, ld)
        lo.location = loc
        lo.rotation_euler = (Vector((0, 0, 0)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        coll.objects.link(lo)
    world = bpy.data.worlds.get("MQ_World") or bpy.data.worlds.new("MQ_World")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.18, 0.19, 0.21, 1)
    sc.world = world
    sc.render.engine = "BLENDER_EEVEE"
    sc.render.resolution_x = 1280
    sc.render.resolution_y = 800
    sc.render.film_transparent = False
    sc.view_settings.view_transform = "AgX"


def export_glb(rig, body):
    os.makedirs(os.path.dirname(GLB_PATH), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    body.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.export_scene.gltf(
        filepath=GLB_PATH,
        export_format="GLB",
        use_selection=True,
        use_active_scene=True,
        export_animations=True,
        export_animation_mode="ACTIONS",
        export_force_sampling=True,
        export_skins=True,
        export_morph=True,
        export_morph_normal=True,
        export_yup=True,
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
    )


# ---------------------------------------------------------------- main
def main():
    sc = fresh_scene()
    coll = sc.collection
    B = Builder()
    build_mesh(B)
    mesh = bpy.data.meshes.new("Mosquito")
    B.bm.normal_update()
    B.bm.to_mesh(mesh)
    B.bm.free()
    body = bpy.data.objects.new("Mosquito", mesh)
    coll.objects.link(body)
    for mat in make_materials(B.mats):
        mesh.materials.append(mat)
    for g in B.groups:
        body.vertex_groups.new(name=g)

    rig = build_rig(coll)
    body.parent = rig
    mod = body.modifiers.new("Armature", "ARMATURE")
    mod.object = rig
    add_engorged(body)

    clips = build_clips(rig)
    setup_preview(sc, coll)
    sc.frame_start, sc.frame_end = 0, 240
    sc.frame_set(0)
    export_glb(rig, body)
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_PATH)

    tris = sum(len(p.vertices) - 2 for p in mesh.polygons)
    return {
        "verts": len(mesh.vertices),
        "tris": tris,
        "bones": len(rig.data.bones),
        "materials": B.mats,
        "clips": {k: int(v.frame_range[1]) for k, v in clips.items()},
        "glb": GLB_PATH,
        "glb_kb": round(os.path.getsize(GLB_PATH) / 1024, 1),
    }


RESULT = main()
