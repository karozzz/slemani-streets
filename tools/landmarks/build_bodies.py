"""Builds every pedestrian outfit's body in Blender (everything below the head: clothes, neck, hands, shoes) and dumps
each as `body_<outfit>` for `npm run landmark body_<outfit>`.

Each garment is modelled as overlapping lofted volumes (super-ellipse sections, so a chest reads flat and a sleeve
round), voxel-remeshed into one seamless surface, smoothed and decimated to a crowd budget. Sleeves and shoes are
separate pieces set into the torso / trouser hem like real seams, so they follow their limb rigidly.

Frame: the game's pedestrian frame (src/game/factories/createPedestrianGeometry.ts): feet on the ground at the
origin, front toward Blender +Y (game −Z), joints at hip 0.92, shoulder 1.43, knee 0.5, neck 1.52. Every vertex
carries `game_rig` = limb * 32 + round(weight * 31): the limb (meshKit Limb) it swings with and how strongly
(trouser seats and skirts blend into the pelvis, so walking bends them instead of tearing them). Materials carry
`game_part` (meshKit Part, 7 = the material's fixed colour). Children are built at adult joint heights with a
child's build; the game scales them.

    Blender -b --factory-startup -P tools/landmarks/build_bodies.py [-- outfit ...]
"""
import math
import os
import sys

import bpy
import bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from blender_kit import scene_setup  # noqa: E402

PART = {'skin': 0, 'hair': 1, 'top': 2, 'bottom': 3, 'shoes': 4, 'accent': 5, 'headwear': 6, 'fixed': 7}
LIMB = {'body': 0, 'legL': 1, 'legR': 2, 'armL': 3, 'armR': 4, 'hem': 5}
HIP, SHOULDER = 0.92, 1.43

WHITE_KLASH = (0.93, 0.92, 0.88)
GOLD = (0.85, 0.68, 0.25)
SHIRT_WHITE = (0.92, 0.92, 0.9)
SASH_CREAM = (0.86, 0.8, 0.66)
SASH_RED = (0.58, 0.13, 0.11)
SOLE_DARK = (0.09, 0.08, 0.075)
SOLE_WHITE = (0.9, 0.9, 0.88)
BUTTON = (0.12, 0.11, 0.1)

# Builds (half-widths in metres). The child is a stocky small build at adult joint heights (the game scales it).
BUILD = {
    'man': dict(arm_x=0.225, leg_x=0.088, hand=1.0, foot=1.0, neck=0.052, girth=1.0, shoulder=1.0, bust=0.0, hip=1.0),
    'woman': dict(arm_x=0.195, leg_x=0.082, hand=0.86, foot=0.86, neck=0.04, girth=0.9, shoulder=0.86, bust=1.0, hip=1.1),
    'child': dict(arm_x=0.218, leg_x=0.09, hand=1.08, foot=1.05, neck=0.058, girth=1.08, shoulder=0.98, bust=0.0, hip=1.0),
}


# ---------------------------------------------------------------------------------------------------- geometry kit

def se(t, n):
    """Super-ellipse cos/sin: n = 2 is an ellipse, larger n squarer."""
    c, s = math.cos(t), math.sin(t)
    return math.copysign(abs(c) ** (2 / n), c), math.copysign(abs(s) ** (2 / n), s)


class Mesh:
    """A bmesh being built into one piece."""

    def __init__(self):
        self.bm = bmesh.new()

    def ring_faces(self, rings, cap0=True, cap1=True, closed=True):
        vs = [[self.bm.verts.new(p) for p in r] for r in rings]
        n = len(vs[0])
        for a, b in zip(vs, vs[1:]):
            for k in range(n if closed else n - 1):
                j = (k + 1) % n
                self.bm.faces.new([a[k], a[j], b[j], b[k]])
        if cap0 and closed:
            self.bm.faces.new(vs[0][::-1])
        if cap1 and closed:
            self.bm.faces.new(vs[-1])
        return vs

    def loft(self, sections, segs=32, cap0=True, cap1=True, arc=None, folds=None):
        """Horizontal sections bottom to top: (z, cx, cy, half-width, front depth, back depth, squareness).
        `arc` = per-section half-angle of a front opening (an open jacket); the loft is then an open sheet.
        `folds` = (count, [relative depth per section]): vertical drape folds of skirts and wide trousers."""
        rings = []
        for i, (z, cx, cy, w, f, b, n) in enumerate(sections):
            pts = []
            if arc is None:
                ts = [2 * math.pi * k / segs for k in range(segs)]
            else:
                g = arc[i]
                a0, a1 = math.pi / 2 + g, math.pi / 2 + 2 * math.pi - g
                ts = [a0 + (a1 - a0) * k / (segs - 1) for k in range(segs)]
            k = 1.0
            for t in ts:
                c, s = se(t, n)
                if folds:
                    k = 1 + folds[1][i] * math.sin(folds[0] * t + 0.7 * i)
                pts.append((cx + w * c * k, cy + (f if s > 0 else b) * s * k, z))
            rings.append(pts)
        self.ring_faces(rings, cap0, cap1, closed=arc is None)
        return self

    def path(self, pts, radii, segs=10, cap0=True, cap1=True, flat=1.0):
        """Tube along a polyline (fingers, straps): rings perpendicular to the path; `flat` squashes one axis."""
        pts = [Vector(p) for p in pts]
        rings = []
        for i, c in enumerate(pts):
            d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
            u = d.orthogonal().normalized()
            if abs(d.z) > 0.7:
                u = d.cross(Vector((0, 1, 0))).normalized()
            v = d.cross(u).normalized()
            r = radii[i]
            rings.append([tuple(c + (u * math.cos(2 * math.pi * k / segs) * flat + v * math.sin(2 * math.pi * k / segs)) * r)
                          for k in range(segs)])
        self.ring_faces(rings, cap0, cap1)
        return self

    def blob(self, c, rx, ry, rz, segs=16, rings=10):
        """Ellipsoid (deltoids, buttocks, bust)."""
        rs = []
        for i in range(1, rings):
            ph = math.pi * i / rings
            z = c[2] - rz * math.cos(ph)
            r = math.sin(ph)
            rs.append([(c[0] + rx * r * math.cos(2 * math.pi * k / segs), c[1] + ry * r * math.sin(2 * math.pi * k / segs), z)
                       for k in range(segs)])
        vs = self.ring_faces(rs, cap0=False, cap1=False)
        bot = self.bm.verts.new((c[0], c[1], c[2] - rz))
        top = self.bm.verts.new((c[0], c[1], c[2] + rz))
        n = len(vs[0])
        for k in range(n):
            j = (k + 1) % n
            self.bm.faces.new([bot, vs[0][j], vs[0][k]])
            self.bm.faces.new([top, vs[-1][k], vs[-1][j]])
        return self

    def object(self, name):
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces)
        me = bpy.data.meshes.new(name)
        self.bm.to_mesh(me)
        self.bm.free()
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        return ob


