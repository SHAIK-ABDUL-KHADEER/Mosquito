"""
Builds the house for Mosquito in Blender and exports public/models/house.glb.

Run inside Blender:
    exec(open(r"C:/Users/sak78/Desktop/Mosquito/blender/build_house.py").read())

Conventions
- 1 Blender unit = 1 metre (the game scales by 100 to centimetres).
- Plan is centred on the origin: x ∈ [-5, 5] (west → east), y ∈ [-4.2, 4.2]
  (south → north), floor at z = 0, ceiling at z = 2.7.
- Object names are "<Thing>_<n>"; the game shows "<Thing>" as the surface
  name (e.g. "Sofa", "Curtain"). Material names ("M_...") pick game materials.
- UVs are world-space box projections in metres, so tiling textures keep a
  constant real-world scale. Objects tagged uv="local" map 0..1 instead.
- Empties carry game data as custom properties (exported as glTF extras):
  Light_*  : light, color, power, shadow, on, flicker
  Spawn_*  : player spawn points
  Nest_*   : where mosquitoes bank blood (standing water)
  Human_*  : spots humans use (Phase 4)
  Room_*   : room volumes (sx, sy, sz) for HUD labels
"""
import math
import os
import bmesh
import bpy
from mathutils import Matrix, Vector

PROJECT = r"C:/Users/sak78/Desktop/Mosquito"
GLB_PATH = os.path.join(PROJECT, "public", "models", "house.glb")
BLEND_PATH = os.path.join(PROJECT, "blender", "house.blend")
H = 2.7  # wall height
EXT = 0.2  # exterior wall thickness
INT = 0.12  # interior wall thickness
XMIN, XMAX, YMIN, YMAX = -5.0, 5.0, -4.2, 4.2

# ---------------------------------------------------------------- scene / naming
_names = {}
COLL = None


def uname(base):
    n = _names.get(base, 0) + 1
    _names[base] = n
    return f"{base}_{n}"


def fresh_scene():
    global COLL
    sc = bpy.data.scenes.get("House")
    if sc:
        for ob in list(sc.objects):
            bpy.data.objects.remove(ob, do_unlink=True)
        bpy.data.scenes.remove(sc)
    for blk in (bpy.data.meshes, bpy.data.cameras, bpy.data.lights):
        for d in list(blk):
            if d.users == 0 and d.name.startswith(("H_", "HCam", "HLight")):
                blk.remove(d)
    sc = bpy.data.scenes.new("House")
    sc.unit_settings.system = "METRIC"
    bpy.context.window.scene = sc
    COLL = sc.collection
    _names.clear()
    return sc


# ---------------------------------------------------------------- materials
MAT_SPEC = {
    # name: (base colour, roughness, metallic, extra)
    "M_Plaster": ((0.78, 0.75, 0.70), 0.9, 0),
    "M_PlasterAccent": ((0.27, 0.36, 0.38), 0.9, 0),
    "M_PlasterBed": ((0.62, 0.64, 0.68), 0.9, 0),
    "M_Ceiling": ((0.86, 0.85, 0.82), 0.95, 0),
    "M_WoodFloor": ((0.45, 0.29, 0.17), 0.5, 0),
    "M_TileFloor": ((0.55, 0.55, 0.53), 0.4, 0),
    "M_TileBath": ((0.82, 0.86, 0.87), 0.2, 0),
    "M_TileKitchen": ((0.85, 0.84, 0.80), 0.25, 0),
    "M_Trim": ((0.9, 0.89, 0.86), 0.45, 0),
    "M_Oak": ((0.58, 0.41, 0.26), 0.55, 0),
    "M_Walnut": ((0.33, 0.21, 0.14), 0.5, 0),
    "M_WhiteLacquer": ((0.88, 0.88, 0.86), 0.3, 0),
    "M_Cabinet": ((0.35, 0.42, 0.40), 0.45, 0),
    "M_Countertop": ((0.86, 0.85, 0.83), 0.2, 0),
    "M_FabricSofa": ((0.30, 0.33, 0.38), 0.95, 0),
    "M_FabricChair": ((0.62, 0.47, 0.30), 0.95, 0),
    "M_FabricDuvet": ((0.55, 0.60, 0.68), 0.97, 0),
    "M_FabricSheet": ((0.9, 0.89, 0.86), 0.97, 0),
    "M_FabricPillow": ((0.86, 0.80, 0.70), 0.97, 0),
    "M_FabricCurtain": ((0.18, 0.31, 0.32), 0.97, 0),
    "M_FabricTowel": ((0.75, 0.55, 0.48), 1.0, 0),
    "M_RugLiving": ((0.45, 0.20, 0.17), 1.0, 0),
    "M_RugBed": ((0.70, 0.66, 0.58), 1.0, 0),
    "M_Doormat": ((0.30, 0.24, 0.18), 1.0, 0),
    "M_Steel": ((0.75, 0.75, 0.76), 0.25, 1),
    "M_BlackMetal": ((0.05, 0.05, 0.055), 0.4, 0.8),
    "M_Brass": ((0.80, 0.62, 0.35), 0.3, 1),
    "M_Glass": ((0.85, 0.9, 0.95), 0.05, 0),
    "M_Mirror": ((0.9, 0.92, 0.95), 0.02, 1),
    "M_Ceramic": ((0.95, 0.95, 0.94), 0.12, 0),
    "M_Appliance": ((0.88, 0.89, 0.9), 0.3, 0.3),
    "M_BlackGlass": ((0.02, 0.02, 0.025), 0.08, 0),
    "M_ScreenTV": ((0.02, 0.03, 0.05), 0.1, 0),
    "M_ScreenLaptop": ((0.05, 0.08, 0.15), 0.1, 0),
    "M_Plastic": ((0.12, 0.12, 0.13), 0.5, 0),
    "M_PlasticWhite": ((0.9, 0.9, 0.9), 0.4, 0),
    "M_Leaf": ((0.12, 0.30, 0.10), 0.6, 0),
    "M_Pot": ((0.55, 0.30, 0.20), 0.8, 0),
    "M_Soil": ((0.12, 0.08, 0.05), 1.0, 0),
    "M_Water": ((0.05, 0.07, 0.06), 0.02, 0),
    "M_Lampshade": ((0.95, 0.88, 0.75), 1.0, 0),
    "M_Bulb": ((1.0, 0.95, 0.85), 0.2, 0),
    "M_Paper": ((0.92, 0.9, 0.85), 0.9, 0),
    "M_Art1": ((0.7, 0.4, 0.3), 0.6, 0),
    "M_Art2": ((0.3, 0.4, 0.6), 0.6, 0),
    "M_Art3": ((0.5, 0.6, 0.4), 0.6, 0),
    "M_Fruit_Orange": ((0.9, 0.42, 0.05), 0.5, 0),
    "M_Fruit_Apple": ((0.6, 0.06, 0.06), 0.35, 0),
    "M_Fruit_Banana": ((0.9, 0.78, 0.2), 0.5, 0),
    "M_Book_Red": ((0.5, 0.1, 0.1), 0.7, 0),
    "M_Book_Blue": ((0.12, 0.2, 0.4), 0.7, 0),
    "M_Book_Green": ((0.15, 0.32, 0.2), 0.7, 0),
    "M_Book_Cream": ((0.85, 0.8, 0.68), 0.7, 0),
    "M_Book_Black": ((0.06, 0.06, 0.06), 0.7, 0),
    "M_Shoe": ((0.2, 0.15, 0.12), 0.6, 0),
    "M_Coat": ((0.25, 0.27, 0.22), 0.95, 0),
}


def MAT(name):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    col, rough, metal = MAT_SPEC[name]
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*col, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if name in ("M_Glass", "M_Water"):
        b.inputs["Alpha"].default_value = 0.25 if name == "M_Glass" else 0.85
        m.surface_render_method = "BLENDED"
    if name in ("M_Bulb", "M_ScreenTV", "M_ScreenLaptop", "M_Lampshade"):
        b.inputs["Emission Color"].default_value = (*col, 1)
        b.inputs["Emission Strength"].default_value = {"M_Bulb": 8, "M_ScreenTV": 1.5, "M_ScreenLaptop": 1.2, "M_Lampshade": 0.6}[name]
    return m


