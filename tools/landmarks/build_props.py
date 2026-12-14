"""Builds the street prop library in Blender (the units chunks instance, see manifest.propTypes) and dumps each as
`prop_<name>` for `npm run landmark prop_<name>`: three trees, the street lamp and four rooftop water tanks.

Same frame and size as the baked units (tools/city/11-chunk-bake.ts): origin at the base, unit scale (tanks r 0.65 m,
h 1.3 m), lamp arm reaching over the road along game −Z (Blender +Y). Colours are the vertex colours the facade
shader reads: foliage must stay green enough to be recognised as leaves, and the lamp lens keeps the exact
`STREET_LIGHTS.headVertexColor` that switches its glow on at night.

    Blender -b --factory-startup -P tools/landmarks/build_props.py
"""
import math
import os
import random
import sys

import bpy
import bmesh

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from blender_kit import Builder, scene_setup  # noqa: E402

LAMP_LENS = (0.95, 0.92, 0.8)
TANKS = [(0.92, 0.92, 0.9), (0.2, 0.38, 0.62), (0.72, 0.73, 0.74), (0.9, 0.86, 0.6)]
CROWNS = [(0.27, 0.42, 0.18), (0.34, 0.47, 0.2), (0.16, 0.3, 0.14)]


def icosphere(subdiv=1):
    t = (1 + 5 ** 0.5) / 2
    v = [(-1, t, 0), (1, t, 0), (-1, -t, 0), (1, -t, 0), (0, -1, t), (0, 1, t), (0, -1, -t), (0, 1, -t),
         (t, 0, -1), (t, 0, 1), (-t, 0, -1), (-t, 0, 1)]
    v = [tuple(c / math.sqrt(sum(x * x for x in p)) for c in p) for p in v]
    f = [(0, 11, 5), (0, 5, 1), (0, 1, 7), (0, 7, 10), (0, 10, 11), (1, 5, 9), (5, 11, 4), (11, 10, 2), (10, 7, 6),
         (7, 1, 8), (3, 9, 4), (3, 4, 2), (3, 2, 6), (3, 6, 8), (3, 8, 9), (4, 9, 5), (2, 4, 11), (6, 2, 10),
         (8, 6, 7), (9, 8, 1)]
    for _ in range(subdiv):
        cache = {}

        def mid(a, b):
            key = (min(a, b), max(a, b))
            if key not in cache:
                p = [(v[a][i] + v[b][i]) / 2 for i in range(3)]
                n = math.sqrt(sum(c * c for c in p))
                v.append(tuple(c / n for c in p))
                cache[key] = len(v) - 1
            return cache[key]

        nf = []
        for a, b, c in f:
            ab, bc, ca = mid(a, b), mid(b, c), mid(c, a)
            nf += [(a, ab, ca), (b, bc, ab), (c, ca, bc), (ab, bc, ca)]
        f = nf
    return v, f


def blob(b, cx, cy, cz, rx, ry, rz, mat, rng, rough=0.18, subdiv=1):
    """Irregular leaf clump: a jittered icosphere."""
    v, f = icosphere(subdiv)
    pts = []
    for x, y, z in v:
        k = 1 + rng.uniform(-rough, rough)
        pts.append((cx + x * rx * k, cy + y * ry * k, cz + z * rz * k))
    for a, bb, c in f:
        b.face([pts[a], pts[bb], pts[c]], mat)


def tube(b, p0, p1, r0, r1, mat, sides=7):
    """Tapered prism between two points (trunks, branches, poles)."""
    import mathutils
    a, c = mathutils.Vector(p0), mathutils.Vector(p1)
    d = (c - a).normalized()
    u = d.orthogonal().normalized()
    w = d.cross(u)
    ring = lambda o, r: [o + (u * math.cos(2 * math.pi * k / sides) + w * math.sin(2 * math.pi * k / sides)) * r for k in range(sides)]
    lo, hi = ring(a, r0), ring(c, r1)
    for k in range(sides):
        j = (k + 1) % sides
        b.face([tuple(lo[k]), tuple(lo[j]), tuple(hi[j]), tuple(hi[k])], mat)
    b.face([tuple(p) for p in hi], mat)


def broadleaf(b, rng, height, spread, clumps):
    lean = (rng.uniform(-0.15, 0.15), rng.uniform(-0.15, 0.15))
    fork = (lean[0], lean[1], height * 0.42)
    tube(b, (0, 0, 0), fork, 0.21, 0.15, 'Bark')
    cz = height * 0.68
    # main branches from the fork toward the crown's lobes
    for k in range(3):
        a = 2 * math.pi * k / 3 + rng.uniform(-0.4, 0.4)
        tip = (fork[0] + math.cos(a) * spread * 0.55, fork[1] + math.sin(a) * spread * 0.55, cz + rng.uniform(-0.3, 0.4))
        tube(b, fork, tip, 0.12, 0.05, 'Bark', 5)
    for k in range(clumps):
        a = rng.uniform(0, 2 * math.pi)
        r = spread * math.sqrt(rng.uniform(0.15, 1.0)) * 0.75
        h = cz + rng.uniform(-0.6, 1.1) * (height - cz) * 0.8
        s = rng.uniform(0.8, 1.35) * spread * 0.42
        mat = rng.choice(['Leaf0', 'Leaf1', 'Leaf2'])
        blob(b, fork[0] + math.cos(a) * r, fork[1] + math.sin(a) * r, h, s, s, s * 0.8, mat, rng)
    # crown core so no daylight shows through the middle
    blob(b, fork[0], fork[1], cz + 0.3, spread * 0.6, spread * 0.6, (height - cz) * 0.7, 'Leaf1', rng, 0.1)