def apply(ob, *mods):
    """Adds the modifiers ((type, {props}), ...) and bakes them into the mesh."""
    for kind, props in mods:
        m = ob.modifiers.new(kind.lower(), kind)
        for k, v in props.items():
            setattr(m, k, v)
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    ob.modifiers.clear()
    old = ob.data
    ob.data = me
    bpy.data.meshes.remove(old)
    return ob


def solid(name, meshes, voxel=0.004, tris=1200, smooth=6, shell=0.0):
    """Unions volumes (Mesh builders) into one remeshed, smoothed, decimated surface."""
    m = Mesh()
    for src in meshes:
        tmp = bpy.data.meshes.new('tmp')
        src.bm.to_mesh(tmp)
        src.bm.free()
        m.bm.from_mesh(tmp)
        bpy.data.meshes.remove(tmp)
    ob = m.object(name)
    if shell:
        apply(ob, ('SOLIDIFY', {'thickness': shell, 'offset': 0.0}))
    apply(ob, ('REMESH', {'mode': 'VOXEL', 'voxel_size': voxel, 'adaptivity': 0.0}))
    apply(ob, ('CORRECTIVE_SMOOTH', {'iterations': smooth, 'factor': 0.6, 'smooth_type': 'SIMPLE', 'use_only_smooth': True}))
    faces = len(ob.data.polygons) * 2
    if faces > tris:
        apply(ob, ('DECIMATE', {'ratio': tris / faces, 'use_collapse_triangulate': True}))
    return ob


def plain(name, builder):
    """A piece kept as modelled (small parts: buttons, stripes, soles)."""
    return builder.object(name)


# --------------------------------------------------------------------------------------------------- export kit

MATS = {}


def material(part, colour=None):
    key = (part, colour)
    if key in MATS:
        return MATS[key]
    preview = {'skin': (0.62, 0.42, 0.3), 'top': (0.22, 0.27, 0.4), 'bottom': (0.17, 0.17, 0.2), 'shoes': (0.07, 0.05, 0.04),
               'accent': (0.8, 0.78, 0.74), 'headwear': (0.85, 0.83, 0.78), 'hair': (0.1, 0.07, 0.05)}
    m = bpy.data.materials.new(f'{part}' + ('' if colour is None else f'_{len(MATS)}'))
    m.use_nodes = True
    p = next(x for x in m.node_tree.nodes if x.type == 'BSDF_PRINCIPLED')
    p.inputs['Base Color'].default_value = (*(colour or preview[part]), 1)
    p.inputs['Roughness'].default_value = 0.8
    m['game_part'] = PART[part]
    MATS[key] = m
    return m


def finish(ob, part, rig, colour=None):
    """Moves a piece into Export with its colour slot and per-vertex rig code (`rig(co) -> (limb, weight)`)."""
    ob.data.materials.clear()
    ob.data.materials.append(material(part, colour))
    ob.data.shade_smooth()
    attr = ob.data.attributes.new('game_rig', 'INT', 'POINT')
    for v in ob.data.vertices:
        limb, w = rig(v.co)
        attr.data[v.index].value = LIMB[limb] * 32 + round(max(0.0, min(1.0, w)) * 31)
    for c in ob.users_collection:
        c.objects.unlink(ob)
    bpy.data.collections['Export'].objects.link(ob)
    return ob


def rigid(limb):
    return lambda co: (limb, 1.0)


