"""
Builds the rigged human for Mosquito and exports public/models/human.glb.

Run inside Blender:
    exec(open(r"C:/Users/sak78/Desktop/Mosquito/blender/build_human.py").read())

One base body serves every human in the house. The game picks per person:
height (scale), the "Female" and "Heavy" shape keys, skin tone, which
clothing zones are fabric or bare skin, a hair style and eye colour.

Conventions
- Metres; floor at z = 0; the human faces -Y; their left is +X.
- Material slots are clothing *zones* (Torso, SleeveShort, ThighLower ...).
  The game assigns skin or fabric to each zone; mosquitoes can only bite
  zones that are bare skin.
- Bones: root, hips, spine, chest, neck, head, lid_L/R, clavicle_*,
  upperarm_*, forearm_*, hand_*, fingers_*, thumb_*, thigh_*, shin_*,
  foot_*, toe_*.  Arms are in an A-pose at rest.
- Clips (HU_ prefix): Stand_Idle, Stand_Cook, Stand_Alert, Sit_Sofa,
  Sit_Desk, Sit_Alert, Lie_Sleep, Lie_Awake. Reaching, slapping, clapping,
  scratching and head tracking are solved in the game with IK.
"""
import math
import os

import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector

PROJECT = r"C:/Users/sak78/Desktop/Mosquito"
GLB_PATH = os.path.join(PROJECT, "public", "models", "human.glb")
BLEND_PATH = os.path.join(PROJECT, "blender", "human.blend")
FPS = 30

SLOTS = [
    "Skin", "Torso", "SleeveShort", "SleeveLong", "Forearm", "Hips", "ThighUpper", "ThighLower",
    "Shin", "Feet", "Lips", "Brow", "Sclera", "Iris", "Pupil",
    "HairShort", "HairLong", "HairMessy", "HairOld", "RacketFrame", "RacketNet",
]
SI = {n: i for i, n in enumerate(SLOTS)}


def clamp(x, a, b):
    return a if x < a else b if x > b else x


