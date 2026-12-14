"""Builds the traffic vehicles in Blender (generic regional classes, no brands or logos) and dumps each for
`npm run landmark car_<id>`: sedan, sedan taxi, SUV, pickup and minibus at the game's TRAFFIC_MODEL_DIMENSIONS.

Frame: Blender +Y = the car's front (game −Z), Z up, wheels on z = 0, centred on the origin. Each material carries
`game_part` (game/factories/meshKit Part): 2 = body paint and 5 = accent (taxi sign / stripe) are coloured per
car by the traffic system; everything else (glass, tyres, rims, lights, trim) keeps its fixed colour.

    Blender -b --factory-startup -P tools/landmarks/build_cars.py
"""
import math
import os
import sys

import bpy
import bmesh
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from blender_kit import Builder, scene_setup  # noqa: E402

COLOURS = {
    'Paint': (0.8, 0.8, 0.8),
    'Accent': (0.8, 0.8, 0.8),
    'Glass': (0.06, 0.09, 0.12),
    'Tyre': (0.03, 0.03, 0.03),
    'Rim': (0.74, 0.75, 0.78),
    'Hub': (0.3, 0.3, 0.32),
    'Trim': (0.1, 0.1, 0.11),
    'Liner': (0.015, 0.015, 0.015),
    'Grille': (0.04, 0.04, 0.045),
    'Head': (1.0, 0.96, 0.8),
    'Tail': (0.85, 0.04, 0.04),
    'Amber': (1.0, 0.58, 0.06),
    'Plate': (0.88, 0.88, 0.84),
    'Seam': (0.08, 0.08, 0.09),
    'Chrome': (0.8, 0.8, 0.82),
}
PARTS = {'Paint': 2, 'Accent': 5}
ROUGH = {'Glass': 0.1, 'Chrome': 0.2, 'Paint': 0.35}


def lerp_profile(prof, y):
    """Piecewise-linear profile [(y, value)] sorted by y."""
    if y <= prof[0][0]:
        return prof[0][1]
    for (y0, v0), (y1, v1) in zip(prof, prof[1:]):
        if y <= y1:
            t = (y - y0) / max(1e-6, y1 - y0)
            return v0 + (v1 - v0) * t
    return prof[-1][1]


SPECS = {
    'sedan': dict(
        nose=0.42,
        L=4.55, W=1.78, wheelR=0.31, axles=(-1.35, 1.35), clearance=0.16, n=3.2,
        top=[(-2.275, 0.6), (-2.18, 0.88), (-1.6, 0.97), (-1.3, 0.99), (1.05, 0.95), (1.9, 0.82), (2.275, 0.62)],
        cabin=(-1.3, 1.05), roof=[(-1.3, 0.99), (-0.82, 1.4), (0.3, 1.46), (1.05, 0.95)],
        roofW=0.66, beltW=0.8, pillars=(-1.25, -0.05, 0.98), doors=(-0.62, 0.35, 1.0), bumperTrim=False,
    ),
    'suv': dict(
        nose=0.3,
        L=4.95, W=1.98, wheelR=0.39, axles=(-1.45, 1.45), clearance=0.25, n=5.0,
        top=[(-2.475, 0.82), (-2.42, 1.12), (1.25, 1.12), (2.2, 1.06), (2.475, 0.86)],
        cabin=(-2.36, 1.25), roof=[(-2.36, 1.12), (-2.3, 1.84), (0.55, 1.9), (1.25, 1.12)],
        roofW=0.86, beltW=0.94, pillars=(-2.3, -0.75, 0.25, 1.18), doors=(-0.75, 0.3, 1.2), bumperTrim=True,
    ),
    'pickup': dict(
        nose=0.3,
        L=5.3, W=1.86, wheelR=0.38, axles=(-1.6, 1.55), clearance=0.24, n=4.5,
        top=[(-2.65, 0.82), (-2.6, 1.08), (1.15, 1.08), (2.3, 1.0), (2.65, 0.8)],
        cabin=(-0.75, 1.15), roof=[(-0.75, 1.08), (-0.68, 1.78), (0.45, 1.8), (1.15, 1.08)],
        roofW=0.78, beltW=0.88, pillars=(-0.7, 0.2, 1.1), doors=(-0.7, 0.2, 1.1), bumperTrim=True,
        bed=(-2.58, -0.82),
    ),
    'minibus': dict(
        nose=0.25,
        L=7.0, W=2.05, wheelR=0.38, axles=(-2.3, 1.95), clearance=0.25, n=6.0,
        top=[(-3.5, 1.4), (3.3, 1.45), (3.5, 1.15)],
        cabin=(-3.45, 3.3), roof=[(-3.45, 1.45), (-3.4, 2.55), (2.55, 2.6), (3.3, 1.45)],
        roofW=0.98, beltW=1.0, pillars=(-3.4, -2.2, -1.0, 0.2, 1.4, 2.5), doors=(2.55,), bumperTrim=True,
    ),
}


