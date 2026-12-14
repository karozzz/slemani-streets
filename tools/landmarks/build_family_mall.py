"""Builds Family Mall in Blender on its game footprint, after reference photos (docs/landmarks-brief.md,
"family_mall"): a long low box clad in silver perforated panels, big red curved drums wrapping the entrances on the
road side, a glazed central entrance with a canopy, a green-glass geodesic dome over the centre court, white
barrel-vault skylights along the roof, and a tall sign pylon with blank panels. No names or logos (CLAUDE.md).
Run headless via run.py.
"""
import math

import bpy
from blender_kit import Builder, Edge, ccw, collider, load_frame, ring, scene_setup

FRAME = load_frame()
COLOURS = {
    'Panel': (0.55, 0.56, 0.57),
    'Seam': (0.3, 0.31, 0.32),
    'Red': (0.55, 0.02, 0.03),
    'Glass': (0.06, 0.09, 0.1),
    'DomeGlass': (0.12, 0.2, 0.16),
    'Rib': (0.8, 0.8, 0.78),
    'Canopy': (0.75, 0.75, 0.73),
    'Roof': (0.45, 0.46, 0.47),
    'Base': (0.35, 0.35, 0.34),
    'Blank': (0.85, 0.85, 0.82),
}
JITTER = {'Panel': 0.08, 'Roof': 0.04, 'Red': 0.03, 'Base': 0.04}
ROUGH = {'Red': 0.4, 'Panel': 0.45, 'Rib': 0.5}
TOP = 22.0
BASE = -6.0  # the site slopes ~6 m across


def drum(b, e, u, radius, height, sweep=1.4):
    """A red curved drum bulging out of the facade at u (part cylinder, axis vertical)."""
    cx, cy = e.p(u, 0, -radius * 0.45)[:2]
    a0 = math.atan2(e.n.y, e.n.x) - sweep
    segs = 18
    pts = [(cx + radius * math.cos(a0 + 2 * sweep * k / segs), cy + radius * math.sin(a0 + 2 * sweep * k / segs)) for k in range(segs + 1)]
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        b.face([(x0, y0, BASE), (x1, y1, BASE), (x1, y1, height), (x0, y0, height)], 'Red')
        # top lip slopes back to the facade
        b.face([(x0, y0, height), (x1, y1, height), (cx + (x1 - cx) * 0.6, cy + (y1 - cy) * 0.6, height + 1.2), (cx + (x0 - cx) * 0.6, cy + (y0 - cy) * 0.6, height + 1.2)], 'Red')


def facade(b, e, front):
    L = e.len
    e.wall(0, L, BASE, 1.0, 0.03, 'Base')
    # silver perforated panels in tall strips with dark seams
    n = max(1, round(L / 3.0))
    for i in range(n):
        u0, u1 = L * i / n, L * (i + 1) / n
        e.wall(u0, u1, 1.0, TOP, 0, 'Panel', course=3.0)
        if i:
            e.box(u0 - 0.04, u0 + 0.04, 1.0, TOP, 0, 0.05, 'Seam')
    e.box(0, L, TOP, TOP + 0.6, -0.1, 0.3, 'Rib')
    if front and L > 60:
        uc = L / 2
        # glazed entrance with canopy, flanked by red drums
        e.wall(uc - 9, uc + 9, 0.2, 14, 0.06, 'Glass')
        for k in range(1, 9):
            u = uc - 9 + k * 2
            e.box(u - 0.06, u + 0.06, 0.2, 14, 0.06, 0.18, 'Rib')
        e.box(uc - 11, uc + 11, 5.5, 6.1, 0, 6.0, 'Canopy')
        for s in (-1, 1):
            drum(b, e, uc + s * 22, 16, TOP + 1.5)
        drum(b, e, L * 0.15, 12, TOP - 2)
        drum(b, e, L * 0.85, 12, TOP - 2)


def main():
    scene_setup('Family Mall')
    b = Builder(COLOURS, JITTER, 2013, ROUGH)
    outer = ccw(ring(FRAME['footprint'], FRAME))
    edges = [Edge(b, a, c) for a, c in zip(outer, outer[1:] + outer[:1])]
    front = max(edges, key=lambda e: e.len)
    for e in edges:
        facade(b, e, e is front)
    b.cap([outer], TOP, 'Roof')
    # green-glass dome over the centre court (faceted like a geodesic shell)
    cx, cy = 0.0, 0.0
    prof = [(20 * math.cos(math.radians(a)), 20 * math.sin(math.radians(a))) for a in range(0, 91, 15)]
    b.prism(cx, cy, TOP, TOP + 3, 20.5, 20, 'Rib', top=False)
    b.lathe(cx, cy, prof, 'DomeGlass', segs=20, z0=TOP + 3, caps=False)
    for k in range(10):
        a = 2 * math.pi * k / 10
        for (r0, z0), (r1, z1) in zip(prof, prof[1:]):
            p0 = (cx + r0 * math.cos(a), cy + r0 * math.sin(a), TOP + 3 + z0)
            p1 = (cx + r1 * math.cos(a), cy + r1 * math.sin(a), TOP + 3 + z1)
            t = (-math.sin(a) * 0.15, math.cos(a) * 0.15)
            b.face([(p0[0] - t[0], p0[1] - t[1], p0[2] + 0.05), (p0[0] + t[0], p0[1] + t[1], p0[2] + 0.05), (p1[0] + t[0], p1[1] + t[1], p1[2] + 0.05), (p1[0] - t[0], p1[1] - t[1], p1[2] + 0.05)], 'Rib')
    # barrel-vault skylights along the long axis, either side of the dome
    ax = front.t
    for s in (-1, 1):
        for k in range(4):
            d = s * (32 + k * 16)
            ox, oy = cx + ax.x * d, cy + ax.y * d
            half = 6.0
            arc = [(math.cos(math.pi * j / 8), math.sin(math.pi * j / 8)) for j in range(9)]
            def P(c, sn, w):
                return (ox + ax.x * c * half + front.n.x * w, oy + ax.y * c * half + front.n.y * w, TOP + 0.3 + sn * 4)

            for (c0, s0), (c1, s1) in zip(arc, arc[1:]):
                b.face([P(c0, s0, -12), P(c1, s1, -12), P(c1, s1, 12), P(c0, s0, 12)][::-1], 'Rib')
    # sign pylon with blank panels near the front
    px, py = front.p(front.len * 0.3, 0, 30)[:2]
    b.prism(px, py, BASE, 40, 2.4, 4, 'Panel', rot=math.atan2(front.t.y, front.t.x) + math.pi / 4)
    for k in range(6):
        z = 14 + k * 4
        b.prism(px, py, z, z + 3.2, 2.5, 4, 'Blank', rot=math.atan2(front.t.y, front.t.x) + math.pi / 4)
    b.finish('Family Mall', bpy.data.collections['Export'], weather=True)
    collider([outer], BASE, TOP)
    print('family mall', len(bpy.data.objects['Family Mall'].data.polygons), 'faces')


main()