def smooth(e0, e1, x):
    t = clamp((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def lerp(a, b, t):
    return a + (b - a) * t


def gauss2(dx, dz, sx, sz):
    return math.exp(-0.5 * ((dx / sx) ** 2 + (dz / sz) ** 2))


# ---------------------------------------------------------------- scene
def fresh_scene():
    sc = bpy.data.scenes.get("Human")
    if sc:
        for ob in list(sc.objects):
            bpy.data.objects.remove(ob, do_unlink=True)
        bpy.data.scenes.remove(sc)
    for blk, force in ((bpy.data.actions, True), (bpy.data.meshes, False), (bpy.data.armatures, False),
                       (bpy.data.cameras, False), (bpy.data.lights, False)):
        for d in list(blk):
            # only data this script made (HU_ prefix); actions are kept alive by a fake user
            if d.name.startswith("HU_") and (force or d.users == 0):
                blk.remove(d)
    sc = bpy.data.scenes.new("Human")
    sc.unit_settings.system = "METRIC"
    sc.render.fps = FPS
    bpy.context.window.scene = sc
    return sc


# ---------------------------------------------------------------- skeleton
D_ARM = {1: Vector((0.766, 0.0, -0.643)), -1: Vector((-0.766, 0.0, -0.643))}
HC = Vector((0.0, -0.012, 1.655))  # head centre (between the ears)


def skeleton():
    B = {}

    def bone(n, h, t, p=None):
        B[n] = (Vector(h), Vector(t), p)

    bone("root", (0, 0, 0), (0, 0, 0.1))
    bone("hips", (0, 0.008, 0.95), (0, 0.008, 1.06), "root")
    bone("spine", (0, 0.008, 1.06), (0, 0.012, 1.21), "hips")
    bone("chest", (0, 0.012, 1.21), (0, 0.012, 1.44), "spine")
    bone("neck", (0, 0.004, 1.46), (0, -0.004, 1.56), "chest")
    bone("head", (0, -0.004, 1.56), (0, -0.004, 1.77), "neck")
    for s, sx in (("L", 1), ("R", -1)):
        d = D_ARM[sx]
        sh = Vector((0.185 * sx, 0.01, 1.41))
        el = sh + d * 0.29
        wr = el + d * 0.255
        kn = wr + d * 0.095
        tip = kn + d * 0.09
        bone(f"clavicle_{s}", (0.02 * sx, 0.0, 1.425), (0.165 * sx, 0.01, 1.425), "chest")
        bone(f"upperarm_{s}", sh, el, f"clavicle_{s}")
        bone(f"forearm_{s}", el, wr, f"upperarm_{s}")
        bone(f"hand_{s}", wr, kn, f"forearm_{s}")
        bone(f"fingers_{s}", kn, tip, f"hand_{s}")
        tb = wr + d * 0.03 + Vector((0, -0.024, 0))
        bone(f"thumb_{s}", tb, tb + d * 0.04 + Vector((0, -0.04, 0)), f"hand_{s}")
        bone(f"thigh_{s}", (0.092 * sx, 0.008, 0.93), (0.1 * sx, -0.006, 0.51), "hips")
        bone(f"shin_{s}", (0.1 * sx, -0.006, 0.51), (0.105 * sx, 0.026, 0.085), f"thigh_{s}")
        bone(f"foot_{s}", (0.105 * sx, 0.026, 0.085), (0.11 * sx, -0.115, 0.022), f"shin_{s}")
        bone(f"toe_{s}", (0.11 * sx, -0.115, 0.022), (0.112 * sx, -0.18, 0.016), f"foot_{s}")
    return B


# ---------------------------------------------------------------- body (skin modifier)
class SkinGraph:
    def __init__(self):
        self.v, self.r, self.e = [], [], []

    def node(self, p, r):
        self.v.append(Vector(p))
        self.r.append(r if isinstance(r, tuple) else (r, r))
        return len(self.v) - 1

    def link(self, a, b):
        self.e.append((a, b))

    def chain(self, start, pts):
        prev = start
        for p, r in pts:
            i = self.node(p, r)
            self.link(prev, i)
            prev = i
        return prev


def build_body_graph():
    g = SkinGraph()
    pel = g.node((0, 0.014, 0.925), (0.135, 0.1))
    torso = [
        ((0, 0.01, 1.02), (0.128, 0.09)),
        ((0, 0.012, 1.12), (0.124, 0.088)),
        ((0, 0.014, 1.24), (0.148, 0.098)),
        ((0, 0.014, 1.335), (0.16, 0.102)),
        ((0, 0.016, 1.405), (0.14, 0.086)),
    ]
    upper = g.chain(pel, torso)
    g.chain(upper, [((0, 0.004, 1.47), (0.058, 0.058)), ((0, -0.002, 1.56), (0.053, 0.053))])
    for sx in (1, -1):
        d = D_ARM[sx]
        sh = Vector((0.19 * sx, 0.012, 1.40))
        sho = g.chain(upper, [((0.11 * sx, 0.014, 1.42), 0.062), (sh, 0.057)])
        el = sh + d * 0.29
        wr = el + d * 0.255
        wrist = g.chain(sho, [
            (sh + d * 0.12, 0.05), (sh + d * 0.22, 0.042), (el, 0.036),
            (el + d * 0.07, 0.04), (el + d * 0.17, 0.033), (wr, 0.026),
        ])
        # hand: palm is two nodes side by side (flat), four fingers + thumb
        n = Vector((-0.643 * sx, 0.0, -0.766))  # palm normal (towards the body)
        pc = wr + d * 0.05
        palm_a = g.chain(wrist, [(pc + Vector((0, -0.016, 0)), 0.018)])
        palm_b = g.chain(palm_a, [(pc + Vector((0, 0.016, 0)), 0.017)])
        kn = wr + d * 0.095
        fingers = (  # y offset, length, radius
            (-0.027, 0.085, 0.0098), (-0.009, 0.095, 0.0102), (0.009, 0.088, 0.0096), (0.026, 0.07, 0.0086),
        )
        for k, (oy, L, r) in enumerate(fingers):
            base = kn + Vector((0, oy, 0)) + n * 0.002
            spread = Vector((0, oy * 0.25, 0))
            dd = (d + spread).normalized()
            g.chain(palm_a if k < 2 else palm_b, [
                (base, r * 1.08), (base + dd * L * 0.42, r), (base + dd * L * 0.72, r * 0.92), (base + dd * L, r * 0.8),
            ])
        tb = wr + d * 0.03 + Vector((0, -0.024, 0)) + n * 0.01
        tdir = (d * 0.55 + Vector((0, -0.8, 0)) + n * 0.15).normalized()
        g.chain(palm_a, [(tb, 0.014), (tb + tdir * 0.035, 0.012), (tb + tdir * 0.062, 0.0105), (tb + tdir * 0.082, 0.009)])
        # leg
        hip = g.chain(pel, [((0.088 * sx, 0.01, 0.86), 0.088)])
        ankle = g.chain(hip, [
            ((0.096 * sx, 0.002, 0.72), 0.077), ((0.1 * sx, -0.004, 0.58), 0.06), ((0.1 * sx, -0.008, 0.51), 0.052),
            ((0.102 * sx, 0.012, 0.40), 0.054), ((0.104 * sx, 0.018, 0.26), 0.043), ((0.105 * sx, 0.024, 0.13), 0.033),
            ((0.105 * sx, 0.026, 0.085), 0.031),
        ])
        g.chain(ankle, [((0.105 * sx, 0.058, 0.042), 0.03)])  # heel
        g.chain(ankle, [
            ((0.108 * sx, -0.035, 0.04), 0.032), ((0.11 * sx, -0.1, 0.028), 0.03),
            ((0.112 * sx, -0.15, 0.022), 0.024), ((0.113 * sx, -0.19, 0.018), 0.017),
        ])
    return g


def evaluate_skin(g):
    me = bpy.data.meshes.new("HU_SkinGraph")
    me.from_pydata([tuple(v) for v in g.v], g.e, [])
    ob = bpy.data.objects.new("HU_SkinGraph", me)
    bpy.context.scene.collection.objects.link(ob)
    sk = ob.modifiers.new("Skin", "SKIN")
    sk.branch_smoothing = 0.35
    sk.use_smooth_shade = True
    for i, r in enumerate(g.r):
        sv = me.skin_vertices[0].data[i]
        sv.radius = r
        sv.use_root = i == 0
    sub = ob.modifiers.new("Sub", "SUBSURF")
    sub.levels = 2
    sub.render_levels = 2
    dg = bpy.context.evaluated_depsgraph_get()
    ev = ob.evaluated_get(dg)
    out = bpy.data.meshes.new_from_object(ev)
    bpy.data.objects.remove(ob, do_unlink=True)
    bpy.data.meshes.remove(me)
    return out


# ---------------------------------------------------------------- head (analytic)
def head_local(th, ph):
    """Position on the head surface, head-local metres. th: 0 = front; ph: latitude."""
    s, c = math.sin(th), math.cos(th)
    sp = math.sin(ph)
    # superellipse profile: the face keeps its depth down to the chin, then wraps under the jaw
    if sp >= 0:
        z = 0.112 * sp
        pe = lerp(2.0, 2.5, smooth(0.2, 0.9, c))
    else:
        z = 0.124 * sp
        pe = lerp(2.1, 3.8, smooth(0.1, 0.9, c))
    cp = (1 - min(1.0, abs(sp)) ** pe) ** (1 / pe)
    W, F, Bk = 0.0755, 0.094, 0.104
    j = smooth(0.0, -0.115, z)  # 0 above the cheeks, 1 at the chin
    W *= 1 - 0.27 * j
    Bk *= 1 - 0.55 * j
    F *= 1 - 0.03 * j
    W *= 1 - 0.06 * smooth(0.06, 0.11, z)  # crown
    F *= 1 - 0.08 * smooth(0.04, 0.11, z)  # forehead slopes back
    x = W * cp * s
    y = -(F if c > 0 else Bk) * cp * c
    # flatter face: push the front sides forward (less egg-shaped)
    fm = smooth(0.15, 0.75, c) * cp
    y -= 0.012 * fm * (1 - c) * 2.2 * smooth(-0.1, 0.0, z)
    # features: forward bumps (negative y = forward)
    bump = 0.0
    ax = abs(x)
    if c > 0:
        front = smooth(0.25, 0.75, c)
        # nose
        if -0.052 < z < 0.03:
            if z > -0.032:
                P = lerp(0.004, 0.021, smooth(0.024, -0.032, z))
            else:
                P = 0.021 * (1 - smooth(-0.032, -0.05, z)) ** 0.8
            sig = lerp(0.0072, 0.0125, smooth(0.02, -0.038, z))
            bump += P * math.exp(-0.5 * (x / sig) ** 2)
        bump += 0.0075 * gauss2(ax - 0.0135, z + 0.041, 0.0055, 0.0055)  # nostril wings
        bump += 0.0042 * gauss2(ax - 0.03, z - 0.027, 0.02, 0.0075)  # brow ridge
        bump += 0.0022 * gauss2(x, z - 0.024, 0.012, 0.01)
        q = ((ax - 0.0325) / 0.017) ** 2 + ((z - 0.004) / 0.0115) ** 2
        bump -= 0.0115 * math.exp(-0.5 * q * q)  # eye sockets (flat-bottomed)
        bump += 0.0055 * gauss2(ax - 0.05, z + 0.02, 0.016, 0.013)  # cheekbones
        bump -= 0.003 * gauss2(ax - 0.044, z + 0.052, 0.014, 0.014)  # cheek hollow
        bump += 0.0055 * gauss2(x, z + 0.0585, 0.019, 0.0058)  # upper lip
        bump += 0.0058 * gauss2(x, z + 0.0715, 0.016, 0.0058)  # lower lip
        bump -= 0.003 * gauss2(x, z + 0.0648, 0.021, 0.0016)  # mouth line
        bump -= 0.0025 * gauss2(x, z + 0.081, 0.015, 0.004)  # under-lip groove
        bump += 0.0075 * gauss2(x, z + 0.098, 0.019, 0.012)  # chin
        bump *= front
    y -= bump
    return Vector((x, y, z))


def build_head(bm, add_face):
    """Grid head with denser sampling across the face. Returns (verts grid, eye centres)."""
    NT, NP = 84, 64
    ph0, ph1 = math.radians(-74), math.radians(90)
    grid = []
    for j in range(NP + 1):
        v = j / NP
        ph = lerp(ph0, ph1, v)
        row = []
        for i in range(NT):
            u = 2 * i / NT - 1  # -1..1
            th = math.pi * u * (0.42 + 0.58 * u * u)
            p = head_local(th, ph)
            row.append((p, th, ph))
        grid.append(row)
    verts = []
    for j, row in enumerate(grid):
        vr = []
        for i, (p, th, ph) in enumerate(row):
            if j == NP and i > 0:
                vr.append(vr[0])
                continue
            vr.append(bm.verts.new(HC + p))
        verts.append(vr)
    for j in range(NP):
        for i in range(NT):
            a, b = verts[j][i], verts[j][(i + 1) % NT]
            c, d = verts[j + 1][(i + 1) % NT], verts[j + 1][i]
            quad = [a, b, c, d]
            uniq = []
            for q in quad:
                if q not in uniq:
                    uniq.append(q)
            if len(uniq) < 3:
                continue
            th = grid[j][i][1]
            z = grid[j][i][0].z
            add_face(uniq, head_slot(grid[j][i][0], th, z))
    return grid


def head_slot(p, th, z):
    x = p.x
    c = math.cos(th)
    if False:
        ax = abs(x)
        # eyebrows: arched band above the eye sockets
        if 0.011 < ax < 0.056:
            zb = 0.0265 + 0.0055 * math.sin(math.pi * (ax - 0.011) / 0.045) - 0.004 * smooth(0.04, 0.056, ax)
            if abs(z - zb) < 0.0036 * (1 - 0.45 * smooth(0.035, 0.056, ax)):
                return SI["Brow"]
        if (x / 0.0235) ** 2 + ((z + 0.065) / 0.0105) ** 2 < 1:
            return SI["Lips"]
    return SI["Skin"]


def eye_centre(sx):
    # sample the socket surface in front of the eye and sit the eyeball just behind it
    best = None
    for k in range(400):
        th = (k / 400 - 0.5) * 1.2
        p = head_local(th, math.asin(clamp(0.004 / 0.112, -1, 1)))
        if best is None or abs(p.x - 0.0325 * sx) < abs(best.x - 0.0325 * sx):
            best = p
    r = 0.0122
    return HC + Vector((0.0325 * sx, best.y + r - 0.0052, 0.004)), r


# ---------------------------------------------------------------- mesh assembly
class Assembler:
    def __init__(self):
        self.bm = bmesh.new()
        self.mat = []  # per face slot
        self.group = {}  # vert -> fixed bone name (rigid parts)

    def add_face(self, vs, slot):
        try:
            f = self.bm.faces.new(vs)
        except ValueError:
            return None
        f.material_index = slot
        return f

    def add_mesh(self, me, slot_fn, rigid=None, xform=None):
        vmap = []
        for v in me.vertices:
            co = v.co.copy()
            if xform:
                co = xform @ co
            nv = self.bm.verts.new(co)
            if rigid:
                self.group[nv] = rigid
            vmap.append(nv)
        for p in me.polygons:
            vs = [vmap[i] for i in p.vertices]
            c = sum((vmap[i].co for i in p.vertices), Vector()) / len(p.vertices)
            self.add_face(vs, slot_fn(c))
        return vmap

    def sphere(self, centre, r, slot_fn, rigid, segs=(24, 16), keep=None, scale=(1, 1, 1), rot=None):
        tmp = bmesh.new()
        bmesh.ops.create_uvsphere(tmp, u_segments=segs[0], v_segments=segs[1], radius=r, matrix=Matrix.Diagonal((*scale, 1)))
        if rot:
            bmesh.ops.rotate(tmp, verts=tmp.verts, cent=(0, 0, 0), matrix=rot)
        if keep:
            bmesh.ops.delete(tmp, geom=[f for f in tmp.faces if not keep((sum((v.co for v in f.verts), Vector()) / len(f.verts)))], context="FACES")
        vm = {}
        for v in tmp.verts:
            nv = self.bm.verts.new(centre + v.co)
            vm[v] = nv
            self.group[nv] = rigid
        for f in tmp.faces:
            cl = sum((v.co for v in f.verts), Vector()) / len(f.verts)
            self.add_face([vm[v] for v in f.verts], slot_fn(cl))
        tmp.free()


def body_slot_fn(weights_fn):
    def fn(c):
        bone, t = weights_fn(c)
        b = bone.rsplit("_", 1)[0]
        if b in ("head",):
            return SI["Skin"]
        if b == "neck":
            return SI["Torso"] if c.z < 1.437 - 0.02 * smooth(0.0, -0.05, c.y) else SI["Skin"]
        if b in ("chest", "spine", "clavicle"):
            return SI["Torso"]
        if b == "hips":
            return SI["Hips"] if c.z < 0.985 else SI["Torso"]
        if b == "upperarm":
            return SI["SleeveShort"] if t < 0.42 else SI["SleeveLong"]
        if b == "forearm":
            return SI["Forearm"] if t < 0.93 else SI["Skin"]
        if b in ("hand", "fingers", "thumb"):
            return SI["Skin"]
        if b == "thigh":
            return SI["ThighUpper"] if t < 0.5 else SI["ThighLower"]
        if b == "shin":
            return SI["Shin"] if t < 0.86 else SI["Feet"]
        return SI["Feet"]
    return fn


# ---------------------------------------------------------------- skin weights (chain blending)
CHAINS = {
    "spine": ["hips", "spine", "chest", "neck", "head"],
    "arm_L": ["upperarm_L", "forearm_L", "hand_L"],
    "arm_R": ["upperarm_R", "forearm_R", "hand_R"],
    "fing_L": ["fingers_L"], "fing_R": ["fingers_R"],
    "thumb_L": ["thumb_L"], "thumb_R": ["thumb_R"],
    "leg_L": ["thigh_L", "shin_L", "foot_L", "toe_L"],
    "leg_R": ["thigh_R", "shin_R", "foot_R", "toe_R"],
}
CHAIN_PARENT = {"arm_L": "chest", "arm_R": "chest", "leg_L": "hips", "leg_R": "hips",
                "fing_L": "hand_L", "fing_R": "hand_R", "thumb_L": "hand_L", "thumb_R": "hand_R"}
RADIUS = {
    "hips": 0.14, "spine": 0.13, "chest": 0.15, "neck": 0.06, "head": 0.1,
    "upperarm": 0.05, "forearm": 0.04, "hand": 0.03, "fingers": 0.011, "thumb": 0.012,
    "thigh": 0.08, "shin": 0.05, "foot": 0.035, "toe": 0.022,
}
BLEND = {"spine": 0.05, "chest": 0.06, "neck": 0.035, "head": 0.03, "upperarm": 0.06, "forearm": 0.035,
         "hand": 0.025, "fingers": 0.02, "thumb": 0.015, "thigh": 0.06, "shin": 0.05, "foot": 0.03, "toe": 0.02}


def seg_param(p, a, b):
    ab = b - a
    t = clamp((p - a).dot(ab) / ab.length_squared, 0.0, 1.0)
    return t, (a + ab * t - p).length


class Weigher:
    def __init__(self, B):
        self.B = B

    def nearest(self, p):
        """(chain, bone index, t, normalised distance)."""
        best = None
        for cname, bones in CHAINS.items():
            side = cname[-1] if cname[-2] == "_" else ""
            if side == "L" and p.x < -0.02:
                continue
            if side == "R" and p.x > 0.02:
                continue
            for k, bn in enumerate(bones):
                h, t_, _ = self.B[bn]
                t, d = seg_param(p, h, t_)
                nd = d / RADIUS[bn.rsplit("_", 1)[0]]
                if best is None or nd < best[3]:
                    best = (cname, k, t, nd)
        return best

    def bone_t(self, p):
        cname, k, t, _ = self.nearest(p)
        return CHAINS[cname][k], t

    def weights(self, p):
        cname, k, t, _ = self.nearest(p)
        bones = CHAINS[cname]
        bn = bones[k]
        h, tl, _ = self.B[bn]
        L = (tl - h).length
        w = {}
        own = 1.0
        base = bn.rsplit("_", 1)[0]
        bw = BLEND.get(base, 0.03)
        # blend with the previous bone (or the chain's parent) near this bone's start
        prev = bones[k - 1] if k > 0 else CHAIN_PARENT.get(cname)
        if prev:
            ds = t * L
            if ds < bw:
                a = 0.5 * (1 - ds / bw)
                w[prev] = w.get(prev, 0) + a
                own -= a
        if k < len(bones) - 1:
            de = (1 - t) * L
            nb = BLEND.get(bones[k + 1].rsplit("_", 1)[0], 0.03)
            if de < nb:
                a = 0.5 * (1 - de / nb)
                w[bones[k + 1]] = w.get(bones[k + 1], 0) + a
                own -= a
        w[bn] = w.get(bn, 0) + own
        return w, bn, t


# ---------------------------------------------------------------- shape keys + sculpt details
def sculpt_offset(p, nrm, W, female=0.0, heavy=0.0):
    """Anatomical detail as a displacement (applied to the basis), plus shape-key deltas."""
    off = Vector()
    ax = abs(p.x)
    sx = 1 if p.x >= 0 else -1
    bone, t = W.bone_t(p)
    b = bone.rsplit("_", 1)[0]
    torso = b in ("hips", "spine", "chest", "neck")
    if female == 0 and heavy == 0:
        if torso:
            off.y -= 0.011 * gauss2(ax - 0.085, p.z - 1.31, 0.05, 0.035) * smooth(0.0, -0.05, p.y)  # pecs
            off.y += 0.006 * gauss2(ax - 0.07, p.z - 1.33, 0.04, 0.05) * smooth(0.0, 0.05, p.y)  # shoulder blades
            off.y -= 0.004 * gauss2(p.x, p.z - 1.25, 0.012, 0.12) * smooth(0.02, 0.07, p.y)  # spine groove
            off.y -= 0.006 * gauss2(p.x, p.z - 1.06, 0.07, 0.05) * smooth(0.0, -0.05, p.y)  # belly
            off.y += 0.024 * gauss2(ax - 0.065, p.z - 0.86, 0.055, 0.06) * smooth(0.02, 0.08, p.y)  # glutes
            off.x += sx * 0.006 * gauss2(ax - 0.13, p.z - 1.0, 0.03, 0.04)  # iliac crest
        if b == "upperarm":
            off += nrm * 0.006 * gauss2(t - 0.1, 0, 0.12, 1)  # deltoid
            off += nrm * 0.004 * gauss2(t - 0.5, 0, 0.18, 1)
        if b == "shin":
            off.y += 0.013 * gauss2(t - 0.3, 0, 0.16, 1) * smooth(0.0, 0.04, p.y - 0.01)  # calf
            off.y -= 0.005 * gauss2(t - 0.02, 0, 0.05, 1) * smooth(0.0, -0.04, p.y)  # knee cap
        if b == "thigh":
            off += nrm * 0.006 * gauss2(t - 0.4, 0, 0.25, 1)
        if b == "forearm":
            off += nrm * 0.005 * gauss2(t - 0.2, 0, 0.2, 1)
        return off
    if female:
        if torso:
            off.y -= 0.042 * gauss2(ax - 0.085, p.z - 1.275, 0.05, 0.045) * smooth(0.02, -0.06, p.y)  # breasts
            off.z -= 0.012 * gauss2(ax - 0.085, p.z - 1.25, 0.05, 0.03) * smooth(0.02, -0.06, p.y)
            off.x -= sx * 0.014 * gauss2(0, p.z - 1.1, 1, 0.06) * smooth(0.06, 0.12, ax)  # waist
            off.x += sx * 0.022 * gauss2(0, p.z - 0.9, 1, 0.07) * smooth(0.06, 0.13, ax)  # hips
            off.y += 0.014 * gauss2(ax - 0.07, p.z - 0.86, 0.05, 0.05) * smooth(0.02, 0.08, p.y)  # glutes
            off.y += 0.008 * gauss2(ax - 0.085, p.z - 1.31, 0.05, 0.035) * smooth(0.0, -0.05, p.y)  # less pec
        if b == "thigh":
            off.x += sx * 0.014 * (1 - t) * smooth(0.0, 0.05, sx * (p.x - 0.1 * sx))
        if b in ("upperarm", "forearm", "neck"):
            off -= nrm * 0.006
        if b == "head" and p.z < HC.z - 0.03:
            off.x -= p.x * 0.07 * smooth(HC.z - 0.03, HC.z - 0.11, p.z)  # softer jaw
        return off
    if heavy:
        if torso:
            off.y -= 0.075 * gauss2(p.x, p.z - 1.07, 0.12, 0.11) * smooth(0.03, -0.08, p.y)  # belly
            off.x += sx * 0.03 * gauss2(0, p.z - 1.06, 1, 0.08) * smooth(0.07, 0.13, ax)  # love handles
            off.y -= 0.015 * gauss2(ax - 0.08, p.z - 1.28, 0.06, 0.05) * smooth(0.0, -0.06, p.y)
            off += nrm * 0.012
        elif b == "head":
            off += nrm * 0.006 * smooth(HC.z, HC.z - 0.1, p.z)  # fuller cheeks / chin
        elif b in ("upperarm", "forearm", "thigh", "shin"):
            off += nrm * (0.014 if b in ("upperarm", "thigh") else 0.008)
        return off
    return off


# ---------------------------------------------------------------- armature + poses
def make_armature(B):
    ad = bpy.data.armatures.new("HU_Rig")
    rig = bpy.data.objects.new("HumanRig", ad)
    bpy.context.scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    eb = {}
    for n, (h, t, p) in B.items():
        b = ad.edit_bones.new(n)
        b.head, b.tail = h, t
        b.roll = 0
        eb[n] = b
    for n, (h, t, p) in B.items():
        if p:
            eb[n].parent = eb[p]
    bpy.ops.object.mode_set(mode="OBJECT")
    for pb in rig.pose.bones:
        pb.rotation_mode = "QUATERNION"
    return rig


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

    def apply(self, dirs):
        G = {}
        for b in self.order:
            pb = self.rig.pose.bones[b.name]
            Rb = b.matrix_local.to_quaternion()
            A = G[b.parent.name] @ b.parent.matrix_local.to_quaternion().inverted() @ Rb if b.parent else Rb
            if b.name in dirs:
                d = Vector(dirs[b.name]).normalized()
                a = A @ Vector((0, 1, 0))
                Gb = a.rotation_difference(d) @ A
                L = A.inverted() @ Gb
            else:
                L = Quaternion()
                Gb = A
            L.normalize()
            p = self.prev.get(b.name)
            if p is not None and p.dot(L) < 0:
                L.negate()
            self.prev[b.name] = L.copy()
            pb.rotation_quaternion = L
            G[b.name] = Gb

    def key(self, frame):
        for b in self.order:
            self.rig.pose.bones[b.name].keyframe_insert("rotation_quaternion", frame=frame)


def _fcurves(act):
    out = []
    if hasattr(act, "layers") and len(act.layers):
        for layer in act.layers:
            for strip in layer.strips:
                for bag in strip.channelbags:
                    out.extend(bag.fcurves)
    elif hasattr(act, "fcurves"):
        out.extend(act.fcurves)
    return out


def V(x, y, z):
    return Vector((x, y, z))


def both(d, name, fn):
    for s, sx in (("L", 1), ("R", -1)):
        d[f"{name}_{s}"] = fn(sx)


def stand_legs(d):
    both(d, "thigh", lambda sx: V(0.03 * sx, 0.0, -1))
    both(d, "shin", lambda sx: V(0.0, 0.04, -1))
    both(d, "foot", lambda sx: V(0.04 * sx, -1, -0.45))
    both(d, "toe", lambda sx: V(0.0, -1, -0.08))


def sit_legs(d):
    both(d, "thigh", lambda sx: V(0.07 * sx, -1, 0.03))
    both(d, "shin", lambda sx: V(0.03 * sx, 0.1, -1))
    both(d, "foot", lambda sx: V(0.05 * sx, -1, -0.35))
    both(d, "toe", lambda sx: V(0.0, -1, -0.05))


def relaxed_hands(d, curl=0.5):
    for s, sx in (("L", 1), ("R", -1)):
        d.pop(f"hand_{s}", None)
        # fingers curl toward the palm (palm normal ~ -x*sx, -z)
        fa = d.get(f"forearm_{s}", V(0, 0, -1))
        dd = Vector(fa).normalized()
        palm = V(-0.643 * sx, 0, -0.766)
        d[f"fingers_{s}"] = (dd + palm * curl).normalized()
        d[f"thumb_{s}"] = (dd * 0.6 + V(0, -0.8, 0) + palm * 0.3 * curl).normalized()


def breathe(d, t, amt=1.0, rate=1):
    b = math.sin(t * 2 * math.pi * rate)
    d["chest"] = Vector(d.get("chest", V(0, 0, 1))) + V(0, -0.025 * amt * b, 0)
    d["neck"] = Vector(d.get("neck", V(0, -0.1, 1))) + V(0, 0.012 * amt * b, 0)


def build_clips(rig):
    poser = Poser(rig)
    TAU = 2 * math.pi

    def stand_idle(t):
        d = {"hips": V(0.012 * math.sin(t * TAU), 0, 1), "spine": V(0, 0.02, 1), "chest": V(0, 0.0, 1),
             "neck": V(0, -0.12, 1), "head": V(0.02 * math.sin(t * TAU + 1), -0.04, 1)}
        both(d, "clavicle", lambda sx: V(sx, 0.06, 0.04))
        both(d, "upperarm", lambda sx: V(0.15 * sx, 0.03, -1))
        both(d, "forearm", lambda sx: V(0.06 * sx, -0.2, -1))
        stand_legs(d)
        breathe(d, t, 1, 2)
        relaxed_hands(d, 0.45)
        return d

    def stand_cook(t):
        chop = max(0.0, math.sin(t * TAU * 4)) ** 2
        d = {"hips": V(0, 0.02, 1), "spine": V(0, -0.12, 1), "chest": V(0, -0.1, 1),
             "neck": V(0, -0.45, 1), "head": V(0.04 * math.sin(t * TAU), -0.4, 1)}
        both(d, "clavicle", lambda sx: V(sx, -0.08, 0.02))
        d["upperarm_L"] = V(0.12, -0.42, -1)
        d["forearm_L"] = V(-0.45, -1, -0.05)
        d["upperarm_R"] = V(-0.14, -0.4, -1)
        d["forearm_R"] = V(0.25, -1, -0.25 + 0.55 * chop)
        stand_legs(d)
        breathe(d, t, 0.8, 2)
        relaxed_hands(d, 0.75)
        return d

    def stand_alert(t):
        d = {"hips": V(0, 0.0, 1), "spine": V(0, -0.06, 1), "chest": V(0.03 * math.sin(t * TAU), -0.04, 1),
             "neck": V(0, -0.15, 1), "head": V(0.15 * math.sin(t * TAU * 0.5), -0.02, 1)}
        both(d, "clavicle", lambda sx: V(sx, -0.05, 0.12))
        both(d, "upperarm", lambda sx: V(0.32 * sx, -0.45, -0.75))
        both(d, "forearm", lambda sx: V(-0.08 * sx, -0.55, 1))
        stand_legs(d)
        breathe(d, t, 1.5, 3)
        relaxed_hands(d, 0.1)
        return d

    def sit_sofa(t):
        d = {"hips": V(0, 0.3, 1), "spine": V(0, 0.38, 1), "chest": V(0, 0.22, 1),
             "neck": V(0, -0.3, 1), "head": V(0.03 * math.sin(t * TAU), -0.12, 1)}
        both(d, "clavicle", lambda sx: V(sx, 0.05, 0.02))
        both(d, "upperarm", lambda sx: V(0.33 * sx, -0.2, -1))
        both(d, "forearm", lambda sx: V(-0.25 * sx, -1, -0.32))
        sit_legs(d)
        breathe(d, t, 1, 2)
        relaxed_hands(d, 0.55)
        return d

    def sit_desk(t):
        d = {"hips": V(0, 0.08, 1), "spine": V(0, -0.05, 1), "chest": V(0, -0.1, 1),
             "neck": V(0, -0.42, 1), "head": V(0.02 * math.sin(t * TAU), -0.3, 1)}
        both(d, "clavicle", lambda sx: V(sx, -0.08, 0.0))
        both(d, "upperarm", lambda sx: V(0.12 * sx, -0.38, -1))
        both(d, "forearm", lambda sx: V(-0.16 * sx, -1, 0.1))
        sit_legs(d)
        breathe(d, t, 0.8, 2)
        relaxed_hands(d, 0.35)
        for s, sx, ph in (("L", 1, 0.0), ("R", -1, 0.37)):
            tap = max(0.0, math.sin((t * 9 + ph) * TAU)) ** 3
            d[f"fingers_{s}"] = Vector(d[f"fingers_{s}"]) + V(0, 0, -0.5 * tap)
        return d

    def sit_alert(t):
        d = {"hips": V(0, 0.05, 1), "spine": V(0, -0.28, 1), "chest": V(0.03 * math.sin(t * TAU), -0.2, 1),
             "neck": V(0, -0.25, 1), "head": V(0.15 * math.sin(t * TAU * 0.5), -0.02, 1)}
        both(d, "clavicle", lambda sx: V(sx, -0.05, 0.1))
        both(d, "upperarm", lambda sx: V(0.32 * sx, -0.5, -0.65))
        both(d, "forearm", lambda sx: V(-0.05 * sx, -0.5, 1))
        sit_legs(d)
        breathe(d, t, 1.5, 3)
        relaxed_hands(d, 0.1)
        return d

    def lie_sleep(t):
        d = {"hips": V(0, 0, 1), "spine": V(0, 0, 1), "chest": V(0, 0, 1),
             "neck": V(0, -0.08, 1), "head": V(0.32, -0.05, 1)}
        both(d, "clavicle", lambda sx: V(sx, 0.02, 0.05))
        d["upperarm_L"] = V(0.25, -0.05, -1)
        d["forearm_L"] = V(-0.75, -0.45, -0.35)  # hand resting on the belly
        d["upperarm_R"] = V(-0.28, 0.06, -1)
        d["forearm_R"] = V(-0.12, -0.08, -1)
        d["thigh_L"] = V(0.14, -0.3, -1)
        d["shin_L"] = V(0.0, 0.3, -1)
        d["thigh_R"] = V(-0.07, -0.02, -1)
        d["shin_R"] = V(-0.02, 0.05, -1)
        both(d, "foot", lambda sx: V(0.45 * sx, -1, -0.7))
        both(d, "toe", lambda sx: V(0.3 * sx, -1, -0.3))
        breathe(d, t, 1.4, 1)
        relaxed_hands(d, 0.6)
        return d

    def lie_awake(t):
        d = lie_sleep(t)
        d.update({"spine": V(0, -0.15, 1), "chest": V(0, -0.3, 1), "neck": V(0, -0.6, 1),
                  "head": V(0.12 * math.sin(t * TAU * 0.5), -0.35, 1)})
        # elbows on the mattress, hands up over the chest, ready to slap
        both(d, "upperarm", lambda sx: V(0.3 * sx, -0.12, -1))
        both(d, "forearm", lambda sx: V(-0.6 * sx, -0.75, 0.4))
        breathe(d, t, 1.6, 3)
        relaxed_hands(d, 0.2)
        return d

    clips = [
        ("Stand_Idle", 120, stand_idle), ("Stand_Cook", 120, stand_cook), ("Stand_Alert", 60, stand_alert),
        ("Sit_Sofa", 120, sit_sofa), ("Sit_Desk", 60, sit_desk), ("Sit_Alert", 60, sit_alert),
        ("Lie_Sleep", 150, lie_sleep), ("Lie_Awake", 60, lie_awake),
    ]
    rig.animation_data_create()
    made = []
    for name, frames, fn in clips:
        act = bpy.data.actions.new("HU_" + name)
        act.use_fake_user = True
        rig.animation_data.action = act
        poser.prev = {}
        step = 2 if name == "Sit_Desk" else 4
        for f in range(0, frames + 1, step):
            poser.apply(fn((f % frames) / frames))
            poser.key(f)
        for fc in _fcurves(act):
            for kp in fc.keyframe_points:
                kp.interpolation = "LINEAR"
        made.append(act)
    rig.animation_data.action = None
    # one NLA track per clip, so the export contains only this rig's clips
    for act in made:
        tr = rig.animation_data.nla_tracks.new()
        tr.name = act.name
        tr.strips.new(act.name, 0, act)
        tr.mute = True
    for pb in rig.pose.bones:  # back to the rest pose
        pb.rotation_quaternion = Quaternion()
        pb.location = Vector()
    return made


# ---------------------------------------------------------------- build
def build():
    B = skeleton()
    W = Weigher(B)
    A = Assembler()

    # body
    body_me = evaluate_skin(build_body_graph())
    slot_fn = body_slot_fn(W.bone_t)
    body_vmap = A.add_mesh(body_me, slot_fn)
    bpy.data.meshes.remove(body_me)

    # head
    head_start = len(A.bm.verts)
    A.bm.verts.ensure_lookup_table()
    build_head(A.bm, A.add_face)
    A.bm.verts.ensure_lookup_table()
    head_verts = A.bm.verts[head_start:]

    # ears
    for sx in (1, -1):
        rot = Matrix.Rotation(-0.18 * sx, 3, "Y") @ Matrix.Rotation(0.12 * sx, 3, "Z")
        A.sphere(HC + Vector((0.074 * sx, 0.012, -0.006)), 1.0, lambda c: SI["Skin"], "head", segs=(20, 14),
                 scale=(0.0085, 0.0175, 0.031), rot=rot)

    # eyes: sclera / iris / pupil by angle from the front; lids are skin shells
    for sx, s in ((1, "L"), (-1, "R")):
        E, r = eye_centre(sx)

        def eye_slot(c):
            d = c.normalized()
            if d.y < -math.cos(math.radians(11)):
                return SI["Pupil"]
            if d.y < -math.cos(math.radians(27)):
                return SI["Iris"]
            return SI["Sclera"]

        A.sphere(E, r, eye_slot, "head", segs=(20, 24), rot=Matrix.Rotation(math.pi / 2, 3, "X"))
        rl = r + 0.0011
        A.sphere(E, rl, lambda c: SI["Skin"], f"lid_{s}", segs=(18, 12),
                 keep=lambda c: c.z > 0.3 * rl and c.y < 0.45 * rl)
        A.sphere(E, rl, lambda c: SI["Skin"], "head", segs=(18, 12),
                 keep=lambda c: c.z < -0.52 * rl and c.y < 0.45 * rl)
        B[f"lid_{s}"] = (E.copy(), E + Vector((0, -0.02, 0)), "head")

    # ---- surfaces that follow the head: hair styles, eyebrows, lips (smooth outlines)
    def lat(z):
        return math.asin(clamp(z / (0.112 if z >= 0 else 0.124), -0.999, 0.999))

    def head_normal(p):
        return Vector((p.x / 0.0755 ** 2, (p.y + 0.004) / 0.1 ** 2, p.z / 0.115 ** 2)).normalized()

    def emit(tmp, slot, bone):
        vm = {}
        for v in tmp.verts:
            nv = A.bm.verts.new(v.co)
            vm[v] = nv
            A.group[nv] = bone
        for f in tmp.faces:
            A.add_face([vm[v] for v in f.verts], SI[slot])
        tmp.free()

    def scalp(slot, zmin, thick, zmax=None, extra=None, NT=56, NP=22):
        """Hair cap between hairline zmin(th) and zmax(th) (default: crown)."""
        tmp = bmesh.new()
        grid = []
        for i in range(NT):
            th = 2 * math.pi * i / NT - math.pi
            p0, p1 = lat(zmin(th)), (lat(zmax(th)) if zmax else math.pi / 2)
            col = []
            for j in range(NP + 1):
                ph = lerp(p0, p1, j / NP)
                p = head_local(th, ph)
                o = thick(p, th) if callable(thick) else thick
                o *= smooth(0.0, 0.25, j / NP) * 0.75 + 0.25  # thin at the hairline
                col.append(tmp.verts.new(HC + p + head_normal(p) * o))
            grid.append(col)
        for i in range(NT):
            a_, b_ = grid[i], grid[(i + 1) % NT]
            for j in range(NP):
                try:
                    tmp.faces.new((a_[j], b_[j], b_[j + 1], a_[j + 1]))
                except ValueError:
                    pass
        if not zmax:
            bmesh.ops.remove_doubles(tmp, verts=[c[-1] for c in grid], dist=1e-5)
        bmesh.ops.recalc_face_normals(tmp, faces=tmp.faces[:])
        bmesh.ops.solidify(tmp, geom=tmp.faces[:], thickness=0.003)
        if extra:
            extra(tmp)
        emit(tmp, slot, "head")

    def ribbon(slot, curve, n, half_width, lift, bone="head"):
        """A strip following curve(u) -> (x, z) on the face, half_width(u) in z."""
        tmp = bmesh.new()
        rows = []
        for k in range(n + 1):
            u = k / n
            x, zc = curve(u)
            hw = half_width(u)
            row = []
            for z in (zc - hw, zc, zc + hw):
                ph = lat(z)
                cp = math.cos(ph)
                th = math.asin(clamp(x / (0.0755 * cp), -0.99, 0.99))
                for _ in range(3):  # refine so the point lands on x
                    q = head_local(th, ph)
                    th += (x - q.x) / max(0.02, 0.0755 * cp * math.cos(th))
                p = head_local(th, ph)
                row.append(tmp.verts.new(HC + p + head_normal(p) * lift + Vector((0, -lift, 0))))
            rows.append(row)
        for k in range(n):
            for m in range(2):
                tmp.faces.new((rows[k][m], rows[k + 1][m], rows[k + 1][m + 1], rows[k][m + 1]))
        emit(tmp, slot, bone)

    for sx in (1, -1):
        def brow(u, sx=sx):
            ax = lerp(0.012, 0.057, u)
            return sx * ax, 0.0262 + 0.0062 * math.sin(math.pi * min(1, u * 1.15)) - 0.004 * smooth(0.75, 1, u)
        ribbon("Brow", brow, 14, lambda u: lerp(0.0036, 0.0016, u) * (0.75 + 0.25 * smooth(0, 0.15, u)), 0.0012)
    # lips: upper and lower, following the mouth curve
    ribbon("Lips", lambda u: (lerp(-0.024, 0.024, u), -0.0598 + 0.0028 * (1 - (2 * u - 1) ** 2) * 0 - 0.0015 * abs(2 * u - 1)),
           16, lambda u: 0.0042 * (1 - (2 * u - 1) ** 2) ** 0.6 + 0.0004, 0.0008)
    ribbon("Lips", lambda u: (lerp(-0.022, 0.022, u), -0.0705 + 0.0018 * abs(2 * u - 1)),
           16, lambda u: 0.0048 * (1 - (2 * u - 1) ** 2) ** 0.6 + 0.0004, 0.0008)

    short_z = lambda th: (0.052 - 0.012 * smooth(0.25, 0.7, abs(th)) - 0.012 * smooth(0.9, 1.3, abs(th))
                          - 0.06 * smooth(1.8, 2.5, abs(th)))
    long_z = lambda th: 0.05 - 0.085 * smooth(0.45, 1.3, abs(th)) - 0.04 * smooth(1.6, 2.6, abs(th))
    messy_z = lambda th: 0.036 + 0.006 * math.sin(th * 9) - 0.02 * smooth(1.0, 1.5, abs(th)) - 0.06 * smooth(1.8, 2.5, abs(th))
    old_top = lambda th: lerp(0.06, 0.112, smooth(1.9, 2.7, abs(th)))

    def bun(tmp):
        bmesh.ops.create_uvsphere(tmp, u_segments=18, v_segments=12, radius=1.0,
                                  matrix=Matrix.Translation(HC + Vector((0, 0.105, 0.045))) @ Matrix.Diagonal((0.04, 0.034, 0.036, 1)))

    scalp("HairShort", short_z, 0.0065)
    scalp("HairLong", long_z, lambda p, th: 0.0085 + 0.006 * smooth(0.0, -0.08, p.z), extra=bun)
    scalp("HairMessy", messy_z, lambda p, th: 0.012 + 0.004 * math.sin(th * 13) * math.sin(p.z * 160))
    scalp("HairOld", lambda th: short_z(th) - 0.008, 0.0032, zmax=old_top)

    # electric racket in the right hand: handle runs through the fist, head forward
    tmp = bmesh.new()
    d = D_ARM[-1]
    wr = B["hand_R"][0]
    grip = wr + d * 0.06 + Vector((0.643 * -1, 0, -0.766)) * -0.0  # centre of the fist
    axis = Vector((0, -1, 0))
    bmesh.ops.create_cone(tmp, cap_ends=True, segments=16, radius1=0.016, radius2=0.014, depth=0.2,
                          matrix=Matrix.Translation(grip + axis * 0.04) @ Matrix.Rotation(math.pi / 2, 4, "X"))
    hc = grip + axis * (0.14 + 0.13)
    ring = bmesh.new()
    bmesh.ops.create_circle(ring, cap_ends=False, segments=48, radius=1.0)
    tm = bmesh.new()
    bmesh.ops.create_uvsphere(tm, u_segments=8, v_segments=6, radius=1)
    tm.free()
    # frame: torus-like ring made from a swept circle (cheap: thin cylinder segments)
    pts = [hc + Vector((0, 0.125 * math.sin(a), 0.1 * math.cos(a))) for a in (k * 2 * math.pi / 40 for k in range(40))]
    for k in range(40):
        p0, p1 = pts[k], pts[(k + 1) % 40]
        mid, dd = (p0 + p1) / 2, (p1 - p0)
        q = Vector((0, 0, 1)).rotation_difference(dd.normalized())
        bmesh.ops.create_cone(tmp, cap_ends=False, segments=8, radius1=0.007, radius2=0.007, depth=dd.length * 1.05,
                              matrix=Matrix.Translation(mid) @ q.to_matrix().to_4x4())
    bmesh.ops.create_cone(tmp, cap_ends=True, segments=10, radius1=0.009, radius2=0.012, depth=0.06,
                          matrix=Matrix.Translation(grip + axis * 0.155) @ Matrix.Rotation(math.pi / 2, 4, "X"))
    ring.free()
    vm = {}
    for v in tmp.verts:
        nv = A.bm.verts.new(v.co)
        vm[v] = nv
        A.group[nv] = "hand_R"
    for f in tmp.faces:
        A.add_face([vm[v] for v in f.verts], SI["RacketFrame"])
    tmp.free()
    net = bmesh.new()
    bmesh.ops.create_circle(net, cap_ends=True, segments=40, radius=1.0,
                            matrix=Matrix.Translation(hc) @ Matrix.Rotation(math.pi / 2, 4, "Y") @ Matrix.Diagonal((0.096, 0.121, 1, 1)))
    vm = {}
    for v in net.verts:
        nv = A.bm.verts.new(v.co)
        vm[v] = nv
        A.group[nv] = "hand_R"
    for f in net.faces:
        A.add_face([vm[v] for v in f.verts], SI["RacketNet"])
    net.free()

    bm = A.bm
    bm.normal_update()
    bm.verts.ensure_lookup_table()

    # ---- sculpt detail + shape-key deltas, per vertex
    rigid = A.group
    basis, fem, hev = [], [], []
    for v in bm.verts:
        if v in rigid:
            basis.append(v.co.copy())
            fem.append(Vector())
            hev.append(Vector())
            continue
        p, n = v.co.copy(), v.normal.copy()
        basis.append(p + sculpt_offset(p, n, W))
        fem.append(sculpt_offset(p, n, W, female=1.0))
        hev.append(sculpt_offset(p, n, W, heavy=1.0))
    # rigid head parts follow the female jaw/heavy cheeks loosely: leave them
    for v, p in zip(bm.verts, basis):
        v.co = p

    # UVs: box projection in metres
    uvl = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax = max(range(3), key=lambda i: abs(n[i]))
        for lp in f.loops:
            c = lp.vert.co
            lp[uvl].uv = (c.y, c.z) if ax == 0 else ((c.x, c.z) if ax == 1 else (c.x, c.y))

    me = bpy.data.meshes.new("HU_Human")
    bm.to_mesh(me)
    vert_index = {v: v.index for v in bm.verts}
    rigid_idx = {vert_index[v]: b for v, b in rigid.items()}
    bm.free()
    for p in me.polygons:
        p.use_smooth = True

    body = bpy.data.objects.new("Human", me)
    bpy.context.scene.collection.objects.link(body)
    for name in SLOTS:
        body.data.materials.append(make_material(name))

    # vertex groups
    groups = {}
    for bn in B:
        if bn != "root":
            groups[bn] = body.vertex_groups.new(name=bn)
    for v in me.vertices:
        if v.index in rigid_idx:
            groups[rigid_idx[v.index]].add([v.index], 1.0, "REPLACE")
            continue
        w, _, _ = W.weights(v.co)
        for bn, x in w.items():
            if x > 0.001:
                groups[bn].add([v.index], x, "ADD")

    # shape keys
    body.shape_key_add(name="Basis", from_mix=False)
    for name, deltas in (("Female", fem), ("Heavy", hev)):
        sk = body.shape_key_add(name=name, from_mix=False)
        for i, dv in enumerate(deltas):
            sk.data[i].co = me.vertices[i].co + dv

    rig = make_armature(B)
    body.parent = rig
    mod = body.modifiers.new("Armature", "ARMATURE")
    mod.object = rig
    return rig, body


def make_material(name):
    m = bpy.data.materials.get("HU_" + name) or bpy.data.materials.new("HU_" + name)
    m.use_nodes = True
    col = {
        "Skin": (0.62, 0.42, 0.32), "Lips": (0.55, 0.3, 0.28), "Brow": (0.08, 0.06, 0.05),
        "Sclera": (0.92, 0.9, 0.88), "Iris": (0.25, 0.15, 0.08), "Pupil": (0.01, 0.01, 0.01),
        "RacketFrame": (0.95, 0.75, 0.1), "RacketNet": (0.6, 0.6, 0.62),
    }.get(name, (0.3, 0.35, 0.45) if not name.startswith("Hair") else (0.05, 0.04, 0.035))
    if name in ("Forearm", "Shin", "Feet", "SleeveLong", "ThighLower"):
        col = (0.62, 0.42, 0.32)
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*col, 1)
    b.inputs["Roughness"].default_value = 0.5
    m.name = "HU_" + name
    return m


def setup_preview(sc, rig):
    cam_data = bpy.data.cameras.new("HU_Cam")
    cam_data.lens = 50
    cam = bpy.data.objects.new("HU_Cam", cam_data)
    sc.collection.objects.link(cam)
    sc.camera = cam
    for name, loc, energy in (("HU_Key", (2, -3, 2.5), 300), ("HU_Fill", (-3, -2, 1.5), 120), ("HU_Rim", (0, 3, 2.5), 200)):
        ld = bpy.data.lights.new(name, "AREA")
        ld.energy = energy
        ld.size = 2
        lo = bpy.data.objects.new(name, ld)
        lo.location = loc
        lo.rotation_euler = (Vector((0, 0, 1)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        sc.collection.objects.link(lo)
    world = bpy.data.worlds.get("HU_World") or bpy.data.worlds.new("HU_World")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.2, 0.21, 0.23, 1)
    sc.world = world
    sc.render.engine = "BLENDER_EEVEE"
    sc.render.resolution_x, sc.render.resolution_y = 900, 1100
    sc.view_settings.view_transform = "AgX"
    return cam


def look(cam, loc, target, lens=50):
    cam.data.lens = lens
    cam.location = loc
    cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()


def export_glb(rig, body):
    os.makedirs(os.path.dirname(GLB_PATH), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    body.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.export_scene.gltf(
        filepath=GLB_PATH, export_format="GLB", use_selection=True, use_active_scene=True,
        export_animations=True, export_animation_mode="NLA_TRACKS", export_force_sampling=True,
        export_skins=True, export_morph=True, export_morph_normal=True, export_yup=True,
        export_apply=False, export_texcoords=True, export_normals=True, export_materials="EXPORT",
    )


def main():
    sc = fresh_scene()
    rig, body = build()
    clips = build_clips(rig)
    export_glb(rig, body)
    for pb in rig.pose.bones:  # the exporter leaves the last sampled pose behind
        pb.rotation_quaternion = Quaternion()
        pb.location = Vector()
    cam = setup_preview(sc, rig)
    look(cam, (0.9, -3.4, 1.1), (0, 0, 0.95), 42)
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_PATH)
    tris = sum(len(p.vertices) - 2 for p in body.data.polygons)
    return {"verts": len(body.data.vertices), "tris": tris, "clips": [a.name for a in clips],
            "glb_kb": round(os.path.getsize(GLB_PATH) / 1024, 1)}


if __name__ == "__main__":
    RESULT = main()