# ---------------------------------------------------------------- primitives
def _obj(name, bm, mat, loc, rot, bevel, smooth, uv, segs=2):
    me = bpy.data.meshes.new("H_" + name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(uname(name), me)
    ob.location = loc
    ob.rotation_euler = rot
    COLL.objects.link(ob)
    me.materials.append(MAT(mat))
    if smooth:
        me.shade_smooth()
    if bevel > 0:
        mod = ob.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel
        mod.segments = segs
        mod.limit_method = "ANGLE"
    ob["uv"] = uv
    return ob


def box(name, size, loc, mat, rot=(0, 0, 0), bevel=0.0, smooth=False, uv="world", segs=2):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Diagonal((*size, 1)))
    return _obj(name, bm, mat, loc, rot, bevel, smooth, uv, segs)


def cyl(name, r, h, loc, mat, rot=(0, 0, 0), r2=None, segs=24, caps=True, bevel=0.0, smooth=True, uv="world", scale=(1, 1, 1)):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=caps, cap_tris=False, segments=segs, radius1=r, radius2=r if r2 is None else r2,
                          depth=h, matrix=Matrix.Diagonal((*scale, 1)))
    ob = _obj(name, bm, mat, loc, rot, bevel, smooth, uv)
    if not caps:
        shell(ob, 0.004)
    if smooth:
        # keep caps flat-looking: mark only the side smooth
        for p in ob.data.polygons:
            p.use_smooth = abs(p.normal.z) < 0.9
    return ob


def sphere(name, r, loc, mat, scale=(1, 1, 1), rot=(0, 0, 0), segs=(24, 14), uv="world"):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs[0], v_segments=segs[1], radius=r, matrix=Matrix.Diagonal((*scale, 1)), calc_uvs=True)
    return _obj(name, bm, mat, loc, rot, 0, True, uv)


def hemisphere(name, r, loc, mat, scale=(1, 1, 1), flip=False):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=12, radius=r, matrix=Matrix.Diagonal((*scale, 1)))
    cut = [v for v in bm.verts if (v.co.z > 1e-4 if flip else v.co.z < -1e-4)]
    bmesh.ops.delete(bm, geom=cut, context="VERTS")
    ob = _obj(name, bm, mat, loc, (0, 0, 0), 0, True, "world")
    shell(ob, 0.004)
    return ob


def shell(ob, t):
    """Give open meshes (bowls, cups, shades) real wall thickness so both sides render and collide."""
    mod = ob.modifiers.new("Solidify", "SOLIDIFY")
    mod.thickness = t
    mod.offset = -1
    mod.use_even_offset = True


def wave_panel(name, w, h, loc, mat, rot, amp=0.03, freq=18.0):
    """Curtain-like vertical panel in local XZ, waving in Y."""
    bm = bmesh.new()
    nx, nz = 48, 6
    verts = []
    for j in range(nz + 1):
        row = []
        for i in range(nx + 1):
            x = -w / 2 + w * i / nx
            z = -h / 2 + h * j / nz
            y = math.sin(x * freq) * amp + math.sin(x * 5.3 + z) * amp * 0.4
            row.append(bm.verts.new((x, y, z)))
        verts.append(row)
    for j in range(nz):
        for i in range(nx):
            bm.faces.new((verts[j][i], verts[j][i + 1], verts[j + 1][i + 1], verts[j + 1][i]))
    return _obj(name, bm, mat, loc, rot, 0, True, "world")


def empty(name, loc, **props):
    ob = bpy.data.objects.new(uname(name), None)
    ob.location = loc
    ob.empty_display_type = "SPHERE"
    ob.empty_display_size = 0.1
    for k, v in props.items():
        ob[k] = v
    COLL.objects.link(ob)
    return ob


class Frame:
    """Local placement: (lx, ly, lz) in a frame rotated by `ang` around z at (cx, cy)."""

    def __init__(self, cx, cy, ang=0.0, z=0.0):
        self.c, self.a, self.z = Vector((cx, cy, z)), ang, z

    def p(self, lx, ly, lz):
        ca, sa = math.cos(self.a), math.sin(self.a)
        return (self.c.x + lx * ca - ly * sa, self.c.y + lx * sa + ly * ca, self.z + lz)

    def r(self, rx=0.0, ry=0.0, rz=0.0):
        return (rx, ry, rz + self.a)

    def box(self, name, size, l, mat, rot=(0, 0, 0), **kw):
        return box(name, size, self.p(*l), mat, self.r(*rot), **kw)

    def cyl(self, name, r, h, l, mat, rot=(0, 0, 0), **kw):
        return cyl(name, r, h, self.p(*l), mat, self.r(*rot), **kw)

    def sphere(self, name, r, l, mat, **kw):
        return sphere(name, r, self.p(*l), mat, **kw)


# ---------------------------------------------------------------- walls, doors, windows
def wall(name, a, b, thick, mat, openings=(), skirting_sides=(1, -1)):
    """Axis-aligned wall from a to b (xy). openings: (s0, s1, zb, zt) along the wall axis."""
    horizontal = abs(a[1] - b[1]) < 1e-6
    s_min, s_max = (min(a[0], b[0]), max(a[0], b[0])) if horizontal else (min(a[1], b[1]), max(a[1], b[1]))
    fixed = a[1] if horizontal else a[0]

    def piece(s0, s1, z0, z1):
        if s1 - s0 < 1e-4 or z1 - z0 < 1e-4:
            return
        L, cs = s1 - s0, (s0 + s1) / 2
        size = (L, thick, z1 - z0) if horizontal else (thick, L, z1 - z0)
        loc = (cs, fixed, (z0 + z1) / 2) if horizontal else (fixed, cs, (z0 + z1) / 2)
        box(name, size, loc, mat)
        if z0 < 1e-4:
            for side in skirting_sides:
                off = side * (thick / 2 + 0.008)
                ssize = (L, 0.016, 0.09) if horizontal else (0.016, L, 0.09)
                sloc = (cs, fixed + off, 0.045) if horizontal else (fixed + off, cs, 0.045)
                box("Skirting", ssize, sloc, "M_Trim")

    cur = s_min
    for s0, s1, zb, zt in sorted(openings):
        piece(cur, s0, 0, H)
        piece(s0, s1, 0, zb)
        piece(s0, s1, zt, H)
        cur = s1
    piece(cur, s_max, 0, H)


def door_opening(wall_y, x0, x1, thick, swing=1, angle=75, leaf=True, closed=False):
    """Door casing + leaf for an opening in a horizontal wall at y = wall_y."""
    top = 2.08
    depth = thick + 0.03
    for x in (x0 + 0.025, x1 - 0.025):
        box("DoorFrame", (0.05, depth, top), (x, wall_y, top / 2), "M_Trim")
    box("DoorFrame", (x1 - x0, depth, 0.05), ((x0 + x1) / 2, wall_y, top + 0.025), "M_Trim")
    # casings on both faces
    for side in (1, -1):
        y = wall_y + side * (thick / 2 + 0.01)
        for x in (x0 - 0.03, x1 + 0.03):
            box("DoorCasing", (0.07, 0.02, top + 0.07), (x, y, (top + 0.07) / 2), "M_Trim")
        box("DoorCasing", (x1 - x0 + 0.13, 0.02, 0.07), ((x0 + x1) / 2, y, top + 0.07), "M_Trim")
    if not leaf:
        return
    w = x1 - x0 - 0.1
    hinge = Vector((x0 + 0.05, wall_y + swing * (thick / 2 if not closed else 0), 0))
    ang = 0.0 if closed else math.radians(angle) * swing
    cx = hinge.x + math.cos(ang) * w / 2
    cy = hinge.y + math.sin(ang) * w / 2
    box("Door", (w, 0.04, top - 0.02), (cx, cy, (top - 0.02) / 2 + 0.005), "M_WhiteLacquer", rot=(0, 0, ang), bevel=0.004)
    # lever handles on both sides
    hx = hinge.x + math.cos(ang) * (w - 0.07)
    hy = hinge.y + math.sin(ang) * (w - 0.07)
    nx, ny = -math.sin(ang), math.cos(ang)
    for s in (1, -1):
        cyl("DoorHandle", 0.009, 0.06, (hx + nx * s * 0.045, hy + ny * s * 0.045, 1.0), "M_Brass", rot=(math.pi / 2, 0, ang))
        box("DoorHandle", (0.12, 0.016, 0.016), (hx + nx * s * 0.075 - math.cos(ang) * 0.05, hy + ny * s * 0.075 - math.sin(ang) * 0.05, 1.0), "M_Brass", rot=(0, 0, ang), bevel=0.004)