def width_at(spec, y):
    hl = spec['L'] / 2
    return spec['W'] / 2 * (1 - 0.1 * (abs(y) / hl) ** 4)


def arch_bottom(spec, y):
    """Lower edge of the body: the clearance, raised in an arch over each wheel."""
    R = spec['wheelR'] * 1.12
    z = spec['clearance']
    for a in spec['axles']:
        d = abs(y - a)
        if d < R:
            z = max(z, spec['wheelR'] + math.sqrt(R * R - d * d) * 0.95)
    return z


def section(spec, y, z0, z1, w, n, segs=24):
    """Superellipse cross-section (x, z) from z0 to z1, half-width w."""
    zc, h = (z0 + z1) / 2, (z1 - z0) / 2
    pts = []
    for k in range(segs):
        t = 2 * math.pi * k / segs
        c, s = math.cos(t), math.sin(t)
        x = w * math.copysign(abs(c) ** (2 / n), c)
        z = zc + h * math.copysign(abs(s) ** (2 / n), s)
        pts.append(Vector((x, y, z)))
    return pts


def face_mat_lower(spec, c, nrm):
    """Material of a lower-body face from where it is: lights, grille, bumpers and plate come from the body."""
    x, y, z = abs(c.x), c.y, c.z
    w = spec['W'] / 2 * 0.85
    if nrm.y > 0.55:  # front
        if 0.62 * w < x and z > lerp_profile(spec['top'], y) - 0.2 and z < lerp_profile(spec['top'], y) - 0.04:
            return 'Head'
        if x < 0.55 * w and spec['clearance'] + 0.2 < z < lerp_profile(spec['top'], y) - 0.06:
            return 'Grille'
        if z < spec['clearance'] + 0.22:
            return 'Trim' if spec['bumperTrim'] else 'Paint'
        if x < 0.18 and z < spec['clearance'] + 0.36:
            return 'Plate'
    if nrm.y < -0.55:  # rear
        top = lerp_profile(spec['top'], y)
        if 0.6 * w < x and top - 0.24 < z < top - 0.04:
            return 'Tail'
        if x < 0.2 and top - 0.48 < z < top - 0.3:
            return 'Plate'
        if z < spec['clearance'] + 0.2:
            return 'Trim' if spec['bumperTrim'] else 'Paint'
    if abs(nrm.x) > 0.5 and z < arch_bottom(spec, y) + 0.12 and spec['bumperTrim']:
        return 'Trim'
    return 'Paint'


def rounding(spec, y):
    """0 at the very nose / tail, 1 once `nose` metres in: the ends curve round in plan and elevation."""
    hl = spec['L'] / 2
    d = hl - abs(y)
    r = spec['nose']
    if d >= r:
        return 1.0
    t = 1 - d / r
    return math.sqrt(max(0.0, 1 - t * t))


def body(b, spec):
    hl = spec['L'] / 2
    r = spec['nose']
    # denser stations where the ends curve round
    ys = sorted(set([-hl + r * (1 - math.cos(math.pi / 2 * k / 8)) for k in range(9)]
                    + [-hl + r + (spec['L'] - 2 * r) * i / 44 for i in range(45)]
                    + [hl - r * (1 - math.cos(math.pi / 2 * k / 8)) for k in range(9)]))
    rings = []
    for y in ys:
        f = rounding(spec, y)
        z0 = arch_bottom(spec, y)
        z1 = max(lerp_profile(spec['top'], y), z0 + 0.05)
        mid = (z0 + z1) / 2
        fz = 0.55 + 0.45 * f
        fw = 0.7 + 0.3 * f
        rings.append(section(spec, y, mid - (mid - z0) * fz, mid + (z1 - mid) * fz, width_at(spec, y) * fw, spec['n']))
    for r0, r1 in zip(rings, rings[1:]):
        for k in range(len(r0)):
            j = (k + 1) % len(r0)
            # wound so the normal points out of the body
            q = [r0[k], r1[k], r1[j], r0[j]]
            c = sum(q, Vector()) / 4
            nrm = (q[1] - q[0]).cross(q[3] - q[0]).normalized()
            b.face([tuple(p) for p in q], face_mat_lower(spec, c, nrm))
    b.face([tuple(p) for p in rings[0][::-1]], 'Paint')
    b.face([tuple(p) for p in rings[-1]], 'Paint')
    # wheel arch liners: dark discs just inside each side, filling the notch
    for a in spec['axles']:
        for side in (-1, 1):
            x = side * (width_at(spec, a) - 0.03)
            R = spec['wheelR'] * 1.1
            pts = [(x, a + R * math.cos(t), spec['wheelR'] + R * math.sin(t)) for t in [math.pi * k / 10 for k in range(11)]]
            pts = pts if side > 0 else pts[::-1]
            b.face(pts, 'Liner')