def conifer(b, rng):
    tube(b, (0, 0, 0), (0, 0, 7.5), 0.17, 0.06, 'Bark')
    tiers = 6
    for k in range(tiers):
        z = 1.4 + k * 1.0
        r = 1.7 * (1 - k / (tiers + 0.5)) + 0.2
        sides = 9
        ring = [(r * math.cos(2 * math.pi * i / sides + k), r * math.sin(2 * math.pi * i / sides + k), z) for i in range(sides)]
        apex = (0, 0, z + 1.5)
        mat = 'Leaf2' if k % 2 else 'Leaf1'
        for i in range(sides):
            j = (i + 1) % sides
            b.face([ring[i], ring[j], apex], mat)
            b.face([ring[j], ring[i], (0, 0, z - 0.1)], 'Leaf2')


def lamp(b):
    tube(b, (0, 0, 0), (0, 0, 0.5), 0.26, 0.26, 'Base', 10)
    tube(b, (0, 0, 0.5), (0, 0, 7.6), 0.12, 0.075, 'Steel', 10)
    # curved arm over the road (+Y in Blender = game −Z)
    pts = [(0, 0, 7.6)]
    for k in range(1, 9):
        t = k / 8
        a = t * math.pi / 2
        pts.append((0, 1.0 * (1 - math.cos(a)) + 0.7 * t, 7.6 + 0.45 * math.sin(a)))
    for p0, p1 in zip(pts, pts[1:]):
        tube(b, p0, p1, 0.065, 0.06, 'Steel', 8)
    hx, hy, hz = pts[-1]
    # slim LED head: grey housing, the lens on its underside
    x0, x1, y0, y1, z0, z1 = -0.17, 0.17, hy - 0.05, hy + 0.62, hz - 0.12, hz + 0.02
    v = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    for f, m in (((4, 5, 6, 7), 'Housing'), ((0, 1, 5, 4), 'Housing'), ((1, 2, 6, 5), 'Housing'), ((2, 3, 7, 6), 'Housing'), ((3, 0, 4, 7), 'Housing')):
        b.face([v[i] for i in f], m)
    lens = [(x0 + 0.03, y0 + 0.04, z0 - 0.005), (x0 + 0.03, y1 - 0.04, z0 - 0.005), (x1 - 0.03, y1 - 0.04, z0 - 0.005), (x1 - 0.03, y0 + 0.04, z0 - 0.005)]
    b.face(lens, 'Lens')
    b.face([v[0], v[3], v[2], v[1]], 'Housing')


def tank(b, colour_name):
    sides = 8
    r, h = 0.65, 1.3
    prof = [(r * 0.96, 0.0), (r, 0.04)]
    for k in range(1):
        z = 0.6
        prof += [(r, z), (r * 1.03, z + 0.04), (r, z + 0.09)]
    prof += [(r, h - 0.05), (r * 0.6, h + 0.08), (r * 0.22, h + 0.16), (0, h + 0.2)]
    b.lathe(0, 0, [(rr, zz) for rr, zz in prof], colour_name, segs=sides, caps=True)
    # inlet pipe stub
    tube(b, (r * 0.7, 0, h - 0.1), (r * 1.15, 0, h - 0.1), 0.035, 0.035, 'Pipe', 4)


def export(cid, colours, jitter, build):
    bpy.ops.wm.read_homefile(use_empty=True)
    scene_setup(cid)
    b = Builder(colours, jitter, hash(cid) & 0xFFFF)
    build(b)
    ob = b.finish(cid, bpy.data.collections['Export'])
    ob.data.shade_smooth()
    ob.data.set_sharp_from_angle(angle=math.radians(50))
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


def main():
    for i, crown in enumerate(CROWNS):
        rng = random.Random(100 + i)
        colours = {
            'Bark': (0.36, 0.27, 0.19),
            'Leaf0': tuple(c * 0.85 for c in crown),
            'Leaf1': crown,
            'Leaf2': (crown[0] * 1.1, crown[1] * 1.12, crown[2] * 1.05),
        }
        if i == 2:
            export('prop_tree_2', colours, {'Leaf1': 0.08, 'Leaf2': 0.08, 'Bark': 0.05}, lambda b, rng=rng: conifer(b, rng))
        else:
            height, spread, clumps = (6.0, 2.4, 6) if i == 0 else (7.2, 2.7, 7)
            export(f'prop_tree_{i}', colours, {'Leaf0': 0.1, 'Leaf1': 0.1, 'Leaf2': 0.1, 'Bark': 0.06},
                   lambda b, rng=rng, h=height, s=spread, c=clumps: broadleaf(b, rng, h, s, c))
    export('prop_lamp', {'Steel': (0.62, 0.64, 0.66), 'Base': (0.5, 0.5, 0.5), 'Housing': (0.35, 0.36, 0.38), 'Lens': LAMP_LENS},
           {'Steel': 0.03}, lamp)
    for i, colour in enumerate(TANKS):
        export(f'prop_tank_{i}', {'Body': colour, 'Pipe': (0.85, 0.85, 0.83)}, {'Body': 0.02},
               lambda b: tank(b, 'Body'))


main()