def window(axis, fixed, s0, s1, zb, zt, thick, inner_side, curtains=True):
    """Frame, mullions, glass and sill for an opening. axis='x' means the wall runs along x."""
    sc, zc, L, Hh = (s0 + s1) / 2, (zb + zt) / 2, s1 - s0, zt - zb

    def at(s, off, z):
        return (s, fixed + off, z) if axis == "x" else (fixed + off, s, z)

    def sz(ls, lt, lz):
        return (ls, lt, lz) if axis == "x" else (lt, ls, lz)

    fw = 0.05
    box("WindowFrame", sz(L, thick, fw), at(sc, 0, zt - fw / 2), "M_Trim")
    box("WindowFrame", sz(L, thick, fw), at(sc, 0, zb + fw / 2), "M_Trim")
    box("WindowFrame", sz(fw, thick, Hh), at(s0 + fw / 2, 0, zc), "M_Trim")
    box("WindowFrame", sz(fw, thick, Hh), at(s1 - fw / 2, 0, zc), "M_Trim")
    n = max(1, round(L / 0.8))
    for k in range(1, n):
        box("WindowFrame", sz(0.04, 0.07, Hh), at(s0 + L * k / n, 0, zc), "M_Trim")
    box("Window", sz(L - 0.06, 0.008, Hh - 0.06), at(sc, -inner_side * 0.02, zc), "M_Glass")
    box("Sill", sz(L + 0.12, 0.2, 0.03), at(sc, inner_side * (thick / 2 + 0.02), zb - 0.015), "M_Trim", bevel=0.005)
    if curtains:
        off = inner_side * (thick / 2 + 0.09)
        ch = zt + 0.15
        rot = (0, 0, 0) if axis == "x" else (0, 0, math.pi / 2)
        for s in (s0 - 0.12, s1 + 0.12):
            wave_panel("Curtain", 0.55, ch - 0.06, at(s, off, (ch - 0.06) / 2 + 0.03), "M_FabricCurtain", rot)
        cyl("CurtainRod", 0.012, L + 0.9, at(sc, off, ch + 0.02), "M_Brass", rot=(0, math.pi / 2, 0) if axis == "x" else (math.pi / 2, 0, 0))


# ---------------------------------------------------------------- shell
def build_shell():
    # base slab + room floors
    box("Slab", (XMAX - XMIN + 2 * EXT, YMAX - YMIN + 2 * EXT, 0.1), (0, 0, -0.055), "M_TileFloor")
    floors = [
        ("FloorLiving", -5.0, 0.6, -4.2, 0.4, "M_WoodFloor"),
        ("FloorKitchen", 0.6, 5.0, -4.2, 0.4, "M_TileFloor"),
        ("FloorBedroom", -5.0, -0.4, 0.4, 4.2, "M_WoodFloor"),
        ("FloorBathroom", -0.4, 2.0, 0.4, 4.2, "M_TileBath"),
        ("FloorEntry", 2.0, 5.0, 0.4, 4.2, "M_WoodFloor"),
    ]
    for n, x0, x1, y0, y1, m in floors:
        box(n.replace("Floor", "Floor_") .split("_")[0], (x1 - x0, y1 - y0, 0.01), ((x0 + x1) / 2, (y0 + y1) / 2, -0.005), m)
    box("Ceiling", (XMAX - XMIN + 2 * EXT, YMAX - YMIN + 2 * EXT, 0.12), (0, 0, H + 0.06), "M_Ceiling")
    # cornice along the ceiling of the main rooms
    # exterior walls (openings in metres along the wall axis)
    box_ext = lambda: None  # noqa: E731 (readability marker)
    wall("Wall", (XMIN - EXT, YMIN - EXT / 2), (XMAX + EXT, YMIN - EXT / 2), EXT, "M_Plaster",
         openings=[(-4.2, -1.8, 0.9, 2.3), (2.2, 3.6, 1.1, 2.2)], skirting_sides=(1,))
    wall("Wall", (XMIN - EXT, YMAX + EXT / 2), (XMAX + EXT, YMAX + EXT / 2), EXT, "M_Plaster",
         openings=[(0.3, 1.1, 1.7, 2.3), (3.0, 4.0, 0.0, 2.1)], skirting_sides=(-1,))
    wall("Wall", (XMIN - EXT / 2, YMIN), (XMIN - EXT / 2, YMAX), EXT, "M_Plaster",
         openings=[(-3.2, -1.4, 0.9, 2.3), (1.4, 3.0, 0.9, 2.3)], skirting_sides=(1,))
    wall("Wall", (XMAX + EXT / 2, YMIN), (XMAX + EXT / 2, YMAX), EXT, "M_Plaster", skirting_sides=(-1,))
    # interior walls
    wall("Wall", (XMIN, 0.4), (XMAX, 0.4), INT, "M_Plaster",
         openings=[(-1.6, -0.7, 0, 2.1), (0.2, 1.0, 0, 2.1), (2.6, 3.5, 0, 2.1)])
    wall("Wall", (-0.4, 0.4 + INT / 2), (-0.4, YMAX), INT, "M_Plaster")
    wall("Wall", (2.0, 0.4 + INT / 2), (2.0, YMAX), INT, "M_Plaster")
    wall("Wall", (0.6, -1.0), (0.6, 0.4 - INT / 2), INT, "M_Plaster")

    # doors: bedroom & bathroom swing into their rooms (+y), entry door into the hall
    door_opening(0.4, -1.6, -0.7, INT, swing=1, angle=80)
    door_opening(0.4, 0.2, 1.0, INT, swing=1, angle=70)
    door_opening(0.4, 2.6, 3.5, INT, swing=1, angle=85)
    door_opening(YMAX + EXT / 2, 3.0, 4.0, EXT, closed=True)

    # windows
    window("x", YMIN - EXT / 2, -4.2, -1.8, 0.9, 2.3, EXT, inner_side=1)
    window("x", YMIN - EXT / 2, 2.2, 3.6, 1.1, 2.2, EXT, inner_side=1, curtains=False)
    window("y", XMIN - EXT / 2, -3.2, -1.4, 0.9, 2.3, EXT, inner_side=1)
    window("y", XMIN - EXT / 2, 1.4, 3.0, 0.9, 2.3, EXT, inner_side=1)
    window("x", YMAX + EXT / 2, 0.3, 1.1, 1.7, 2.3, EXT, inner_side=-1, curtains=False)

    # accent / tile finishes (thin panels over the plaster)
    box("AccentWall", (2.6, 0.01, H - 0.1), (-3.3, 0.4 - INT / 2 - 0.006, H / 2 + 0.05), "M_PlasterAccent")
    box("BedroomWall", (4.6, 0.01, H - 0.1), (-2.7, YMAX - 0.006, H / 2 + 0.05), "M_PlasterBed")
    # bathroom wainscot tiles up to 1.2 m
    t = 1.2
    box("Tiles", (2.4 - INT / 2, 0.012, t), (0.8 + INT / 4, YMAX - 0.007, t / 2 + 0.002), "M_TileBath")
    box("Tiles", (0.012, 3.8 - INT / 2 - 0.05, t), (-0.4 + INT / 2 + 0.007, 2.33, t / 2 + 0.002), "M_TileBath")
    box("Tiles", (0.012, 3.8 - INT / 2 - 0.05, t), (2.0 - INT / 2 - 0.007, 2.33, t / 2 + 0.002), "M_TileBath")
    # light switches by the doors
    for x, y in ((-1.75, 0.4 + INT / 2 + 0.01), (0.05, 0.4 + INT / 2 + 0.01), (2.45, 0.4 - INT / 2 - 0.01), (-0.55, 0.4 - INT / 2 - 0.01)):
        box("LightSwitch", (0.08, 0.012, 0.12), (x, y, 1.2), "M_PlasticWhite", bevel=0.004)