def cabin(b, spec):
    y0, y1 = spec['cabin']
    ys = [y0 + (y1 - y0) * i / 30 for i in range(31)]
    rings = []
    for y in ys:
        belt = lerp_profile(spec['top'], y) - 0.01
        roof = lerp_profile(spec['roof'], y)
        wb = spec['beltW'] * width_at(spec, y) / (spec['W'] / 2)
        wr = spec['roofW'] * width_at(spec, y) / (spec['W'] / 2)
        h = max(0.02, roof - belt)
        r = min(0.08, h * 0.3)
        # trapezoid ring with rounded roof corners, counter-clockwise seen from the front
        pts = [Vector((-wb, y, belt)), Vector((wb, y, belt)), Vector((wr, y, roof - r)), Vector((wr - r * 0.6, y, roof)),
               Vector((-(wr - r * 0.6), y, roof)), Vector((-wr, y, roof - r))]
        rings.append(pts)
    pil = spec['pillars']
    for i, (r0, r1) in enumerate(zip(rings, rings[1:])):
        ym = (ys[i] + ys[i + 1]) / 2
        for k in range(len(r0)):
            j = (k + 1) % len(r0)
            if k == 0:
                continue  # the belt edge sits on the body
            q = [r0[k], r1[k], r1[j], r0[j]]
            nrm = (q[1] - q[0]).cross(q[3] - q[0]).normalized()
            if nrm.z > 0.8:
                mat = 'Paint'  # roof
            elif abs(nrm.x) > 0.5:
                mat = 'Paint' if any(abs(ym - p) < 0.05 for p in pil) else 'Glass'
            else:
                c = sum(q, Vector()) / 4
                mat = 'Paint' if abs(c.x) > 0.82 * max(abs(r0[k].x), abs(r0[j].x), 0.1) else 'Glass'
            b.face([tuple(p) for p in q], mat)
    b.face([tuple(p) for p in rings[0]], 'Glass')
    b.face([tuple(p) for p in rings[-1][::-1]], 'Glass')


def wheels(b, spec):
    R = spec['wheelR']
    for a in spec['axles']:
        for side in (-1, 1):
            xo = side * (width_at(spec, a) - 0.02)
            xi = side * (width_at(spec, a) - 0.24)
            segs = 18
            prof = [(xi, R * 0.8), (xi + side * 0.01, R * 0.97), (xi + side * 0.03, R), (xo - side * 0.03, R), (xo - side * 0.01, R * 0.97), (xo, R * 0.8)]
            rings = [[(x, a + r * math.cos(2 * math.pi * k / segs), R + r * math.sin(2 * math.pi * k / segs)) for k in range(segs)] for x, r in prof]
            for r0, r1 in zip(rings, rings[1:]):
                for k in range(segs):
                    jj = (k + 1) % segs
                    q = [r0[k], r0[jj], r1[jj], r1[k]]
                    b.face(q if side > 0 else q[::-1], 'Tyre')
            # outer face: dark well, rim ring, five spokes, hub
            disc = lambda r, dx: [(xo + side * dx, a + r * math.cos(2 * math.pi * k / segs), R + r * math.sin(2 * math.pi * k / segs)) for k in range(segs)]
            well = disc(R * 0.8, 0.0)
            b.face(well[::-1] if side > 0 else well, 'Liner')
            outer, inner = disc(R * 0.66, 0.004), disc(R * 0.56, 0.004)
            for k in range(segs):
                jj = (k + 1) % segs
                q = [inner[k], inner[jj], outer[jj], outer[k]]
                b.face(q[::-1] if side > 0 else q, 'Rim')
            for s in range(5):
                t = 2 * math.pi * s / 5 + 0.3
                tw = 0.11
                p = lambda r, dt: (xo + side * 0.006, a + r * math.cos(t + dt), R + r * math.sin(t + dt))
                q = [p(R * 0.14, -tw * 2), p(R * 0.14, tw * 2), p(R * 0.57, tw), p(R * 0.57, -tw)]
                b.face(q[::-1] if side > 0 else q, 'Rim')
            hub = disc(R * 0.15, 0.008)
            b.face(hub[::-1] if side > 0 else hub, 'Hub')


