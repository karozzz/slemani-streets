"""Builds Amna Suraka (the Red Security building, now a museum and memorial) in Blender on its game footprint,
after reference photos (docs/landmarks-brief.md, "amna_suraka"): four storeys of ochre-red concrete, window bays
between projecting fins with deep concrete hoods over each window, a taller stair tower with narrow vertical slits,
a chunky stepped parapet, and the bullet scars the museum keeps on its walls as they were.

Modelled plainly and respectfully (CLAUDE.md §11: a memorial, never a combat space). Run headless via run.py.
"""
import math

import bpy
from blender_kit import Builder, Edge, ccw, collider, load_frame, ring, scene_setup

FRAME = load_frame()
COLOURS = {
    'Concrete': (0.42, 0.19, 0.08),
    'Panel': (0.53, 0.3, 0.14),
    'Hood': (0.47, 0.24, 0.1),
    'Scar': (0.2, 0.09, 0.04),
    'Glass': (0.04, 0.05, 0.06),
    'Frame': (0.55, 0.55, 0.52),
    'Roof': (0.3, 0.22, 0.16),
    'Base': (0.3, 0.2, 0.13),
}
JITTER = {'Concrete': 0.06, 'Panel': 0.06, 'Hood': 0.05, 'Scar': 0.2, 'Base': 0.06, 'Roof': 0.05}
FLOOR = 3.4
FLOORS = 4
TOP = FLOOR * FLOORS
BASE = -4.0


def scars(b, e, u0, u1, v0, v1, density):
    """Pockmarks left by gunfire, kept on the museum's walls: small dark chips with lighter rims."""
    area = (u1 - u0) * (v1 - v0)
    for _ in range(int(area * density)):
        u = b.rng.uniform(u0 + 0.1, u1 - 0.1)
        v = b.rng.uniform(v0 + 0.1, v1 - 0.1)
        r = b.rng.uniform(0.03, 0.09)
        e.wall(u - r * 1.6, u + r * 1.6, v - r * 1.6, v + r * 1.6, 0.012, 'Panel', tint=0.08)
        e.wall(u - r, u + r, v - r, v + r, 0.016, 'Scar')


def facade(b, e, tower):
    L = e.len
    top = TOP + (1.6 if tower else 0)
    e.wall(0, L, BASE, 0.5, 0.05, 'Base')
    e.flat(0, L, 0.5, 0.05, 0, 'Base')
    if L < 4:
        e.wall(0, L, 0, top, 0, 'Concrete', course=FLOOR)
        scars(b, e, 0, L, 1, top - 1, 0.6)
    else:
        n = max(1, round(L / 3.6))
        bw = L / n
        for i in range(n):
            u0, u1 = i * bw, (i + 1) * bw
            uc = (u0 + u1) / 2
            for f in range(FLOORS + (1 if tower else 0)):
                v0 = f * FLOOR
                v1 = min(v0 + FLOOR, top)
                if tower:
                    # stair tower: a single narrow vertical slit per bay and storey
                    e.opening(u0, u1, v0, v1, uc - 0.12, uc + 0.12, v0 + 0.6, v1 - 0.6, None, 'Concrete', 0.3, 'Concrete', 'Glass')
                    continue
                if f == 0 and i == n // 2:
                    # entrance with a flat canopy
                    e.opening(u0, u1, v0, v1, uc - 0.9, uc + 0.9, v0 + 0.05, v0 + 2.5, None, 'Concrete', 0.4, 'Panel', 'Glass')
                    e.box(uc - 1.4, uc + 1.4, v0 + 2.6, v0 + 2.85, 0, 1.6, 'Hood')
                    continue
                e.opening(u0, u1, v0, v1, uc - 0.65, uc + 0.65, v0 + 0.9, v0 + 2.4, None, 'Panel', 0.25, 'Panel', 'Glass')
                e.box(uc - 0.08, uc + 0.08, v0 + 0.9, v0 + 2.4, -0.25, -0.2, 'Frame')
                # deep concrete hood and side cheeks around each window
                e.box(uc - 0.95, uc + 0.95, v0 + 2.45, v0 + 2.7, 0, 0.45, 'Hood')
                for s in (-1, 1):
                    e.box(uc + s * 0.95 - 0.08, uc + s * 0.95 + 0.08, v0 + 0.75, v0 + 2.45, 0, 0.45, 'Hood')
                e.box(uc - 0.95, uc + 0.95, v0 + 0.72, v0 + 0.85, 0, 0.3, 'Hood')
            if i > 0:
                e.box(u0 - 0.15, u0 + 0.15, 0.5, top, 0, 0.35, 'Concrete')
        scars(b, e, 0, L, 1.0, top - 0.5, 0.35)
    # stepped parapet: alternating high and low blocks
    k = 0
    u = 0.0
    while u < L - 0.05:
        w = min(2.6 if k % 2 == 0 else 1.4, L - u)
        h = 0.95 if k % 2 == 0 else 0.7
        e.wall(u, u + w, top, top + h, 0, 'Concrete')
        e.wall(u, u + w, top - 0.3, top + h, -0.35, 'Concrete', facing=-1)
        e.flat(u, u + w, top + h, 0, -0.35, 'Hood')
        if k > 0:
            prev_h = 0.7 if k % 2 == 0 else 0.95
            lo, hi = sorted((h, prev_h))
            e.side(u, top + lo, top + hi, 0, -0.35, 'Concrete', 1 if h < prev_h else -1)
        u += w
        k += 1
    e.box(0, L, top - 0.15, top, 0, 0.2, 'Hood')


def main():
    scene_setup('Amna Suraka')
    b = Builder(COLOURS, JITTER, 1991)
    outer = ccw(ring(FRAME['footprint'], FRAME))
    edges = [Edge(b, a, c) for a, c in zip(outer, outer[1:] + outer[:1])]
    # the stair tower: the shortest long-enough edge at one end
    tower = min((e for e in edges if 4 <= e.len <= 12), key=lambda e: e.len, default=None)
    for e in edges:
        facade(b, e, e is tower)
    b.cap([outer], TOP - 0.3, 'Roof')
    if tower is not None:
        # raise the tower block behind its facade
        d = 4.0
        p0, p1 = tower.p(0, 0, 0)[:2], tower.p(tower.len, 0, 0)[:2]
        q1, q0 = tower.p(tower.len, 0, -d)[:2], tower.p(0, 0, -d)[:2]
        back = Edge(b, q1, q0)
        back.wall(0, back.len, TOP, TOP + 1.6, 0, 'Concrete')
        for a, c in ((p1, q1), (q0, p0)):
            side = Edge(b, a, c)
            side.wall(0, side.len, TOP, TOP + 1.6, 0, 'Concrete')
        b.cap([ccw([p0, p1, q1, q0])], TOP + 1.4, 'Roof')
    # rooftop water tanks
    cx = sum(p[0] for p in outer) / len(outer)
    cy = sum(p[1] for p in outer) / len(outer)
    for k in range(3):
        b.prism(cx + (k - 1) * 1.6, cy, TOP - 0.3, TOP + 1.3, 0.65, 14, 'Frame')
    b.finish('Amna Suraka', bpy.data.collections['Export'], weather=True)
    collider([outer], BASE, TOP)
    print('amna suraka', len(bpy.data.objects['Amna Suraka'].data.polygons), 'faces')


main()