# ---------------------------------------------------------------- furniture
def lamp_shade_light(name_prefix, base, shade_r1, shade_r2, shade_h, power, on, shadow, color="#ffb36b"):
    cyl("Lampshade", shade_r1, shade_h, base, "M_Lampshade", r2=shade_r2, caps=False, segs=36)
    sphere("Bulb", 0.03, (base[0], base[1], base[2] - 0.02), "M_Bulb")
    empty("Light_" + name_prefix, (base[0], base[1], base[2] - 0.03), light="point", color=color, power=power, on=int(on), shadow=int(shadow))


def ceiling_light(room, x, y, on=False, pendant=False, color="#fff1dc", power=1.0):
    if pendant:
        cyl("PendantCord", 0.004, 0.6, (x, y, H - 0.3), "M_BlackMetal")
        cyl("Pendant", 0.05, 0.22, (x, y, H - 0.68), "M_BlackMetal", r2=0.2, caps=False, segs=32)
        sphere("Bulb", 0.035, (x, y, H - 0.74), "M_Bulb")
        empty("Light_" + room, (x, y, H - 0.78), light="point", color=color, power=power, on=int(on), shadow=0)
    else:
        cyl("CeilingRose", 0.08, 0.02, (x, y, H - 0.01), "M_PlasticWhite")
        hemisphere("CeilingLight", 0.16, (x, y, H - 0.02), "M_PlasticWhite", scale=(1, 1, 0.45), flip=True)
        empty("Light_" + room, (x, y, H - 0.12), light="point", color=color, power=power, on=int(on), shadow=0)


def books(x0, x1, y, z, depth_axis="y", rng_seed=1):
    import random
    rnd = random.Random(rng_seed)
    mats = ["M_Book_Red", "M_Book_Blue", "M_Book_Green", "M_Book_Cream", "M_Book_Black"]
    x = x0
    while x < x1 - 0.03:
        w = rnd.uniform(0.02, 0.045)
        h = rnd.uniform(0.18, 0.28)
        d = rnd.uniform(0.15, 0.2)
        tilt = rnd.uniform(-0.12, 0.12) if rnd.random() < 0.15 else 0
        if depth_axis == "y":
            box("Book", (w, d, h), (x + w / 2, y, z + h / 2), rnd.choice(mats), rot=(0, tilt, 0), bevel=0.002)
        else:
            box("Book", (d, w, h), (y, x + w / 2, z + h / 2), rnd.choice(mats), rot=(tilt, 0, 0), bevel=0.002)
        x += w + 0.002


def plant(x, y, scale=1.0, seed=3):
    import random
    rnd = random.Random(seed)
    s = scale
    cyl("PlantPot", 0.2 * s, 0.42 * s, (x, y, 0.21 * s), "M_Pot", r2=0.16 * s, segs=32)
    cyl("Soil", 0.185 * s, 0.01, (x, y, 0.4 * s), "M_Soil")
    for i in range(14):
        a = rnd.uniform(0, 2 * math.pi)
        tilt = rnd.uniform(0.3, 1.0)
        L = rnd.uniform(0.35, 0.6) * s
        cx = x + math.cos(a) * math.sin(tilt) * L * 0.5
        cy = y + math.sin(a) * math.sin(tilt) * L * 0.5
        cz = 0.42 * s + math.cos(tilt) * L * 0.5 + 0.05
        cyl("PlantStem", 0.006, L, (cx, cy, cz), "M_Leaf", rot=(tilt * math.cos(a + math.pi / 2), tilt * math.sin(a + math.pi / 2) * -1, 0), segs=6)
        tip_x = x + math.cos(a) * math.sin(tilt) * L
        tip_y = y + math.sin(a) * math.sin(tilt) * L
        tip_z = 0.42 * s + math.cos(tilt) * L + 0.05
        sphere("Leaf", 0.12 * s, (tip_x, tip_y, tip_z), "M_Leaf", scale=(1.0, 0.42, 0.06), rot=(rnd.uniform(-0.5, 0.5), rnd.uniform(-0.4, 0.4), a))


def chair(cx, cy, ang, mat="M_Oak"):
    f = Frame(cx, cy, ang)
    f.box("Chair", (0.44, 0.42, 0.035), (0, 0, 0.46), mat, bevel=0.01)
    f.box("Chair", (0.42, 0.03, 0.42), (0, 0.2, 0.7), mat, rot=(0.12, 0, 0), bevel=0.01)
    for lx, ly in ((-0.19, -0.18), (0.19, -0.18), (-0.19, 0.18), (0.19, 0.18)):
        f.box("ChairLeg", (0.03, 0.03, 0.45), (lx, ly, 0.225), mat)


