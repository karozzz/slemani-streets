"""Builds Sulaymaniyah Stadium in Blender on the baked horseshoe stand, after reference photos (docs/landmarks-brief.md,
"sulaymaniyah_stadium"): concrete terraces rising from the track to an outer ribbed wall around three sides, red seat
blocks, a red running track around a green pitch with white lines and goals, a main stand on the open west side
under a white truss canopy, and four lattice floodlight masts at the baked mast positions.

The frame JSON carries `horseshoe` (the baked stand outline), `main` (the main-stand block) and `masts`, in game x/z.
Run headless via run.py.
"""
import math

import bpy
from blender_kit import Builder, Edge, ccw, collider, load_frame, ring, scene_setup

FRAME = load_frame()
COLOURS = {
    'Concrete': (0.55, 0.53, 0.5),
    'Step': (0.62, 0.6, 0.57),
    'Seat': (0.5, 0.03, 0.03),
    'Track': (0.42, 0.12, 0.08),
    'Pitch': (0.08, 0.28, 0.05),
    'Line': (0.85, 0.85, 0.82),
    'Steel': (0.7, 0.7, 0.7),
    'Lamp': (0.95, 0.95, 0.9),
    'Fence': (0.15, 0.25, 0.18),
    'Dark': (0.08, 0.08, 0.08),
}
JITTER = {'Concrete': 0.05, 'Step': 0.04, 'Pitch': 0.06, 'Track': 0.04, 'Seat': 0.05}
TOP = 11.0
BASE = -4.0
FIELD_Y = 1.3


def pts_xy(points):
    return ring(points, FRAME)


