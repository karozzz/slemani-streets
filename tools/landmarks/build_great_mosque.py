"""Builds the Great Mosque of Sulaymaniyah (Mizgewti Gewre) in Blender on its game footprint, after reference photos
(docs/landmarks-brief.md, "great_mosque"): a cream-brick prayer hall with teal pilaster strips, pointed-arch
openings below and tall pointed windows above, a blue tile frieze under the cornice, a raised entrance portal
(pishtaq) on the north front, a teal main dome on a drum with two small teal domes, a tall square minaret with a
gallery and a round minaret with a blue tile balcony, each crowned by a teal onion cap and a gold alem whose
crescent faces the qibla.

The tile frieze carries abstract light marks, never real calligraphy. Run inside Blender with LANDMARK_FRAME set to
this landmark's frame JSON; exec after blender_kit.py is importable (sys.path).
"""
import math

import bpy
from blender_kit import Builder, Edge, ccw, collider, load_frame, ring, scene_setup

FRAME = load_frame()
COLOURS = {
    'Brick': (0.69, 0.52, 0.25),
    'Trim': (0.78, 0.64, 0.38),
    'Teal': (0.03, 0.26, 0.24),
    'Dome': (0.04, 0.36, 0.33),
    'Blue': (0.014, 0.075, 0.33),
    'Mark': (0.8, 0.78, 0.63),
    'Shade': (0.05, 0.045, 0.04),
    'Wood': (0.11, 0.05, 0.02),
    'Glass': (0.05, 0.07, 0.09),
    'Roof': (0.42, 0.39, 0.35),
    'Marble': (0.74, 0.72, 0.66),
    'Gold': (0.75, 0.52, 0.12),
}
JITTER = {'Brick': 0.05, 'Trim': 0.03, 'Teal': 0.06, 'Dome': 0.05, 'Blue': 0.08, 'Marble': 0.04, 'Roof': 0.04}
ROUGH = {'Dome': 0.35, 'Teal': 0.4, 'Blue': 0.35, 'Gold': 0.3, 'Marble': 0.5}

TOP = 11.8  # hall roof (the baked hall's height)
BASE = -4.0
QIBLA = 205.0  # compass bearing the alem crescents face
LOW, HIGH = 4.6, 10.2  # lower register / top of the upper register; frieze above


def alem(b, x, y, z, h):
    """Gold rod with two spheres and a flat crescent (horns up) whose face looks toward the qibla."""
    b.prism(x, y, z, z + h * 0.72, 0.05 * h / 2, 8, 'Gold')
    for zc, r in ((z + h * 0.28, 0.13 * h), (z + h * 0.5, 0.1 * h)):
        b.lathe(x, y, [(r * math.sin(math.pi * k / 6), -r * math.cos(math.pi * k / 6)) for k in range(7)], 'Gold', segs=12, z0=zc, caps=False)
    q = math.radians(QIBLA)
    face = (math.sin(q), math.cos(q))
    side = (face[1], -face[0])
    cz, R, r_in, off = z + h * 0.82, 0.18 * h, 0.15 * h, 0.07 * h
    outer = [(R * math.cos(t), R * math.sin(t)) for t in [math.pi + math.pi * k / 12 for k in range(13)]]
    inner = [(r_in * math.cos(t), r_in * math.sin(t) + off) for t in [math.pi + math.pi * k / 12 for k in range(13)]]
    th = 0.025 * h
    for d in (th, -th):
        for k in range(12):
            (a, za), (bb, zb) = outer[k], outer[k + 1]
            (c, zc), (dd, zd) = inner[k + 1], inner[k]
            pts = [(x + side[0] * s + face[0] * d, y + side[1] * s + face[1] * d, cz - zz) for s, zz in ((a, za), (bb, zb), (c, zc), (dd, zd))]
            b.face(pts if d > 0 else pts[::-1], 'Gold')


def onion(b, x, y, z, r, h, mat='Dome'):
    """Onion cap: swells past the drum radius, then draws in to a point."""
    prof = [(r, 0), (r * 1.12, 0.18 * h), (r * 1.15, 0.32 * h), (r * 1.0, 0.5 * h), (r * 0.7, 0.68 * h), (r * 0.38, 0.84 * h), (r * 0.12, 0.96 * h), (0, h)]
    b.lathe(x, y, prof, mat, segs=24, z0=z, caps=False)