def build_living():
    # rug + sofa facing north toward the TV
    box("Rug", (2.6, 1.8, 0.012), (-3.4, -2.0, 0.006), "M_RugLiving", uv="local", bevel=0.004)
    f = Frame(-3.4, -2.9, math.pi)  # sofa local front = -y → faces +y after rotation
    f.box("Sofa", (2.2, 0.9, 0.24), (0, 0, 0.2), "M_FabricSofa", bevel=0.03)
    for i in (-1, 0, 1):
        f.box("SofaCushion", (0.7, 0.66, 0.16), (i * 0.71, -0.08, 0.4), "M_FabricSofa", bevel=0.05, smooth=True, segs=3)
        f.box("SofaCushion", (0.7, 0.2, 0.46), (i * 0.71, 0.32, 0.6), "M_FabricSofa", rot=(-0.12, 0, 0), bevel=0.06, smooth=True, segs=3)
    for s in (-1, 1):
        f.box("SofaArm", (0.18, 0.9, 0.6), (s * 1.02, 0, 0.32), "M_FabricSofa", bevel=0.05, smooth=True, segs=3)
    for lx, ly in ((-1.0, -0.38), (1.0, -0.38), (-1.0, 0.38), (1.0, 0.38)):
        f.cyl("SofaLeg", 0.02, 0.08, (lx, ly, 0.04), "M_Walnut", r2=0.015)
    f.box("Cushion", (0.42, 0.13, 0.42), (-0.7, 0.12, 0.62), "M_FabricPillow", rot=(-0.3, 0, 0.25), bevel=0.05, smooth=True, segs=3)
    f.box("Cushion", (0.42, 0.13, 0.42), (0.72, 0.12, 0.62), "M_FabricChair", rot=(-0.3, 0, -0.2), bevel=0.05, smooth=True, segs=3)
    empty("Human_Sofa", f.p(0, -0.1, 0.45), facing=math.degrees(f.a))

    # coffee table
    box("CoffeeTable", (1.1, 0.6, 0.04), (-3.4, -1.8, 0.42), "M_Walnut", bevel=0.01)
    box("CoffeeTable", (1.0, 0.5, 0.02), (-3.4, -1.8, 0.12), "M_Walnut")
    for x, y in ((-3.92, -2.07), (-2.88, -2.07), (-3.92, -1.53), (-2.88, -1.53)):
        box("TableLeg", (0.04, 0.04, 0.4), (x, y, 0.2), "M_Walnut")
    cyl("Mug", 0.04, 0.09, (-3.1, -1.7, 0.485), "M_Ceramic", caps=True)
    box("Magazine", (0.22, 0.29, 0.01), (-3.6, -1.85, 0.445), "M_Paper", rot=(0, 0, 0.3))
    box("Remote", (0.05, 0.17, 0.02), (-3.75, -1.65, 0.45), "M_Plastic", rot=(0, 0, -0.4), bevel=0.005)

    # TV unit + TV against the accent wall
    ty = 0.4 - INT / 2 - 0.21
    box("TVUnit", (1.9, 0.4, 0.42), (-3.3, ty, 0.29), "M_Walnut", bevel=0.008)
    for x in (-3.95, -3.3, -2.65):
        box("TVUnitDoor", (0.6, 0.01, 0.36), (x, ty - 0.205, 0.29), "M_Oak", bevel=0.003)
    for x in (-4.2, -2.4):
        box("TVUnitLeg", (0.04, 0.04, 0.08), (x, ty, 0.04), "M_BlackMetal")
    box("TVStand", (0.3, 0.2, 0.02), (-3.3, ty, 0.51), "M_BlackMetal")
    box("TVStand", (0.05, 0.04, 0.12), (-3.3, ty + 0.04, 0.58), "M_BlackMetal")
    box("TV", (1.25, 0.05, 0.73), (-3.3, ty + 0.05, 1.0), "M_BlackGlass", bevel=0.006)
    box("TVScreen", (1.2, 0.004, 0.68), (-3.3, ty + 0.023, 1.0), "M_ScreenTV", uv="local")
    empty("Light_TV", (-3.3, ty - 0.35, 1.0), light="point", color="#8fb0ff", power=0.35, on=1, shadow=0, flicker=1)
    plant(-4.55, ty - 0.05, 0.8, seed=11)

    # floor lamp beside the sofa
    cyl("FloorLamp", 0.15, 0.025, (-4.75, -3.7, 0.013), "M_BlackMetal")
    cyl("FloorLamp", 0.012, 1.45, (-4.75, -3.7, 0.75), "M_BlackMetal")
    lamp_shade_light("FloorLamp", (-4.75, -3.7, 1.58), 0.22, 0.15, 0.32, power=1.4, on=True, shadow=True)

    # armchair
    f = Frame(-1.6, -1.9, math.pi / 2 + 0.3)
    f.box("Armchair", (0.8, 0.8, 0.22), (0, 0, 0.2), "M_FabricChair", bevel=0.03)
    f.box("ArmchairCushion", (0.58, 0.62, 0.14), (0, -0.06, 0.38), "M_FabricChair", bevel=0.05, smooth=True, segs=3)
    f.box("ArmchairCushion", (0.6, 0.18, 0.45), (0, 0.32, 0.58), "M_FabricChair", rot=(-0.15, 0, 0), bevel=0.06, smooth=True, segs=3)
    for s in (-1, 1):
        f.box("ArmchairArm", (0.12, 0.8, 0.55), (s * 0.36, 0, 0.32), "M_FabricChair", bevel=0.04, smooth=True, segs=3)
    for lx, ly in ((-0.35, -0.35), (0.35, -0.35), (-0.35, 0.35), (0.35, 0.35)):
        f.cyl("ArmchairLeg", 0.018, 0.1, (lx, ly, 0.05), "M_Oak")

    # bookshelf against the west wall, north of the window
    bx = XMIN + 0.18
    for y in (-1.15, -0.05):
        box("Bookshelf", (0.34, 0.03, 2.0), (bx, y, 1.0), "M_Oak")
    for z in (0.05, 0.45, 0.85, 1.25, 1.65, 1.99):
        box("Bookshelf", (0.34, 1.1, 0.025), (bx, -0.6, z), "M_Oak")
    for i, z in enumerate((0.065, 0.465, 0.865, 1.265, 1.665)):
        books(-1.12, -0.08 - (0.3 if i % 2 else 0), bx, z, depth_axis="x", rng_seed=i + 1)

    # side table + plant in the corner
    cyl("SideTable", 0.22, 0.03, (-2.1, -3.85, 0.55), "M_Oak", segs=32)
    cyl("SideTable", 0.02, 0.54, (-2.1, -3.85, 0.27), "M_BlackMetal")
    cyl("SideTable", 0.16, 0.02, (-2.1, -3.85, 0.01), "M_BlackMetal")
    plant(-0.2, -3.8, 1.25, seed=5)

    # ceiling fan (Phase 4 spins it)
    fx, fy = -3.0, -2.0
    cyl("FanRod", 0.012, 0.32, (fx, fy, H - 0.16), "M_BlackMetal")
    cyl("FanMotor", 0.11, 0.12, (fx, fy, H - 0.38), "M_BlackMetal", r2=0.09)
    for i in range(4):
        a = i * math.pi / 2
        box("FanBlade", (0.55, 0.13, 0.008), (fx + math.cos(a) * 0.38, fy + math.sin(a) * 0.38, H - 0.4), "M_Walnut", rot=(0.12, 0, a), bevel=0.003)
    empty("Fan_Living", (fx, fy, H - 0.4), radius=0.65)

    # art
    for x, m in ((-4.3, "M_Art1"), (-2.4, "M_Art2")):
        box("Painting", (0.6, 0.025, 0.45), (x, YMIN + 0.015, 1.65), "M_Walnut", bevel=0.004)
        box("Canvas", (0.54, 0.006, 0.39), (x, YMIN + 0.03, 1.65), m, uv="local")