def stations(horse, cx, cy, step_deg=4):
    """(angle, inner radius, outer radius) around (cx, cy) where the horseshoe band exists."""
    bins = {}
    for x, y in horse:
        a = math.degrees(math.atan2(y - cy, x - cx)) % 360
        r = math.hypot(x - cx, y - cy)
        k = int(a // step_deg)
        lo, hi = bins.get(k, (r, r))
        bins[k] = (min(lo, r), max(hi, r))
    out = []
    for k in sorted(bins):
        lo, hi = bins[k]
        if hi - lo > 5:
            out.append((math.radians((k + 0.5) * step_deg), lo, hi))
    return out


def terraces(b, cx, cy, st):
    """Stepped stands between the inner and outer edge at each station, joined station to station."""
    K = 14
    prev = None
    for a, rin, rout in st:
        c, s = math.cos(a), math.sin(a)
        prof = []
        for k in range(K + 1):
            r = rin + (rout - rin - 2.0) * k / K
            z = 1.2 + (TOP - 1.2) * k / K
            prof += [(r, z - (TOP - 1.2) / K if k else 0.0), (r, z)]
        prof += [(rout, TOP), (rout, TOP + 1.0), (rout + 0.3, TOP + 1.0), (rout + 0.3, BASE)]
        cur = [(cx + r * c, cy + r * s, z) for r, z in prof]
        if prev is not None and abs(a - prev[0]) < math.radians(9):
            for i in range(len(cur) - 1):
                p0, p1 = prev[1][i], prev[1][i + 1]
                q0, q1 = cur[i], cur[i + 1]
                horizontal = abs(p0[2] - p1[2]) < 1e-6
                seat = horizontal and 3 <= i < 2 * K and (i // 2) % 2 == 0
                mat = 'Seat' if seat and (int(math.degrees(a)) // 24) % 2 == 0 else ('Step' if horizontal else 'Concrete')
                b.face([p0, p1, q1, q0], mat)
        prev = (a, cur)


def oval(cx, cy, ax, half_len, half_wid, n=48):
    """Running-track shape: straights along ax with semicircular ends."""
    nx, ny = -ax[1], ax[0]
    pts = []
    straight = half_len - half_wid
    for k in range(n):
        t = 2 * math.pi * k / n
        u = math.cos(t)
        v = math.sin(t)
        su = straight * (1 if u >= 0 else -1) + half_wid * u
        pts.append((cx + ax[0] * su + nx * half_wid * v, cy + ax[1] * su + ny * half_wid * v))
    return pts


def field(b, cx, cy, ax, inner):
    # a 400 m track (straights + bends) inside the stands, around a 105 x 68 m pitch
    hw = min(inner - 6, 48.0)
    hl = hw + 42.0
    track = oval(cx, cy, ax, hl, hw)
    b.cap([track], FIELD_Y, 'Track')
    pitch_l, pitch_w = 52.5, 34.0
    nx, ny = -ax[1], ax[0]
    P = lambda u, v, z=FIELD_Y + 0.02: (cx + ax[0] * u + nx * v, cy + ax[1] * u + ny * v, z)
    b.face([P(-pitch_l - 2, -pitch_w - 2), P(pitch_l + 2, -pitch_w - 2), P(pitch_l + 2, pitch_w + 2), P(-pitch_l - 2, pitch_w + 2)], 'Pitch')
    # mowing stripes
    n = 14
    for k in range(0, n, 2):
        u0 = -pitch_l + 2 * pitch_l * k / n
        u1 = -pitch_l + 2 * pitch_l * (k + 1) / n
        b.face([P(u0, -pitch_w, FIELD_Y + 0.03), P(u1, -pitch_w, FIELD_Y + 0.03), P(u1, pitch_w, FIELD_Y + 0.03), P(u0, pitch_w, FIELD_Y + 0.03)], 'Pitch', tint=0.08)
    z = FIELD_Y + 0.04
    lw = 0.12

    def line(u0, v0, u1, v1):
        du, dv = u1 - u0, v1 - v0
        L = math.hypot(du, dv) or 1
        ou, ov = -dv / L * lw, du / L * lw
        b.face([P(u0 - ou, v0 - ov, z), P(u1 - ou, v1 - ov, z), P(u1 + ou, v1 + ov, z), P(u0 + ou, v0 + ov, z)], 'Line')

    for u0, v0, u1, v1 in ((-pitch_l, -pitch_w, pitch_l, -pitch_w), (pitch_l, -pitch_w, pitch_l, pitch_w),
                           (pitch_l, pitch_w, -pitch_l, pitch_w), (-pitch_l, pitch_w, -pitch_l, -pitch_w), (0, -pitch_w, 0, pitch_w)):
        line(u0, v0, u1, v1)
    for k in range(24):
        a0, a1 = 2 * math.pi * k / 24, 2 * math.pi * (k + 1) / 24
        line(9.15 * math.cos(a0), 9.15 * math.sin(a0), 9.15 * math.cos(a1), 9.15 * math.sin(a1))
    for s in (-1, 1):
        u = s * pitch_l
        line(u, -20, u - s * 16.5, -20)
        line(u - s * 16.5, -20, u - s * 16.5, 20)
        line(u - s * 16.5, 20, u, 20)
        # goal frame
        for v in (-3.66, 3.66):
            b.prism(*P(u + s * 0.1, v)[:2], z, z + 2.44, 0.07, 6, 'Line')
        g0, g1 = P(u + s * 0.1, -3.66), P(u + s * 0.1, 3.66)
        b.face([(g0[0], g0[1], z + 2.38), (g1[0], g1[1], z + 2.38), (g1[0], g1[1], z + 2.5), (g0[0], g0[1], z + 2.5)], 'Line')
    # fence around the track
    fence = oval(cx, cy, ax, hl + 1.5, hw + 1.5, 64)
    for (x0, y0), (x1, y1) in zip(fence, fence[1:] + fence[:1]):
        b.face([(x0, y0, FIELD_Y), (x1, y1, FIELD_Y), (x1, y1, FIELD_Y + 1.1), (x0, y0, FIELD_Y + 1.1)], 'Fence')
        b.face([(x1, y1, FIELD_Y), (x0, y0, FIELD_Y), (x0, y0, FIELD_Y + 1.1), (x1, y1, FIELD_Y + 1.1)], 'Fence')


def main_stand(b, main, cx, cy):
    """Main stand on the open side: a block with seat tiers facing the pitch and a white truss canopy."""
    ring_ = ccw(main)
    edges = [Edge(b, a, c) for a, c in zip(ring_, ring_[1:] + ring_[:1])]
    def toward_pitch(e):
        mx, my = e.p(e.len / 2, 0, 0)[:2]
        return e.n.x * (cx - mx) + e.n.y * (cy - my)

    face = max(edges, key=toward_pitch)
    for e in edges:
        if e is face:
            continue
        e.wall(0, e.len, BASE, 9.0, 0, 'Concrete', course=1.5)
    L = face.len
    for k in range(12):
        w0 = -k * 0.9
        z = 1.2 + k * 0.6
        face.flat(0, L, z, w0, w0 - 0.9, 'Seat' if k % 3 else 'Step')
        face.wall(0, L, z - 0.6, z, w0, 'Concrete')
    face.wall(0, L, 7.8, 9.0, -10.8, 'Concrete')
    # canopy: thin roof plane on raked steel columns
    face.box(-2, L + 2, 14.0, 14.3, -12, 4, 'Steel')
    for k in range(6):
        u = L * k / 5
        face.box(u - 0.15, u + 0.15, 7.8, 14.0, -11.2, -10.9, 'Steel')
        face.box(u - 0.08, u + 0.08, 13.3, 14.0, -10.9, 4.0, 'Steel')


def masts(b, points):
    for x, y in points:
        b.prism(x, y, BASE, 34, 0.45, 4, 'Steel', rot=math.pi / 4)
        for k in range(8):
            z = 3 + k * 4
            b.prism(x, y, z, z + 0.15, 0.75, 4, 'Steel', rot=math.pi / 4)
        b.prism(x, y, 33.5, 37.5, 2.6, 4, 'Dark', rot=math.pi / 4)
        b.prism(x, y, 34.0, 37.0, 2.65, 4, 'Lamp', rot=math.pi / 4, top=False)


def main():
    scene_setup('Stadium')
    b = Builder(COLOURS, JITTER, 1980, {'Lamp': 0.3})
    horse = pts_xy(FRAME['horseshoe'])
    xs, ys = [p[0] for p in horse], [p[1] for p in horse]
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    st = stations(horse, cx, cy)
    inner = min(r for _, r, _ in st)
    # the long axis: the principal direction of the four floodlight masts (they stand at the pitch corners)
    mp = pts_xy(FRAME['masts'])
    mx, my = sum(p[0] for p in mp) / 4, sum(p[1] for p in mp) / 4
    sxx = sum((p[0] - mx) ** 2 for p in mp)
    syy = sum((p[1] - my) ** 2 for p in mp)
    sxy = sum((p[0] - mx) * (p[1] - my) for p in mp)
    theta = 0.5 * math.atan2(2 * sxy, sxx - syy)
    ax = (math.cos(theta), math.sin(theta))
    terraces(b, cx, cy, st)
    field(b, mx, my, ax, inner)
    main_stand(b, pts_xy(FRAME['main']), cx, cy)
    masts(b, pts_xy(FRAME['masts']))
    ob = b.finish('Stadium', bpy.data.collections['Export'], weather=True)
    for m in ob.data.materials:
        if m.name == 'Lamp':
            p = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
            p.inputs['Emission Strength'].default_value = 1.6
            p.inputs['Emission Color'].default_value = (1, 1, 0.95, 1)
    collider([ccw(horse)], BASE, TOP)
    print('stadium', len(ob.data.polygons), 'faces, inner', round(inner, 1))


main()