def facade(b, e, portal):
    L = e.len
    if L < 3.0:
        e.wall(0, L, 0, HIGH, 0, 'Brick', course=0.5)
        e.box(L / 2 - 0.2, L / 2 + 0.2, 0.6, HIGH, 0, 0.06, 'Teal')
    else:
        spans = []
        if portal:
            pw = min(8.0, L * 0.4)
            p0, p1 = (L - pw) / 2, (L + pw) / 2
            spans = [(0, p0), (p1, L)]
        else:
            spans = [(0, L)]
        for s0, s1 in spans:
            n = max(1, round((s1 - s0) / 4.4))
            bw = (s1 - s0) / n
            for i in range(n):
                u0, u1 = s0 + bw * i, s0 + bw * (i + 1)
                uc = (u0 + u1) / 2
                ow = min(2.2, bw - 1.4)
                if ow > 0.8:
                    door = i % 2 == 0
                    top = e.opening(u0, u1, 0, LOW, uc - ow / 2, uc + ow / 2, 0.3, 2.5, 'pointed', 'Brick', 0.45, 'Teal', 'Wood' if door else 'Shade')
                    e.box(uc - 0.25, uc + 0.25, top, top + 0.35, 0, 0.06, 'Teal')
                    e.opening(u0, u1, LOW, HIGH, uc - 0.6, uc + 0.6, 6.0, 8.6, 'pointed', 'Brick', 0.3, 'Trim', 'Glass')
                else:
                    e.wall(u0, u1, 0, HIGH, 0, 'Brick', course=0.5)
                if i > 0 or s0 > 0:
                    e.box(u0 - 0.18, u0 + 0.18, 0.6, HIGH, 0, 0.07, 'Teal')
        if portal:
            # pishtaq: a deep pointed iwan rising above the roofline, blue tile inside, a teal border
            top = e.opening(p0, p1, 0, 13.6, p0 + 0.9, p1 - 0.9, 0.05, 6.2, 'pointed', 'Brick', 2.6, 'Blue', 'Blue')
            e.wall(p0 + 0.9 + (pw - 1.8) / 2 - 1.3, p0 + 0.9 + (pw - 1.8) / 2 + 1.3, 0.05, 4.2, -2.55, 'Wood')
            e.flat(p0 + 0.9, p1 - 0.9, 0.05, 0, -2.6, 'Marble')
            for u in (p0, p1 - 0.35):
                e.box(u, u + 0.35, 0, 13.6, 0, 0.12, 'Teal')
            e.box(p0, p1, 12.4, 12.7, 0, 0.12, 'Teal')
            e.wall(p0, p1, 12.7, 13.6, 0.04, 'Blue')
            for k in range(int(pw / 0.7)):
                u = p0 + 0.4 + k * 0.7
                e.wall(u, u + 0.35, 12.95, 13.35, 0.05, 'Mark', tint=0)
            e.box(p0 - 0.1, p1 + 0.1, 13.6, 13.85, -0.1, 0.25, 'Trim')
            e.side(p0, TOP, 13.6, 0, -2.6, 'Brick', -1)
            e.side(p1, TOP, 13.6, 0, -2.6, 'Brick', 1)
            e.wall(p0, p1, TOP, 13.6, -2.6, 'Brick', facing=-1)
            e.flat(p0, p1, 13.85, 0.25, -2.6, 'Trim')
    # blue tile frieze with abstract light marks, cornice, parapet
    e.wall(0, L, HIGH, 11.2, 0, 'Blue')
    u = 0.3
    while u < L - 0.5:
        w = b.rng.uniform(0.15, 0.55)
        v0 = b.rng.uniform(10.35, 10.75)
        e.wall(u, min(u + w, L - 0.2), v0, v0 + b.rng.uniform(0.15, 0.4), 0.02, 'Mark', tint=0)
        u += w + b.rng.uniform(0.1, 0.35)
    e.box(0, L, 11.2, 11.45, 0, 0.25, 'Trim')
    e.wall(0, L, 11.45, 12.3, 0, 'Brick')
    e.wall(0, L, TOP - 0.3, 12.3, -0.3, 'Brick', facing=-1)
    e.flat(0, L, 12.3, 0.05, -0.35, 'Trim')
    e.wall(0, L, BASE, 0.3, 0.05, 'Marble')
    e.flat(0, L, 0.3, 0.05, 0, 'Marble')