def build_kitchen():
    cy = YMIN + 0.3  # south run depth centre
    # south run: x 1.6 .. 5.0 (sink under the window at x ≈ 2.9)
    x0, x1 = 1.4, 5.0
    sink_x0, sink_x1 = 2.6, 3.2
    box("Cabinet", (x1 - x0, 0.58, 0.82), ((x0 + x1) / 2, cy + 0.01, 0.47), "M_Cabinet")
    box("ToeKick", (x1 - x0, 0.5, 0.08), ((x0 + x1) / 2, cy - 0.02, 0.04), "M_Plastic")
    n = 6
    for i in range(n):
        dx0 = x0 + (x1 - x0) * i / n
        w = (x1 - x0) / n
        box("CabinetDoor", (w - 0.006, 0.02, 0.76), (dx0 + w / 2, cy + 0.31, 0.47), "M_Cabinet", bevel=0.003)
        box("CabinetHandle", (0.14, 0.02, 0.012), (dx0 + w / 2, cy + 0.33, 0.8), "M_Steel", bevel=0.003)
    # countertop with a sink cut-out
    ct = 0.04
    zc = 0.88 + ct / 2
    box("Countertop", (sink_x0 - x0, 0.62, ct), ((x0 + sink_x0) / 2, cy, zc), "M_Countertop", bevel=0.004)
    box("Countertop", (x1 - sink_x1, 0.62, ct), ((x1 + sink_x1) / 2, cy, zc), "M_Countertop", bevel=0.004)
    box("Countertop", (sink_x1 - sink_x0, 0.1, ct), ((sink_x0 + sink_x1) / 2, cy - 0.26, zc), "M_Countertop")
    box("Countertop", (sink_x1 - sink_x0, 0.1, ct), ((sink_x0 + sink_x1) / 2, cy + 0.26, zc), "M_Countertop")
    sx, sw, sd = (sink_x0 + sink_x1) / 2, sink_x1 - sink_x0, 0.42
    box("Sink", (sw, sd, 0.01), (sx, cy, 0.7), "M_Steel")
    for s in (-1, 1):
        box("Sink", (0.01, sd, 0.2), (sx + s * sw / 2, cy, 0.8), "M_Steel")
        box("Sink", (sw, 0.01, 0.2), (sx, cy + s * sd / 2, 0.8), "M_Steel")
    cyl("SinkDrain", 0.03, 0.004, (sx, cy, 0.707), "M_BlackMetal")
    cyl("Faucet", 0.025, 0.04, (sx, cy - 0.24, 0.92), "M_Steel")
    cyl("Faucet", 0.012, 0.3, (sx, cy - 0.24, 1.07), "M_Steel")
    cyl("Faucet", 0.012, 0.2, (sx, cy - 0.15, 1.21), "M_Steel", rot=(math.pi / 2, 0, 0))
    # cooktop + hood
    box("Cooktop", (0.6, 0.52, 0.008), (4.2, cy + 0.02, 0.904), "M_BlackGlass", bevel=0.003)
    for dx, dy, r in ((-0.15, -0.12, 0.09), (0.15, -0.12, 0.07), (-0.15, 0.13, 0.07), (0.15, 0.13, 0.09)):
        cyl("Burner", r, 0.002, (4.2 + dx, cy + 0.02 + dy, 0.909), "M_BlackMetal", segs=32)
    box("RangeHood", (0.6, 0.5, 0.12), (4.2, cy - 0.05, 1.65), "M_Steel", bevel=0.005)
    box("RangeHood", (0.28, 0.25, 0.95), (4.2, YMIN + 0.13, 2.2), "M_Steel")
    # backsplash tiles
    box("Backsplash", (x1 - x0, 0.012, 0.62), ((x0 + x1) / 2, YMIN + 0.007, 1.22), "M_TileKitchen")
    # east run with upper cabinets, fridge
    ex = XMAX - 0.3
    y0, y1 = YMIN + 0.6, -1.5
    box("Cabinet", (0.58, y1 - y0, 0.82), (ex + 0.01, (y0 + y1) / 2, 0.47), "M_Cabinet")
    box("Countertop", (0.62, y1 - y0, ct), (ex, (y0 + y1) / 2, zc), "M_Countertop", bevel=0.004)
    for i in range(3):
        yy = y0 + (y1 - y0) * (i + 0.5) / 3
        box("CabinetDoor", (0.02, (y1 - y0) / 3 - 0.006, 0.76), (ex - 0.31, yy, 0.47), "M_Cabinet", bevel=0.003)
        box("CabinetHandle", (0.02, 0.14, 0.012), (ex - 0.33, yy, 0.8), "M_Steel", bevel=0.003)
        box("UpperCabinet", (0.34, (y1 - y0) / 3 - 0.006, 0.7), (XMAX - 0.17, yy, 1.85), "M_WhiteLacquer", bevel=0.004)
        box("CabinetHandle", (0.02, 0.012, 0.14), (XMAX - 0.35, yy + 0.12, 1.6), "M_Steel", bevel=0.003)
    box("Backsplash", (0.012, y1 - y0, 0.6), (XMAX - 0.007, (y0 + y1) / 2, 1.2), "M_TileKitchen")
    empty("Light_UnderCabinet", (XMAX - 0.3, (y0 + y1) / 2, 1.45), light="point", color="#fff0dd", power=0.05, on=1, shadow=0)
    empty("Light_UnderCabinet", (2.4, YMIN + 0.35, 1.45), light="point", color="#fff0dd", power=0.04, on=1, shadow=0)
    # fridge
    fy0 = -1.35
    box("Fridge", (0.68, 0.7, 1.85), (XMAX - 0.36, fy0 + 0.38, 0.925), "M_Appliance", bevel=0.02)
    box("FridgeHandle", (0.025, 0.03, 0.5), (XMAX - 0.72, fy0 + 0.1, 1.35), "M_Steel", bevel=0.006)
    box("FridgeHandle", (0.025, 0.03, 0.35), (XMAX - 0.72, fy0 + 0.1, 0.65), "M_Steel", bevel=0.006)
    box("Fridge", (0.006, 0.66, 0.006), (XMAX - 0.705, fy0 + 0.38, 1.05), "M_Plastic")
    # counter items
    cyl("Kettle", 0.08, 0.2, (1.8, cy, 1.0), "M_Steel", r2=0.065, segs=32)
    cyl("Kettle", 0.012, 0.1, (1.88, cy - 0.06, 1.02), "M_Steel", rot=(0.7, 0.6, 0))
    box("CuttingBoard", (0.4, 0.28, 0.02), (3.7, cy + 0.05, 0.91), "M_Oak", bevel=0.005)
    box("KnifeBlock", (0.12, 0.2, 0.22), (4.75, cy - 0.12, 1.0), "M_Walnut", rot=(0.2, 0, 0), bevel=0.01)
    cyl("Trash", 0.17, 0.62, (1.25, YMIN + 0.25, 0.31), "M_Steel", segs=32)
    # dining table + chairs + pendant
    tx, ty = 2.4, -1.6
    box("DiningTable", (1.6, 0.9, 0.04), (tx, ty, 0.75), "M_Oak", bevel=0.008)
    for dx, dy in ((-0.72, -0.37), (0.72, -0.37), (-0.72, 0.37), (0.72, 0.37)):
        box("TableLeg", (0.05, 0.05, 0.73), (tx + dx, ty + dy, 0.365), "M_Oak")
    for dx, dy, a in ((-0.4, -0.65, 0), (0.4, -0.65, 0), (-0.4, 0.65, math.pi), (0.4, 0.65, math.pi)):
        chair(tx + dx, ty + dy, a + math.pi)
    hemisphere("FruitBowl", 0.16, (tx + 0.2, ty + 0.05, 0.86), "M_Ceramic", scale=(1, 1, 0.55), flip=True)
    for i, (dx, dy, m) in enumerate(((0.15, 0.08, "M_Fruit_Orange"), (0.26, 0.0, "M_Fruit_Apple"), (0.2, -0.05, "M_Fruit_Orange"))):
        sphere("Fruit", 0.04, (tx + dx, ty + dy, 0.84 + (0.02 if i == 2 else 0)), m)
    sphere("Fruit", 0.025, (tx + 0.22, ty + 0.12, 0.86), "M_Fruit_Banana", scale=(3.0, 1.0, 1.0), rot=(0, 0, 0.5))
    box("Placemat", (0.4, 0.3, 0.003), (tx - 0.4, ty - 0.25, 0.772), "M_FabricTowel")
    cyl("Glass", 0.035, 0.11, (tx - 0.3, ty - 0.2, 0.825), "M_Glass", caps=False)
    ceiling_light("Dining", tx, ty, on=False, pendant=True, color="#ffd9a8", power=1.2)
    empty("Human_Kitchen", (3.0, YMIN + 0.95, 0.0), facing=0.0)
    # wall clock
    cyl("Clock", 0.16, 0.03, (0.6 + INT / 2 + 0.016, -0.3, 1.9), "M_PlasticWhite", rot=(0, math.pi / 2, 0), segs=40)
    box("ClockHand", (0.004, 0.006, 0.12), (0.6 + INT / 2 + 0.035, -0.3, 1.94), "M_BlackMetal")
    box("ClockHand", (0.004, 0.08, 0.006), (0.6 + INT / 2 + 0.035, -0.27, 1.9), "M_BlackMetal")


def build_bedroom():
    bx, by = -2.6, 3.1
    f = Frame(bx, by)
    f.box("BedFrame", (1.72, 2.15, 0.28), (0, 0, 0.24), "M_Walnut", bevel=0.01)
    for lx, ly in ((-0.8, -1.0), (0.8, -1.0), (-0.8, 1.0), (0.8, 1.0)):
        f.box("BedLeg", (0.06, 0.06, 0.1), (lx, ly, 0.05), "M_Walnut")
    f.box("Headboard", (1.8, 0.08, 1.05), (0, 1.07, 0.6), "M_FabricChair", bevel=0.03, smooth=True, segs=3)
    f.box("Mattress", (1.6, 2.0, 0.24), (0, 0, 0.5), "M_FabricSheet", bevel=0.06, smooth=True, segs=3)
    f.box("Duvet", (1.7, 1.45, 0.08), (0, -0.33, 0.64), "M_FabricDuvet", bevel=0.035, smooth=True, segs=3)
    f.box("Duvet", (1.7, 0.25, 0.1), (0, 0.38, 0.65), "M_FabricDuvet", rot=(0.15, 0, 0), bevel=0.04, smooth=True, segs=3)
    f.box("Duvet", (0.05, 1.45, 0.35), (-0.86, -0.33, 0.46), "M_FabricDuvet", bevel=0.02, smooth=True, segs=2)
    f.box("Duvet", (0.05, 1.45, 0.35), (0.86, -0.33, 0.46), "M_FabricDuvet", bevel=0.02, smooth=True, segs=2)
    for lx in (-0.4, 0.4):
        f.box("Pillow", (0.62, 0.4, 0.14), (lx, 0.75, 0.69), "M_FabricPillow", rot=(0.25, 0, 0), bevel=0.06, smooth=True, segs=3)
    empty("Human_Bed", f.p(-0.4, 0.2, 0.68), facing=0.0)
    box("Rug", (1.2, 1.9, 0.012), (-0.95 + bx - 0.1 - 0.6, by - 0.2, 0.006), "M_RugBed", uv="local", bevel=0.004)
    # nightstands + lamps
    for side, on in ((-1, False), (1, False)):
        nx = bx + side * 1.15
        ny = YMAX - 0.25
        box("Nightstand", (0.48, 0.4, 0.5), (nx, ny, 0.28), "M_Oak", bevel=0.006)
        box("NightstandDrawer", (0.42, 0.01, 0.18), (nx, ny - 0.205, 0.4), "M_Oak", bevel=0.003)
        box("NightstandHandle", (0.1, 0.015, 0.012), (nx, ny - 0.215, 0.4), "M_Brass", bevel=0.003)
        cyl("LampBase", 0.07, 0.03, (nx - side * 0.06, ny + 0.03, 0.545), "M_Brass")
        cyl("LampBase", 0.008, 0.28, (nx - side * 0.06, ny + 0.03, 0.7), "M_Brass")
        lamp_shade_light("Bedside" + ("L" if side < 0 else "R"), (nx - side * 0.06, ny + 0.03, 0.88), 0.13, 0.09, 0.18, power=0.5, on=on, shadow=side < 0)
    box("Phone", (0.075, 0.155, 0.009), (bx + 1.25, YMAX - 0.32, 0.535), "M_BlackGlass", rot=(0, 0, 0.3), bevel=0.003)
    cyl("Glass", 0.035, 0.11, (bx - 1.32, YMAX - 0.33, 0.585), "M_Glass", caps=False)
    # wardrobe on the east wall
    wx = -0.4 - INT / 2 - 0.3
    box("Wardrobe", (0.6, 1.6, 2.2), (wx, 2.0, 1.1), "M_WhiteLacquer", bevel=0.006)
    box("Wardrobe", (0.005, 0.004, 2.1), (wx - 0.302, 2.0, 1.1), "M_Plastic")
    for y in (1.95, 2.05):
        box("WardrobeHandle", (0.02, 0.012, 0.3), (wx - 0.315, y, 1.1), "M_Brass", bevel=0.003)
    # desk + chair + laptop in the south-west corner
    dx, dy = -4.4, 0.4 + INT / 2 + 0.32
    box("Desk", (1.1, 0.6, 0.035), (dx, dy, 0.74), "M_Oak", bevel=0.005)
    for lx, ly in ((-0.52, -0.27), (0.52, -0.27), (-0.52, 0.27), (0.52, 0.27)):
        box("DeskLeg", (0.035, 0.035, 0.72), (dx + lx, dy + ly, 0.36), "M_BlackMetal")
    box("Laptop", (0.32, 0.22, 0.015), (dx + 0.1, dy + 0.02, 0.765), "M_Steel", bevel=0.003)
    f = Frame(dx + 0.1, dy - 0.09, 0, z=0.772)
    f.box("Laptop", (0.32, 0.01, 0.21), (0, 0, 0.1), "M_Steel", rot=(0.3, 0, 0), bevel=0.003)
    f.box("LaptopScreen", (0.29, 0.002, 0.18), (0, 0.03, 0.1), "M_ScreenLaptop", rot=(0.3, 0, 0), uv="local")
    empty("Light_Laptop", (dx + 0.1, dy + 0.15, 0.95), light="point", color="#8fb0ff", power=0.1, on=1, shadow=0)
    chair(dx + 0.05, dy + 0.55, 0, mat="M_Walnut")
    empty("Human_Desk", (dx + 0.05, dy + 0.55, 0.0), facing=0.0)
    cyl("LaundryBasket", 0.22, 0.5, (-0.95, 0.85, 0.25), "M_FabricPillow", r2=0.25, segs=24)
    ceiling_light("Bedroom", bx, 2.4, on=False)
    box("Painting", (0.8, 0.025, 0.55), (bx, YMAX - 0.02, 1.6), "M_Walnut", bevel=0.004)
    box("Canvas", (0.74, 0.006, 0.49), (bx, YMAX - 0.035, 1.6), "M_Art3", uv="local")