def details(b, spec, taxi):
    hl = spec['L'] / 2

    def side_quad(side, y0, y1, z0, z1, mat, out=0.004):
        pts = []
        for y, z in ((y0, z0), (y1, z0), (y1, z1), (y0, z1)):
            pts.append((side * (width_at(spec, y) + out), y, z))
        b.face(pts if side > 0 else pts[::-1], mat)

    for side in (-1, 1):
        for yd in spec['doors']:
            zb = arch_bottom(spec, yd) + 0.06
            side_quad(side, yd - 0.006, yd + 0.006, zb, lerp_profile(spec['top'], yd) - 0.03, 'Seam')
            # door handle just behind each seam
            zh = lerp_profile(spec['top'], yd) - 0.12
            side_quad(side, yd - 0.2, yd - 0.07, zh, zh + 0.03, 'Chrome' if not spec['bumperTrim'] else 'Trim', 0.012)
        # side mirror at the windshield base
        ym = spec['cabin'][1] - 0.15
        zm = lerp_profile(spec['top'], ym) + 0.05
        x0 = side * (width_at(spec, ym) * spec['beltW'] / (spec['W'] / 2))
        x1 = x0 + side * 0.17
        pts = [(x0, ym, zm), (x1, ym, zm), (x1, ym, zm + 0.11), (x0, ym, zm + 0.11)]
        b.face(pts if side > 0 else pts[::-1], 'Paint')
        back = [(x0, ym - 0.07, zm), (x1, ym - 0.07, zm), (x1, ym - 0.07, zm + 0.11), (x0, ym - 0.07, zm + 0.11)]
        b.face(back[::-1] if side > 0 else back, 'Glass')
        top = [(x0, ym - 0.07, zm + 0.11), (x1, ym - 0.07, zm + 0.11), (x1, ym, zm + 0.11), (x0, ym, zm + 0.11)]
        b.face(top if side > 0 else top[::-1], 'Paint')
        # amber side repeater on the front wing
        yr = spec['axles'][1] + spec['wheelR'] * 1.3
        zr = lerp_profile(spec['top'], yr) - 0.1
        side_quad(side, yr, yr + 0.06, zr, zr + 0.025, 'Amber', 0.006)
        if taxi:
            # plain stripe along the doors (accent colour)
            z = lerp_profile(spec['top'], 0) - 0.3
            side_quad(side, spec['cabin'][0] + 0.1, spec['cabin'][1] - 0.1, z, z + 0.07, 'Accent', 0.006)
    if 'bed' in spec:
        y0, y1 = spec['bed']
        z = lerp_profile(spec['top'], y0) + 0.004
        w = spec['W'] / 2 - 0.09
        b.face([(-w, y0, z), (w, y0, z), (w, y1, z), (-w, y1, z)], 'Liner')
    if taxi:
        # roof sign
        y = (spec['cabin'][0] + spec['cabin'][1]) / 2 - 0.1
        z = lerp_profile(spec['roof'], y)
        x0, x1, y0, y1, z0, z1 = -0.32, 0.32, y - 0.12, y + 0.12, z, z + 0.16
        v = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
        for f in ((4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)):
            b.face([v[i] for i in f], 'Accent')


def build(model, taxi):
    spec = SPECS[model]
    bpy.ops.wm.read_homefile(use_empty=True)
    cid = f'car_{model}_taxi' if taxi else f'car_{model}'
    scene_setup(cid)
    b = Builder(COLOURS, {}, 1, ROUGH)
    body(b, spec)
    cabin(b, spec)
    wheels(b, spec)
    details(b, spec, taxi)
    ob = b.finish(cid, bpy.data.collections['Export'])
    # smooth panels, sharp creases (and material borders stay crisp through the split corner normals)
    ob.data.shade_smooth()
    ob.data.set_sharp_from_angle(angle=math.radians(38))
    for m in ob.data.materials:
        if m.name in PARTS:
            m['game_part'] = PARTS[m.name]
    # token collider (vehicles collide through their own physics bodies)
    c = bmesh.new()
    c.faces.new([c.verts.new(p) for p in ((0, 0, 0), (0.01, 0, 0), (0, 0.01, 0))])
    me = bpy.data.meshes.new('Collider')
    c.to_mesh(me)
    c.free()
    bpy.data.collections['Collider'].objects.link(bpy.data.objects.new('Collider', me))
    os.environ['LANDMARK_ID'] = cid
    path = os.path.join(HERE, 'export_landmark.py')
    exec(compile(open(path).read(), path, 'exec'), {'__name__': '__main__', '__file__': path})
    out = os.path.expanduser('~/Documents/SlemaniLandmarks')
    os.makedirs(out, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out, f'{cid}.blend'))
    print(cid, len(ob.data.polygons), 'faces')


for model, taxi in (('sedan', False), ('sedan', True), ('suv', False), ('pickup', False), ('minibus', False)):
    build(model, taxi)