def main():
    scene_setup('Great Mosque')
    b = Builder(COLOURS, JITTER, 1950, ROUGH)
    outer = ccw(ring(FRAME['footprint'], FRAME))
    edges = [Edge(b, a, c) for a, c in zip(outer, outer[1:] + outer[:1])]
    front = max((e for e in edges if abs((e.heading() + 180) % 360 - 180) < 40), key=lambda e: e.len)
    for e in edges:
        facade(b, e, e is front)
    b.cap([outer], TOP, 'Roof')

    # main dome on a drum with small arched windows (dark slots) and a teal band
    dx, dy = 0.0, -3.0
    b.prism(dx, dy, TOP, TOP + 2.8, 7.0, 32, 'Brick', top=False)
    for k in range(16):
        a = 2 * math.pi * k / 16
        cxw, cyw = dx + 7.02 * math.cos(a), dy + 7.02 * math.sin(a)
        tx, ty = -math.sin(a) * 0.35, math.cos(a) * 0.35
        b.face([(cxw - tx, cyw - ty, TOP + 0.7), (cxw + tx, cyw + ty, TOP + 0.7), (cxw + tx, cyw + ty, TOP + 2.0), (cxw - tx, cyw - ty, TOP + 2.0)], 'Shade')
    b.prism(dx, dy, TOP + 2.8, TOP + 3.2, 7.25, 32, 'Teal', top=False)
    b.lathe(dx, dy, [(7.25, 0), (7.6, 1.2), (7.7, 2.5), (7.3, 4.0), (6.3, 5.4), (4.8, 6.6), (3.0, 7.5), (1.2, 8.1), (0, 8.3)], 'Dome', segs=40, z0=TOP + 3.2, caps=False)
    alem(b, dx, dy, TOP + 11.4, 2.6)
    # two small domes towards the front
    fx, fy = front.p(front.len / 2, 0, -6)[:2]
    for s in (-1, 1):
        x = fx + front.t.x * 9 * s
        y = fy + front.t.y * 9 * s
        b.prism(x, y, TOP, TOP + 1.4, 2.3, 16, 'Brick', top=False)
        onion(b, x, y, TOP + 1.4, 2.3, 3.4)
        alem(b, x, y, TOP + 4.7, 1.2)

    # minarets on the two front corners (the bake's positions): square to the east, round to the west
    corners = sorted([front.p(0, 0, 0)[:2], front.p(front.len, 0, 0)[:2]], key=lambda p: p[0])
    (rx, ry), (sx, sy) = corners
    # square minaret
    rot = math.atan2(front.t.y, front.t.x) + math.pi / 4
    b.prism(sx, sy, BASE, 30.0, 2.55, 4, 'Brick', rot=rot, top=False)
    for k in range(4):
        a = rot + math.pi / 4 + k * math.pi / 2
        nx, ny = math.cos(a), math.sin(a)
        tx, ty = -ny, nx
        c = (sx + nx * 1.81, sy + ny * 1.81)
        for off in (-0.55, 0.55):
            b.face([(c[0] + tx * (off - 0.12), c[1] + ty * (off - 0.12), 4), (c[0] + tx * (off + 0.12), c[1] + ty * (off + 0.12), 4),
                    (c[0] + tx * (off + 0.12), c[1] + ty * (off + 0.12), 28.5), (c[0] + tx * (off - 0.12), c[1] + ty * (off - 0.12), 28.5)], 'Teal')
    b.prism(sx, sy, 30.0, 30.6, 3.7, 4, 'Trim', rot=rot)
    b.prism(sx, sy, 30.6, 31.6, 3.55, 4, 'Teal', rot=rot, top=False)
    b.prism(sx, sy, 30.6, 39.5, 1.85, 4, 'Brick', rot=rot)
    b.prism(sx, sy, 39.5, 40.0, 2.1, 4, 'Trim', rot=rot)
    b.prism(sx, sy, 40.0, 42.6, 1.15, 8, 'Teal', top=False)
    onion(b, sx, sy, 42.6, 1.3, 3.8)
    alem(b, sx, sy, 46.3, 1.6)
    # round minaret with a blue tile balcony
    b.prism(rx, ry, BASE, 21.5, 1.9, 20, 'Brick', top=False)
    b.lathe(rx, ry, [(1.9, 0), (2.2, 0.6), (2.5, 1.2), (2.7, 1.6)], 'Blue', segs=20, z0=21.5, caps=False)
    b.prism(rx, ry, 23.1, 23.35, 2.8, 20, 'Trim')
    b.prism(rx, ry, 23.35, 24.3, 2.7, 20, 'Teal', top=False)
    b.prism(rx, ry, 23.35, 30.5, 1.4, 20, 'Brick')
    b.prism(rx, ry, 28.8, 29.8, 1.43, 20, 'Blue', top=False)
    b.prism(rx, ry, 30.5, 31.0, 1.6, 20, 'Trim')
    onion(b, rx, ry, 31.0, 1.55, 3.9)
    alem(b, rx, ry, 34.8, 1.5)

    b.finish('Great Mosque', bpy.data.collections['Export'], weather=True)
    sq = [(sx + 2.55 * math.cos(rot + k * math.pi / 2), sy + 2.55 * math.sin(rot + k * math.pi / 2)) for k in range(4)]
    rd = [(rx + 1.9 * math.cos(2 * math.pi * k / 12), ry + 1.9 * math.sin(2 * math.pi * k / 12)) for k in range(12)]
    collider([outer, sq, rd], BASE, TOP)
    print('great mosque', len(bpy.data.objects['Great Mosque'].data.polygons), 'faces')


main()