def build_bathroom():
    # bathtub along the north wall
    tx0, tx1 = -0.4 + INT / 2, 1.3
    ty0, ty1 = YMAX - 0.76, YMAX
    tcx, tcy = (tx0 + tx1) / 2, (ty0 + ty1) / 2
    L, Wd, Ht, wl = tx1 - tx0, ty1 - ty0, 0.56, 0.07
    box("Bathtub", (L, wl, Ht), (tcx, ty0 + wl / 2, Ht / 2), "M_Ceramic", bevel=0.02)
    box("Bathtub", (L, wl, Ht), (tcx, ty1 - wl / 2, Ht / 2), "M_Ceramic", bevel=0.02)
    box("Bathtub", (wl, Wd, Ht), (tx0 + wl / 2, tcy, Ht / 2), "M_Ceramic", bevel=0.02)
    box("Bathtub", (wl, Wd, Ht), (tx1 - wl / 2, tcy, Ht / 2), "M_Ceramic", bevel=0.02)
    box("Bathtub", (L - 2 * wl, Wd - 2 * wl, 0.06), (tcx, tcy, 0.1), "M_Ceramic", bevel=0.02)
    cyl("Faucet", 0.015, 0.18, (tx1 - 0.2, ty1 - 0.08, Ht + 0.1), "M_Steel")
    cyl("Faucet", 0.012, 0.14, (tx1 - 0.2, ty1 - 0.14, Ht + 0.18), "M_Steel", rot=(math.pi / 2, 0, 0))
    # toilet on the east wall, facing west
    f = Frame(2.0 - INT / 2 - 0.36, 2.3, math.pi / 2)
    f.cyl("Toilet", 0.16, 0.38, (0, 0.02, 0.19), "M_Ceramic", r2=0.19, scale=(1, 1.3, 1), segs=32)
    f.cyl("ToiletSeat", 0.2, 0.03, (0, 0.03, 0.4), "M_PlasticWhite", scale=(1, 1.35, 1), segs=32)
    f.cyl("Water", 0.13, 0.004, (0, 0.02, 0.405), "M_Water", scale=(1, 1.3, 1), segs=32)
    f.box("ToiletTank", (0.4, 0.18, 0.4), (0, -0.28, 0.6), "M_Ceramic", bevel=0.02)
    f.box("ToiletLid", (0.38, 0.06, 0.44), (0, -0.16, 0.66), "M_PlasticWhite", rot=(0.15, 0, 0), bevel=0.02)
    f.cyl("FlushButton", 0.025, 0.01, (0, -0.28, 0.805), "M_Steel")
    # vanity + mirror on the west wall
    vx = -0.4 + INT / 2 + 0.24
    box("Vanity", (0.48, 0.8, 0.7), (vx, 1.7, 0.45), "M_Oak", bevel=0.006)
    box("Vanity", (0.5, 0.84, 0.04), (vx, 1.7, 0.82), "M_Countertop", bevel=0.004)
    box("Basin", (0.38, 0.5, 0.12), (vx + 0.01, 1.7, 0.9), "M_Ceramic", bevel=0.04, smooth=True, segs=3)
    cyl("Water", 0.12, 0.004, (vx + 0.02, 1.7, 0.958), "M_Water", scale=(1, 1.5, 1))
    cyl("Faucet", 0.012, 0.18, (vx - 0.15, 1.7, 0.97), "M_Steel")
    cyl("Faucet", 0.01, 0.12, (vx - 0.1, 1.7, 1.05), "M_Steel", rot=(0, math.pi / 2, 0))
    box("Mirror", (0.02, 0.7, 0.85), (-0.4 + INT / 2 + 0.012, 1.7, 1.5), "M_Mirror", uv="local")
    cyl("ToothbrushCup", 0.035, 0.1, (vx - 0.15, 1.95, 0.89), "M_Glass", caps=False)
    for i in range(2):
        cyl("Toothbrush", 0.005, 0.19, (vx - 0.15 + i * 0.01, 1.95, 0.95), "M_PlasticWhite", rot=(0.15 - i * 0.3, 0, 0))
    # towel rail + towel
    box("TowelRail", (0.6, 0.02, 0.02), (1.2, 0.4 + INT / 2 + 0.06, 1.2), "M_Steel", bevel=0.005)
    box("Towel", (0.5, 0.04, 0.6), (1.2, 0.4 + INT / 2 + 0.07, 0.92), "M_FabricTowel", bevel=0.015, smooth=True, segs=2)
    box("BathMat", (0.7, 0.45, 0.01), (0.45, YMAX - 1.05, 0.005), "M_FabricTowel", bevel=0.003)
    # the bucket of standing water: where mosquitoes bank blood (and breed)
    bxk, byk = 1.6, 0.85
    cyl("Bucket", 0.15, 0.3, (bxk, byk, 0.15), "M_PlasticWhite", r2=0.17, caps=False, segs=32)
    cyl("Bucket", 0.15, 0.004, (bxk, byk, 0.002), "M_PlasticWhite", segs=32)
    cyl("Water", 0.162, 0.004, (bxk, byk, 0.24), "M_Water", segs=32)
    empty("Nest_Bucket", (bxk, byk, 0.245), radius=0.16)
    ceiling_light("Bathroom", 0.8, 2.3, on=False, color="#f4f7ff")