def ramp(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def blend_rig(limb_of, top, full):
    """Weight 0 at `top` (still the torso) rising to 1 at `full`."""
    def rig(co):
        w = ramp(top, full, co.z)
        return ('body', 1.0) if w < 0.03 else (limb_of(co), w)
    return rig


def trouser_rig(top=0.97, full=0.74):
    """Legs swing at the hip; the seat blends from the pelvis into each leg."""
    return blend_rig(lambda co: 'legL' if co.x < 0 else 'legR', top, full)


def hem_rig(top=0.92, full=0.5):
    """Skirts and long coats sway about the waist below `top`."""
    return blend_rig(lambda co: 'hem', top, full)


def project(target, pts, out=0.003):
    """Points moved onto a piece's surface (nearest point) and lifted along its normal."""
    bm = bmesh.new()
    bm.from_mesh(target.data)
    tree = BVHTree.FromBMesh(bm)
    res = []
    for p in pts:
        loc, nrm, _, _ = tree.find_nearest(Vector(p))
        res.append((loc + nrm * out, nrm))
    bm.free()
    return res


def strip(target, pts, width, out=0.003):
    """A thin band lying on a surface along a polyline (stripes, seams, zips, lapel edges)."""
    on = project(target, pts, out)
    m = Mesh()
    rows = []
    for i, (p, n) in enumerate(on):
        a = on[min(i + 1, len(on) - 1)][0] - on[max(i - 1, 0)][0]
        side = a.cross(n).normalized() * ((width[i] if isinstance(width, list) else width) / 2)
        rows.append([tuple(p - side), tuple(p + side), tuple(p + side - n * 0.004), tuple(p - side - n * 0.004)])
    m.ring_faces(rows)
    return m


def disc(target, p, r, depth=0.003, segs=10):
    """A button on a surface."""
    (c, n), = project(target, [p], 0.0)
    u = n.orthogonal().normalized()
    v = n.cross(u)
    m = Mesh()
    ring = lambda o, rr: [tuple(c + n * o + (u * math.cos(2 * math.pi * k / segs) + v * math.sin(2 * math.pi * k / segs)) * rr) for k in range(segs)]
    m.ring_faces([ring(-0.002, r), ring(depth, r), ring(depth + 0.0015, r * 0.7)])
    return m


# ------------------------------------------------------------------------------------------------------ anatomy

def hand(b, side):
    """Relaxed hand hanging at the side: palm toward the thigh, fingers gently curled, thumb forward."""
    s = BUILD[b]['hand']
    x = side * BUILD[b]['arm_x']
    inward = -side
    wrist = 0.885
    parts = []
    palm = Mesh().loft([
        (wrist + 0.02, x, 0.0, 0.021 * s, 0.026 * s, 0.026 * s, 2.2),
        (wrist - 0.01 * s, x, 0.003, 0.016 * s, 0.034 * s, 0.032 * s, 2.6),
        (wrist - 0.05 * s, x + inward * 0.002, 0.006, 0.015 * s, 0.044 * s, 0.04 * s, 3.0),
        (wrist - 0.085 * s, x + inward * 0.004, 0.006, 0.013 * s, 0.045 * s, 0.04 * s, 3.0),
        (wrist - 0.098 * s, x + inward * 0.006, 0.006, 0.011 * s, 0.042 * s, 0.038 * s, 2.6),
    ], segs=20)
    parts.append(palm)
    top = wrist - 0.092 * s
    for k, (dy, length, r) in enumerate(((0.03, 0.078, 0.0092), (0.01, 0.086, 0.0095), (-0.01, 0.082, 0.009), (-0.029, 0.066, 0.008))):
        y = 0.006 + dy * s
        base = Vector((x + inward * 0.005, y, top))
        # three phalanges, each bending a little more toward the palm (inward) and forward
        pts = [base]
        ang = 0.0
        for seg, frac in enumerate((0.45, 0.32, 0.23)):
            ang += (0.22, 0.35, 0.32)[seg]
            L = length * s * frac
            d = Vector((inward * math.sin(ang) * 0.85, math.sin(ang) * 0.35, -math.cos(ang)))
            pts.append(pts[-1] + d.normalized() * L)
        rr = [r * s, r * s * 0.95, r * s * 0.86, r * s * 0.72]
        parts.append(Mesh().path(pts, rr, segs=10, flat=0.9))
    # thumb from the front of the palm, angled forward and down toward the fingers
    t0 = Vector((x + inward * 0.006, 0.034 * s, wrist - 0.03 * s))
    t1 = t0 + Vector((inward * 0.008, 0.022, -0.026)) * s
    t2 = t1 + Vector((inward * 0.009, 0.012, -0.026)) * s
    t3 = t2 + Vector((inward * 0.008, 0.004, -0.02)) * s
    parts.append(Mesh().path([t0, t1, t2, t3], [0.014 * s, 0.0115 * s, 0.0098 * s, 0.0082 * s], segs=10))
    return solid(f'hand{side}', parts, voxel=0.0022, tris=460, smooth=4)


def neck(b, collar_z=1.42):
    r = BUILD[b]['neck']
    m = Mesh().loft([
        (collar_z, 0, -0.004, r * 1.18, r * 1.05, r * 1.15, 2.0),
        (1.48, 0, 0.0, r * 1.02, r * 0.98, r * 1.0, 2.0),
        (1.53, 0, 0.006, r * 0.98, r * 0.96, r * 0.98, 2.0),
        (1.585, 0, 0.01, r * 0.95, r * 0.92, r * 0.95, 2.0),
    ], segs=20)
    return finish(solid('neck', [m], voxel=0.004, tris=160), 'skin', rigid('body'))


def shoe(b, side, style='leather'):
    """Shoe from heel to toe: rounded upper, flat sole slab (dark leather / white trainer), front toward +Y."""
    s = BUILD[b]['foot']
    x = side * BUILD[b]['leg_x']
    up = Mesh()
    rings = []
    prof = ([(-0.085, 0.036, 0.075, 2.4), (-0.07, 0.044, 0.088, 2.6), (-0.03, 0.047, 0.096, 2.8), (0.02, 0.047, 0.09, 2.8),
             (0.07, 0.046, 0.072, 2.6), (0.11, 0.043, 0.058, 2.4), (0.145, 0.037, 0.047, 2.2), (0.168, 0.026, 0.038, 2.0),
             (0.178, 0.01, 0.03, 2.0)] if style != 'klash' else
            [(-0.08, 0.034, 0.07, 2.4), (-0.06, 0.042, 0.082, 2.6), (0.0, 0.046, 0.074, 2.6), (0.07, 0.044, 0.062, 2.4),
             (0.13, 0.034, 0.055, 2.2), (0.17, 0.022, 0.062, 2.0), (0.19, 0.008, 0.075, 2.0)])
    if style == 'trainer':
        prof = [(y, w * 1.08, t * 1.05, n) for y, w, t, n in prof]
    for y, w, top, n in prof:
        pts = []
        for k in range(20):
            t = 2 * math.pi * k / 20
            c, sn = se(t, n)
            z = 0.012 + (top - 0.012) * (0.5 + 0.5 * sn)
            pts.append((x + w * s * c, y * s, z))
        rings.append(pts)
    up.ring_faces(rings)
    # ankle opening collar: the trouser hem covers it, so only a short rise
    up.loft([(0.06, x, -0.035 * s, 0.038 * s, 0.04 * s, 0.04 * s, 2.0), (0.11, x, -0.03 * s, 0.036 * s, 0.038 * s, 0.038 * s, 2.0)], segs=16)
    upper = solid(f'shoe{side}', [up], voxel=0.003, tris=320, smooth=4)
    for v in upper.data.vertices:
        v.co.z = max(v.co.z, 0.012)
    pieces = [finish(upper, 'fixed' if style == 'klash' else 'shoes', rigid(f'leg{"L" if side < 0 else "R"}'), WHITE_KLASH if style == 'klash' else None)]
    if style != 'klash':
        sole = Mesh()
        srings = []
        for z in (0.0, 0.014 if style == 'leather' else 0.024):
            pts = []
            for k in range(20):
                t = 2 * math.pi * k / 20
                c, sn = se(t, 2.6)
                y = 0.048 + 0.135 * sn
                w = 0.05 if sn > -0.4 else 0.042
                if sn > 0.75:
                    w *= 1 - (sn - 0.75) * 1.4
                pts.append((x + w * s * c * (1.06 if style == 'trainer' else 1), (y + (0.004 if sn > 0 else -0.004)) * s, z))
            srings.append(pts)
        sole.ring_faces(srings)
        pieces.append(finish(plain(f'sole{side}', sole), 'fixed', rigid(f'leg{"L" if side < 0 else "R"}'),
                             SOLE_WHITE if style == 'trainer' else SOLE_DARK))
    return pieces


def leg_sections(b, loose=0.0, hem=0.07, flare=0.0):
    """One trouser leg (x = 0) from hem to crotch: (z, w, front, back)."""
    g = BUILD[b]['girth']
    h = BUILD[b]['hip']
    base = [(hem, 0.05, 0.052, 0.054), (0.16, 0.049, 0.05, 0.054), (0.3, 0.052, 0.05, 0.064), (0.4, 0.052, 0.05, 0.058),
            (0.5, 0.054, 0.057, 0.05), (0.62, 0.064, 0.064, 0.058), (0.74, 0.073 * h, 0.07, 0.07 * h), (0.86, 0.079 * h, 0.072, 0.08 * h)]
    out = []
    for z, w, f, bk in base:
        t = 1 - ramp(0.1, 0.86, z)  # looseness grows toward the hem
        l = loose * (0.35 + 0.65 * t) + flare * (1 - ramp(hem, 0.5, z))
        out.append((z, w * g + l, f * g + l, bk * g + l))
    return out


def trousers(b, loose=0.0, waist=0.98, stripe=False, part='bottom', belt=True):
    lx = BUILD[b]['leg_x']
    g = BUILD[b]['girth']
    h = BUILD[b]['hip']
    vols = []
    for side in (-1, 1):
        secs = leg_sections(b, loose)
        vols.append(Mesh().loft([(z, side * (lx + 0.004 * ramp(0.86, 0.1, z)), 0, w, f, bk, 2.2) for z, w, f, bk in secs], segs=24))
    ww = 0.158 * g * (1 + (h - 1) * 0.5)
    vols.append(Mesh().loft([
        (0.8, 0, -0.004, 0.13 * g * h, 0.075 * g, 0.08 * g * h, 2.4),
        (0.86, 0, -0.006, 0.158 * g * h, 0.088 * g, 0.1 * g * h, 2.6),
        (0.92, 0, -0.006, 0.162 * g * h, 0.094 * g, 0.098 * g * h, 2.6),
        (waist, 0, -0.004, ww, 0.096 * g, 0.088 * g, 2.6),
    ], segs=28))
    for side in (-1, 1):  # seat
        vols.append(Mesh().blob((side * 0.064 * h, -0.045, 0.84), 0.07 * h * g, 0.06 * g, 0.075))
    ob = solid('trousers', vols, voxel=0.004, tris=1000)
    pieces = [finish(ob, part, trouser_rig())]
    if belt:
        band = Mesh().loft([(waist - 0.035, 0, -0.004, ww + 0.006, 0.098 * g + 0.004, 0.09 * g + 0.004, 2.6),
                            (waist, 0, -0.004, ww + 0.004, 0.098 * g + 0.004, 0.09 * g + 0.004, 2.6)], segs=40)
        pieces.append(finish(plain('belt', band), 'shoes', rigid('body')))
        pieces.append(finish(plain('buckle', disc(ob, (0, 0.2, waist - 0.018), 0.014, 0.008, 4)), 'fixed', rigid('body'), (0.6, 0.58, 0.52)))
    if stripe:
        for side in (-1, 1):
            secs = leg_sections(b, loose)
            pts = [(side * (lx + w + 0.01), 0.0, z) for z, w, f, bk in secs[1:]] + [(side * 0.16 * g, 0.0, 0.94)]
            pieces.append(finish(plain('stripe', strip(ob, pts, 0.016)), 'accent', trouser_rig()))
    return pieces, ob


def torso_sections(b, grow=0.0):
    """Upper-body volume (z, cx, cy, w, front, back, squareness) from the hem up to the collar base."""
    g, sh, bust = BUILD[b]['girth'], BUILD[b]['shoulder'], BUILD[b]['bust']
    ax = BUILD[b]['arm_x']
    waist = 0.86 if b == 'woman' else 1.0
    secs = [
        (0.94, 0, -0.004, 0.16 * g, 0.1 * g, 0.094 * g, 2.6),
        (1.04, 0, -0.002, 0.158 * g * waist, 0.1 * g, 0.092 * g, 2.6),
        (1.14, 0, 0.002, 0.168 * g * (waist + (1 - waist) * 0.4), 0.108 * g, 0.096 * g, 2.8),
        (1.24, 0, 0.004, 0.186 * g * sh, 0.118 * g + bust * 0.012, 0.102 * g, 3.0),
        (1.3, 0, 0.002, ax - 0.025, 0.116 + bust * 0.006, 0.106, 3.0),
        (1.35, 0, -0.002, ax - 0.008, 0.108, 0.104, 2.8),
        (1.39, 0, -0.006, ax + 0.004, 0.096, 0.098, 2.3),
        (1.42, 0, -0.008, ax - 0.03, 0.082, 0.088, 2.1),
        (1.45, 0, -0.008, ax * 0.6, 0.068, 0.076, 2.1),
        (1.475, 0, -0.008, 0.085, 0.058, 0.064, 2.0),
        (1.49, 0, -0.008, 0.066, 0.052, 0.058, 2.0),
    ]
    return [(z, cx, cy, w + grow, f + grow, bk + grow, n) for z, cx, cy, w, f, bk, n in secs]


def top_volume(b, below=(), grow=0.0, above=0.0, folds=None):
    """Closed upper-body volume: extra sections `below` the torso (a hem, a skirt) plus the torso from `above` up, and a
    modest bust for women."""
    secs = list(below) + [t for t in torso_sections(b, grow=grow) if t[0] >= above]
    vols = [Mesh().loft(secs, segs=40, folds=folds and (folds[0], folds[1] + [0.0] * (len(secs) - len(folds[1]))))]
    if BUILD[b]['bust']:
        for side in (-1, 1):
            vols.append(Mesh().blob((side * 0.072, 0.07 + grow, 1.25), 0.058, 0.05, 0.055))
    return vols


def sleeve(b, side, end=0.9, grow=0.0, flare=0.0, cuff=None, part='top', colour=None, out=0.0):
    """Set-in sleeve from inside the shoulder cap to the cuff, the elbow slightly bent forward."""
    x = side * (BUILD[b]['arm_x'] + out)
    a = BUILD[b]['shoulder'] ** 0.5 * BUILD[b]['girth']
    raw = [(1.4, 0.0, 0.034, 2.0), (1.37, 0.0, 0.046, 2.0), (1.3, -0.002, 0.049, 2.0), (1.22, -0.002, 0.047, 2.0),
           (1.14, 0.0, 0.047, 2.0), (1.06, 0.008, 0.043, 2.0), (0.98, 0.014, 0.039, 2.0), (0.9, 0.018, 0.036, 2.0)]
    secs = []
    for z, dy, r, n in raw:
        if z < end - 0.01:
            break
        f = flare * ramp(1.15, end, z) ** 1.5 if flare else 0.0
        secs.append((z, x, dy, r * a + grow + f, r * a * 1.04 + grow + f, r * a * 1.04 + grow + f, n))
    z_end = secs[-1][0]
    if z_end > end + 0.005:
        last = secs[-1]
        secs.append((end, x, last[2] + 0.004, last[3] - 0.002, last[4] - 0.002, last[5] - 0.002, 2.0))
    top = (1.415, x - side * 0.012, 0.0, 0.012, 0.012, 0.012, 2.0)
    ob = solid(f'sleeve{side}', [Mesh().loft(list(reversed(secs)) + [top], segs=24)],
               voxel=0.0035, tris=420)
    limb = f'arm{"L" if side < 0 else "R"}'
    pieces = [finish(ob, part, rigid(limb), colour)]
    if cuff:
        last = secs[-1]
        c = Mesh().loft([(end - 0.012, x, last[2], last[3] + 0.002, last[4] + 0.002, last[5] + 0.002, 2.0),
                         (end + 0.02, x, last[2] - 0.002, last[3] + 0.003, last[4] + 0.003, last[5] + 0.003, 2.0)], segs=20)
        pieces.append(finish(plain('cuff', c), 'fixed' if isinstance(cuff, tuple) else cuff,
                             rigid(limb), cuff if isinstance(cuff, tuple) else None))
    if end > 0.93:  # bare forearm below a short sleeve
        fore = Mesh().loft([(0.87, x, 0.016, 0.03, 0.03, 0.03, 2.0), (0.98, x, 0.012, 0.035, 0.036, 0.036, 2.0),
                            (end + 0.02, x, 0.006, 0.04, 0.042, 0.042, 2.0)], segs=16)
        pieces.append(finish(solid('forearm', [fore], tris=200), 'skin', rigid(limb)))
    pieces.append(finish(hand(b, side), 'skin', rigid(limb)))
    return pieces


# ------------------------------------------------------------------------------------------------------ outfits

def open_jacket(b, hem, gaps, grow=0.012, tris=1400):
    """Jacket worn open: a thick shell with a front opening (`gaps`: half-angle per section, hem first)."""
    secs = [hem] + torso_sections(b, grow=grow)
    sheet = Mesh().loft(secs, segs=48, arc=gaps)
    return solid('jacket', [sheet], voxel=0.0035, tris=tris, shell=0.012), secs


def shirt_under(b, part='accent', colour=None, tris=600):
    shirt = solid('shirt', top_volume(b, grow=-0.004), tris=tris)
    return finish(shirt, part, rigid('body'), colour), shirt


def shirt_collar(part='accent', colour=None, spread=0.55):
    """Turned-down shirt collar: a band round the neck open at the front, its points spreading over the chest."""
    secs = [(1.44, 0, 0.0, 0.07, 0.068, 0.066, 2.2), (1.475, 0, 0.0, 0.064, 0.062, 0.064, 2.2), (1.5, 0, 0.002, 0.06, 0.058, 0.062, 2.2)]
    band = Mesh().loft(secs, segs=28, arc=[spread, spread * 0.75, spread * 0.6])
    return finish(solid('collar', [band], voxel=0.0025, tris=300, shell=0.005), part, rigid('body'), colour)


def front(target, z0, z1, y=0.25, x=0.0, n=10):
    """Points down the front centre of a piece (for zips, plackets, ties), top to bottom."""
    return [(x, y, z1 + (z0 - z1) * i / (n - 1)) for i in range(n)]


def shoes(b, style='leather'):
    out = []
    for side in (-1, 1):
        out += shoe(b, side, style)
    return out


def sleeves(b, **kw):
    out = []
    for side in (-1, 1):
        out += sleeve(b, side, **kw)
    return out


def m_modern_casual():
    b = 'man'
    out, _ = trousers(b)
    out += shoes(b)
    gaps = [0.36, 0.1, 0.08, 0.1, 0.14, 0.17, 0.2, 0.26, 0.36, 0.6, 0.9, 1.1]
    jacket, _ = open_jacket(b, (0.8, 0, -0.004, 0.178, 0.116, 0.108, 2.6), gaps)
    piece, shirt = shirt_under(b)
    out.append(piece)
    out.append(finish(jacket, 'top', rigid('body')))
    out.append(shirt_collar())
    for z in (1.02, 1.12, 1.22, 1.32):
        out.append(finish(plain('btn', disc(shirt, (0, 0.2, z), 0.005)), 'fixed', rigid('body'), BUTTON))
    out.append(neck(b))
    out += sleeves(b, grow=0.008, cuff='accent')
    return out


def m_formal():
    b = 'man'
    out, _ = trousers(b)
    out += shoes(b)
    gaps = [0.5, 0.12, 0.02, 0.1, 0.17, 0.2, 0.23, 0.28, 0.38, 0.6, 0.9, 1.1]
    jacket, _ = open_jacket(b, (0.78, 0, -0.004, 0.18, 0.118, 0.11, 2.6), gaps)
    piece, shirt = shirt_under(b, 'fixed', SHIRT_WHITE)
    out += [piece, finish(jacket, 'top', rigid('body')), shirt_collar('fixed', SHIRT_WHITE, 0.4)]
    # tie: knot under the collar, blade widening to the jacket's button point
    pts = front(shirt, 1.06, 1.43, n=12)
    out.append(finish(plain('tie', strip(shirt, pts, [0.03 + 0.045 * i / 11 for i in range(12)], 0.004)), 'accent', rigid('body')))
    knot = strip(shirt, front(shirt, 1.425, 1.462, n=4), [0.034, 0.03, 0.026, 0.02], 0.009)
    out.append(finish(plain('knot', knot), 'accent', rigid('body')))
    for z in (1.03, 0.94):
        out.append(finish(plain('btn', disc(jacket, (0, 0.3, z), 0.009, 0.004)), 'fixed', rigid('body'), BUTTON))
    # pocket square on the left breast
    out.append(finish(plain('square', strip(jacket, [(-0.13, 0.3, 1.3), (-0.07, 0.3, 1.305)], 0.016)), 'accent', rigid('body')))
    out.append(neck(b))
    out += sleeves(b, grow=0.009, cuff=SHIRT_WHITE)
    return out


def m_tracksuit():
    b = 'man'
    out, _ = trousers(b, loose=0.014, stripe=True, belt=False)
    out += shoes(b, 'trainer')
    band = (0.86, 0, -0.004, 0.16, 0.104, 0.098, 2.6)
    top = solid('top', [Mesh().loft([band, (0.9, 0, -0.004, 0.176, 0.114, 0.106, 2.6)] + torso_sections(b, grow=0.01), segs=40)], tris=1300)
    out.append(finish(top, 'top', rigid('body')))
    out.append(finish(plain('zip', strip(top, front(top, 0.87, 1.48, n=14), 0.007)), 'accent', rigid('body')))
    for side in (-1, 1):  # flank stripes
        pts = [(side * 0.25, 0.0, z) for z in (1.0, 1.1, 1.2, 1.3, 1.37)]
        out.append(finish(plain('flank', strip(top, pts, 0.016)), 'accent', rigid('body')))
    out.append(finish(solid('collar', [Mesh().loft([(1.44, 0, 0.0, 0.075, 0.07, 0.074, 2.2), (1.52, 0, 0.004, 0.066, 0.064, 0.068, 2.2)], segs=28)],
                            tris=300, shell=0.008), 'top', rigid('body')))
    out.append(neck(b))
    for side in (-1, 1):
        pieces = sleeve(b, side, grow=0.01, cuff=SHIRT_WHITE)
        x = side * (BUILD[b]['arm_x'] + 0.08)
        pts = [(x, 0.0, z) for z in (1.38, 1.3, 1.2, 1.1, 1.0, 0.93)]
        pieces.append(finish(plain('armstripe', strip(pieces[0], pts, 0.014)), 'accent', rigid(f'arm{"L" if side < 0 else "R"}')))
        out += pieces
    return out


def m_rank_choxa():
    b = 'man'
    # Rank: very full trousers gathered at the waist under the sash, tapering to a narrow ankle cuff.
    vols = []
    for side in (-1, 1):
        secs = [(0.07, 0.05, 0.056, 0.056), (0.13, 0.058, 0.064, 0.064), (0.24, 0.088, 0.094, 0.094), (0.42, 0.13, 0.12, 0.122),
                (0.6, 0.14, 0.135, 0.138), (0.74, 0.135, 0.13, 0.135), (0.88, 0.11, 0.1, 0.105)]
        vols.append(Mesh().loft([(z, side * 0.085, 0, w, f, bk, 2.0) for z, w, f, bk in secs], segs=28,
                                folds=(9, [0.0, 0.02, 0.06, 0.07, 0.07, 0.05, 0.02])))
    vols.append(Mesh().loft([(0.8, 0, 0, 0.2, 0.13, 0.14, 2.4), (0.92, 0, 0, 0.17, 0.11, 0.112, 2.4)], segs=32))
    rank = solid('rank', vols, voxel=0.005, tris=1300)
    out = [finish(rank, 'bottom', trouser_rig(0.97, 0.6))]
    out += shoes(b, 'klash')
    # Choxa: collarless short jacket tucked into the sash, the front overlapping to one side.
    choxa = solid('choxa', top_volume(b, grow=0.006, above=0.95), tris=1300)
    out.append(finish(choxa, 'top', rigid('body')))
    # Pishtên: thick wound sash in woven cream and red turns.
    turns = [(0.86, 0.94, SASH_CREAM, 0.19), (0.94, 0.98, SASH_RED, 0.19), (0.98, 1.02, SASH_CREAM, 0.188), (1.02, 1.07, SASH_RED, 0.18)]
    for z0, z1, colour, r in turns:
        m = Mesh().loft([(z0, 0, 0, r - 0.006, r * 0.66, r * 0.66, 2.6), ((z0 + z1) / 2, 0, 0, r, r * 0.7, r * 0.7, 2.6),
                         (z1, 0, 0, r - 0.006, r * 0.66, r * 0.66, 2.6)], segs=40, folds=(7, [0.0, 0.025, 0.0]))
        out.append(finish(plain('sash', m), 'fixed', rigid('body'), colour))
    out.append(neck(b, 1.44))
    out += sleeves(b, grow=0.006, cuff=WHITE_KLASH)
    return out


def f_kras():
    b = 'woman'
    # Kras: ankle-length dress, fitted bodice, A-line skirt with soft folds; the skirt sways about the waist.
    skirt = [(0.05, 0, 0, 0.3, 0.24, 0.25, 2.0), (0.3, 0, 0, 0.27, 0.215, 0.225, 2.0), (0.55, 0, 0, 0.24, 0.19, 0.2, 2.1),
             (0.78, 0, -0.004, 0.2, 0.15, 0.16, 2.3), (0.92, 0, -0.004, 0.16, 0.112, 0.112, 2.5)]
    dress = solid('dress', top_volume(b, skirt, above=1.0, folds=(11, [0.07, 0.06, 0.045, 0.02, 0.0])), voxel=0.0045, tris=1700)
    out = [finish(dress, 'bottom', hem_rig(0.95, 0.5))]
    out += shoes(b)
    # Hêlek: sleeveless open-front vest over the bodice in the accent colour.
    vs = [(z, cx, cy, w + 0.008, f + 0.008, bk + 0.008, n) for z, cx, cy, w, f, bk, n in torso_sections(b) if 1.0 <= z <= 1.45]
    vest = solid('vest', [Mesh().loft(vs, segs=44, arc=[0.3, 0.22, 0.2, 0.24, 0.3, 0.42, 0.6, 0.9][:len(vs)])], voxel=0.0035, tris=800, shell=0.008)
    out.append(finish(vest, 'accent', rigid('body')))
    belt = Mesh().loft([(0.985, 0, 0, 0.146, 0.104, 0.104, 2.5), (1.04, 0, 0, 0.142, 0.1, 0.1, 2.5)], segs=40)
    out.append(finish(plain('belt', belt), 'fixed', rigid('body'), GOLD))
    out.append(neck(b))
    out += sleeves(b, end=0.86, flare=0.045, part='bottom')
    return out


def f_modern():
    b = 'woman'
    out, _ = trousers(b, loose=0.018, part='bottom', belt=False)
    out += shoes(b)
    # A-line tunic to mid-thigh, short sleeves to the elbow.
    hem = [(0.66, 0, -0.01, 0.215, 0.15, 0.17, 2.3), (0.76, 0, -0.01, 0.205, 0.138, 0.16, 2.4), (0.86, 0, -0.008, 0.19, 0.124, 0.145, 2.5)]
    tunic = solid('tunic', top_volume(b, hem, grow=0.006), tris=1500)
    out.append(finish(tunic, 'top', hem_rig(0.9, 0.66)))
    out.append(neck(b))
    out += sleeves(b, end=1.12, grow=0.006)
    return out


def f_modern_hijab():
    b = 'woman'
    out, _ = trousers(b, loose=0.014, part='bottom', belt=False)
    out += shoes(b)
    # Long coat to mid-thigh with a button placket.
    hem = [(0.6, 0, -0.01, 0.215, 0.15, 0.17, 2.3), (0.75, 0, -0.01, 0.205, 0.14, 0.16, 2.4), (0.88, 0, -0.008, 0.19, 0.126, 0.142, 2.5)]
    coat = solid('coat', top_volume(b, hem, grow=0.01), tris=1500)
    out.append(finish(coat, 'top', hem_rig(0.92, 0.62)))
    out.append(finish(plain('placket', strip(coat, front(coat, 0.61, 1.4, n=14), 0.02, 0.002)), 'top', hem_rig(0.92, 0.62)))
    for z in (0.75, 0.9, 1.05, 1.2):
        out.append(finish(plain('btn', disc(coat, (0, 0.3, z), 0.008, 0.005)), 'fixed', hem_rig(0.92, 0.62), BUTTON))
    out.append(neck(b))
    out += sleeves(b, grow=0.01)
    return out


def f_abaya():
    b = 'woman'
    # Abaya: full-length loose robe with deep folds, an accent trim down the front; the hem sways.
    skirt = [(0.03, 0, 0, 0.29, 0.23, 0.23, 2.0), (0.3, 0, 0, 0.262, 0.205, 0.205, 2.0), (0.55, 0, 0, 0.238, 0.185, 0.185, 2.1),
             (0.75, 0, 0, 0.218, 0.165, 0.165, 2.2), (0.92, 0, -0.002, 0.2, 0.14, 0.14, 2.4)]
    robe = solid('robe', top_volume(b, skirt, grow=0.022, above=1.0, folds=(9, [0.06, 0.06, 0.05, 0.03, 0.0])), voxel=0.0045, tris=1700)
    out = [finish(robe, 'top', hem_rig(0.95, 0.45))]
    trim = front(robe, 0.08, 1.36, n=16)
    out.append(finish(plain('trim', strip(robe, trim, 0.016, 0.003)), 'accent', hem_rig(0.95, 0.45)))
    out += shoes(b)
    out.append(neck(b))
    out += sleeves(b, flare=0.02, out=0.016, grow=0.012)
    return out


def k_child():
    b = 'child'
    out, _ = trousers(b, loose=0.006, belt=False)
    out += shoes(b, 'trainer')
    hem = [(0.86, 0, -0.004, 0.182, 0.118, 0.112, 2.6)]
    shirt = solid('tshirt', top_volume(b, hem, grow=0.008), tris=1200)
    out.append(finish(shirt, 'top', rigid('body')))
    out.append(neck(b))
    out += sleeves(b, end=1.15, grow=0.012)
    return out


OUTFITS = {f.__name__: f for f in (m_modern_casual, m_formal, m_tracksuit, m_rank_choxa, f_kras, f_modern, f_modern_hijab, f_abaya, k_child)}


# ------------------------------------------------------------------------------------------------------- driver

def collider():
    c = bmesh.new()
    c.faces.new([c.verts.new(p) for p in ((0, 0, 0), (0.01, 0, 0), (0, 0.01, 0))])
    me = bpy.data.meshes.new('Collider')
    c.to_mesh(me)
    c.free()
    bpy.data.collections['Collider'].objects.link(bpy.data.objects.new('Collider', me))


def build(outfit):
    bpy.ops.wm.read_homefile(use_empty=True)
    MATS.clear()
    cid = f'body_{outfit}'
    scene_setup(cid)
    pieces = OUTFITS[outfit]()
    collider()
    tris = sum(len(p.data.polygons) for p in pieces)
    if os.environ.get('NO_EXPORT') != '1':
        os.environ['LANDMARK_ID'] = cid
        path = os.path.join(HERE, 'export_landmark.py')
        exec(compile(open(path).read(), path, 'exec'), {'__name__': '__main__', '__file__': path})
    out = os.path.expanduser('~/Documents/SlemaniLandmarks')
    os.makedirs(out, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out, f'{cid}.blend'))
    print(cid, tris, 'faces')


args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
for o in args or list(OUTFITS):
    build(o)