def build_entry():
    box("Doormat", (0.9, 0.55, 0.012), (3.5, YMAX - 0.35, 0.006), "M_Doormat", bevel=0.003)
    # shoe rack on the east wall
    rx = XMAX - 0.17
    for z in (0.02, 0.3, 0.58):
        box("ShoeRack", (0.32, 1.0, 0.025), (rx, 2.2, z + 0.012), "M_Oak")
    for y in (1.71, 2.69):
        box("ShoeRack", (0.32, 0.025, 0.62), (rx, y, 0.31), "M_Oak")
    import random
    rnd = random.Random(4)
    for z in (0.045, 0.325):
        y = 1.78
        while y < 2.6:
            box("Shoe", (0.27, 0.1, 0.09), (rx, y + 0.05, z + 0.045), "M_Shoe" if rnd.random() < 0.7 else "M_Plastic", bevel=0.03, smooth=True, segs=2)
            y += 0.13
    # console table + round mirror + key bowl on the west wall
    cxw = 2.0 + INT / 2
    box("ConsoleTable", (0.32, 0.9, 0.03), (cxw + 0.17, 2.9, 0.8), "M_Walnut", bevel=0.005)
    for y in (2.5, 3.3):
        box("ConsoleTable", (0.03, 0.03, 0.79), (cxw + 0.3, y, 0.395), "M_BlackMetal")
        box("ConsoleTable", (0.03, 0.03, 0.79), (cxw + 0.04, y, 0.395), "M_BlackMetal")
    hemisphere("KeyBowl", 0.09, (cxw + 0.17, 3.05, 0.86), "M_Ceramic", scale=(1, 1, 0.5), flip=True)
    cyl("Mirror", 0.32, 0.02, (cxw + 0.012, 2.9, 1.55), "M_Mirror", rot=(0, math.pi / 2, 0), segs=48, uv="local")
    cyl("MirrorFrame", 0.335, 0.015, (cxw + 0.008, 2.9, 1.55), "M_Brass", rot=(0, math.pi / 2, 0), segs=48)
    # coat hooks + coats
    for y in (1.2, 1.5, 1.8):
        cyl("CoatHook", 0.012, 0.08, (cxw + 0.04, y, 1.75), "M_Brass", rot=(0, math.pi / 2, 0))
    box("Coat", (0.12, 0.45, 0.9), (cxw + 0.1, 1.3, 1.3), "M_Coat", bevel=0.05, smooth=True, segs=3)
    box("Coat", (0.12, 0.4, 0.75), (cxw + 0.11, 1.75, 1.36), "M_FabricChair", bevel=0.05, smooth=True, segs=3)
    cyl("UmbrellaStand", 0.12, 0.45, (4.6, 3.7, 0.225), "M_BlackMetal", caps=False, segs=24)
    cyl("Umbrella", 0.02, 0.85, (4.62, 3.7, 0.5), "M_Plastic", rot=(0.08, 0.05, 0))
    plant(2.45, 0.9, 0.9, seed=8)
    ceiling_light("Entry", 3.5, 2.3, on=False)
    empty("Light_NightLight", (4.85, 1.0, 0.3), light="point", color="#ffcf8a", power=0.06, on=1, shadow=0)
    box("NightLight", (0.04, 0.06, 0.08), (XMAX - 0.02, 1.0, 0.3), "M_Bulb", bevel=0.01)


def build_markers():
    rooms = {
        "Living": ((-2.2, -1.9, H / 2), (5.6, 4.6, H)),
        "Kitchen": ((2.8, -1.9, H / 2), (4.4, 4.6, H)),
        "Bedroom": ((-2.7, 2.3, H / 2), (4.6, 3.8, H)),
        "Bathroom": ((0.8, 2.3, H / 2), (2.4, 3.8, H)),
        "Hallway": ((3.5, 2.3, H / 2), (3.0, 3.8, H)),
    }
    for name, (c, s) in rooms.items():
        empty("Room_" + name, c, sx=s[0], sy=s[1], sz=s[2], label=name)
    for p in ((-4.0, -0.4, 2.4), (-1.0, -3.6, 2.3), (4.4, -0.3, 2.4), (-4.2, 3.6, 2.3), (1.6, 3.6, 2.3), (4.4, 3.6, 2.3), (0.0, -2.2, 2.5), (2.5, -3.6, 1.9)):
        empty("Spawn", p)
    sun = empty("Moon", (-6.0, -12.0, 7.0), light="moon", color="#a9bcff", power=2.4)
    sun["target"] = [0.0, 0.0, 0.0]


# ---------------------------------------------------------------- UVs, preview, export
def finalize_uvs():
    bpy.context.view_layer.update()
    for ob in COLL.objects:
        if ob.type != "MESH":
            continue
        me = ob.data
        if not me.uv_layers:
            me.uv_layers.new(name="UVMap")
        bm = bmesh.new()
        bm.from_mesh(me)
        uvl = bm.loops.layers.uv.verify()
        mw = ob.matrix_world
        rot = mw.to_3x3().normalized()
        local = ob.get("uv") == "local"
        if local:
            xs = [v.co.x for v in bm.verts]
            ys = [v.co.y for v in bm.verts]
            zs = [v.co.z for v in bm.verts]
            ext = [(min(a), max(a) - min(a) or 1.0) for a in (xs, ys, zs)]
        for f in bm.faces:
            n = rot @ f.normal if not local else f.normal
            ax = max(range(3), key=lambda i: abs(n[i]))
            for loop in f.loops:
                p = mw @ loop.vert.co if not local else loop.vert.co
                if local:
                    q = [(p[i] - ext[i][0]) / ext[i][1] for i in range(3)]
                    uv = (q[0], q[1]) if ax == 2 else ((q[1], q[2]) if ax == 0 else (q[0], q[2]))
                else:
                    uv = (p.x, p.y) if ax == 2 else ((p.y, p.z) if ax == 0 else (p.x, p.z))
                loop[uvl].uv = uv
        bm.to_mesh(me)
        bm.free()


def setup_preview(sc):
    cam_data = bpy.data.cameras.new("HCam")
    cam_data.lens = 18
    cam = bpy.data.objects.new("HCam", cam_data)
    COLL.objects.link(cam)
    sc.camera = cam
    world = bpy.data.worlds.get("H_World") or bpy.data.worlds.new("H_World")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.4, 0.42, 0.45, 1)
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = 1.0
    sc.world = world
    sc.render.engine = "BLENDER_EEVEE"
    sc.render.resolution_x, sc.render.resolution_y = 1280, 800
    sc.view_settings.view_transform = "AgX"
    for name, loc in (("HLight_A", (-2.4, -2.0, 2.4)), ("HLight_B", (2.6, -2.0, 2.4)), ("HLight_C", (-2.6, 2.3, 2.4)), ("HLight_D", (0.8, 2.3, 2.4)), ("HLight_E", (3.5, 2.3, 2.4))):
        ld = bpy.data.lights.new(name, "POINT")
        ld.energy = 250
        lo = bpy.data.objects.new(name, ld)
        lo.location = loc
        COLL.objects.link(lo)
    return cam


def look(cam, loc, target):
    cam.location = loc
    cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()


def export_glb():
    os.makedirs(os.path.dirname(GLB_PATH), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for ob in COLL.objects:
        if ob.type in ("MESH", "EMPTY"):
            ob.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=GLB_PATH, export_format="GLB", use_selection=True, use_active_scene=True,
        export_apply=True, export_extras=True, export_animations=False, export_cameras=False,
        export_lights=False, export_yup=True, export_texcoords=True, export_normals=True,
        export_materials="EXPORT",
    )


def main():
    sc = fresh_scene()
    build_shell()
    build_living()
    build_kitchen()
    build_bedroom()
    build_bathroom()
    build_entry()
    build_markers()
    finalize_uvs()
    export_glb()
    cam = setup_preview(sc)
    look(cam, (-4.7, -3.9, 2.4), (-1.5, -0.5, 0.6))
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_PATH)
    meshes = [o for o in COLL.objects if o.type == "MESH"]
    deps = bpy.context.evaluated_depsgraph_get()
    tris = 0
    for o in meshes:
        ev = o.evaluated_get(deps)
        tris += sum(len(p.vertices) - 2 for p in ev.data.polygons)
    return {
        "meshes": len(meshes),
        "empties": len([o for o in COLL.objects if o.type == "EMPTY"]),
        "tris": tris,
        "materials": len({m.name for o in meshes for m in o.data.materials}),
        "glb_kb": round(os.path.getsize(GLB_PATH) / 1024, 1),
    }


RESULT = main()
