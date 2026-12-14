"""Builds Majidi Mall (Sulaimani - Kirkuk road, Slemani) in Blender on its game footprint, after ~40 reference photos
(~/Documents/SlemaniLandmarks/majidi-mall) and the aerial shots of the front.

The baked footprint is a 263 x 88 m slab with a 71 x 155 m wing at the east end and a low front pavilion at the west end.
Laid out in a (u, v) grid from the west corner of the back wall (u east along the long back wall, v out to the front,
the north-north-east side that faces the parking and fountain roundabout): a low cream pavilion with a red fascia
(west), a red-clad two-storey block, the tall cream entrance block with a lattice-steel canopy, a blank sign block and
a pier portico, a steel lattice clock tower with a blank panel in front of it, three blue-grey barrel-vault skylights
with glazed ends over the atrium, and the three-storey cream east wing with strip windows, a glass bay, red base band
and blank billboard panels on its courtyard face. The front also carries the brass coffered canopy over the main entrance (deep beam grid with warm light points),
panel seams and recessed-look window surrounds with mullions, the fountain roundabout, the access road, the parking
lots (stalls, parked cars, lamp posts) draped on the terrain grid of the frame JSON, and rooftop plant.
No names or logos (CLAUDE.md): every sign panel is blank.
Run headless via run.py with the frame JSON (footprint, frame centre, groundY and a terrain grid around the site).
"""
import math

import bmesh
import bpy
from mathutils import Vector
from mathutils.geometry import tessellate_polygon
from blender_kit import WEATHER_GROWTH, Builder, Edge, ccw, load_frame, ring, scene_setup

FRAME = load_frame()
COLOURS = {
    'Stone': (0.74, 0.66, 0.53),
    'StoneWhite': (0.82, 0.79, 0.72),
    'Cap': (0.86, 0.85, 0.82),
    'Base': (0.42, 0.38, 0.33),
    'Red': (0.5, 0.04, 0.035),
    'RedDark': (0.3, 0.02, 0.02),
    'Frame': (0.05, 0.05, 0.055),
    'Glass': (0.05, 0.075, 0.095),
    'GlassStore': (0.14, 0.12, 0.09),
    'GlassVault': (0.09, 0.14, 0.2),
    'Roof': (0.4, 0.4, 0.39),
    'RoofBlue': (0.2, 0.26, 0.33),
    'Steel': (0.48, 0.5, 0.52),
    'SteelDark': (0.14, 0.15, 0.16),
    'Canopy': (0.12, 0.11, 0.09),
    'Shutter': (0.84, 0.85, 0.84),
    'Hvac': (0.6, 0.6, 0.6),
    'Blank': (0.8, 0.81, 0.8),
    'ClockFace': (0.88, 0.86, 0.8),
    'LEDWarm': (1.0, 0.7, 0.35),
    'Pave': (0.6, 0.57, 0.52),
    'Seam': (0.46, 0.4, 0.31),
    'Brass': (0.62, 0.38, 0.09),
    'Asphalt': (0.11, 0.11, 0.115),
    'Line': (0.85, 0.85, 0.85),
    'Grass': (0.1, 0.2, 0.05),
    'Water': (0.03, 0.17, 0.24),
    'Jet': (0.8, 0.85, 0.88),
    'Louvre': (0.16, 0.17, 0.18),
    'CarWhite': (0.7, 0.7, 0.7),
    'CarSilver': (0.35, 0.36, 0.38),
    'CarDark': (0.03, 0.03, 0.035),
    'CarRed': (0.3, 0.03, 0.03),
}
CARS = ('CarWhite', 'CarSilver', 'CarDark', 'CarWhite', 'CarSilver', 'CarRed')
# flat ground and road paint stay at their own grid size when the weather pass cuts faces
GROUND = ('Asphalt', 'Line', 'Grass', 'Pave')
JITTER = {'Asphalt': 0.06, 'Grass': 0.12, 'Stone': 0.06, 'StoneWhite': 0.04, 'Red': 0.04, 'Roof': 0.04, 'Pave': 0.05, 'Shutter': 0.03}
ROUGH = {'Brass': 0.3, 'Water': 0.08, 'Asphalt': 0.9, 'CarWhite': 0.35, 'CarSilver': 0.3, 'CarDark': 0.3, 'CarRed': 0.35, 'Canopy': 0.4, 'Steel': 0.4, 'Red': 0.45, 'Cap': 0.6, 'GlassVault': 0.15, 'Frame': 0.5}
EMISSIVE = {'LEDWarm': 2.2, 'ClockFace': 0.5}

FP = [Vector(p) for p in ring(FRAME['footprint'], FRAME)]
ORG = FP[0]
UAX = (FP[11] - FP[0]).normalized()
VAX = Vector((-UAX.y, UAX.x))  # out of the front (north-north-east)
COLL = []  # (ring of uv points, z0, z1) solid parts for the collider


def P(u, v, z=0.0):
    q = ORG + UAX * u + VAX * v
    return (q.x, q.y, z)


def terrain(u, v):
    """Terrain height (m) relative to the ground level the model stands on, at site coordinates (u, v)."""
    t = FRAME['terrain']
    x, y, _ = P(u, v)
    fx, fy = (x - t['x0']) / t['step'], (y - t['y0']) / t['step']
    rows = t['rows']
    i = max(0, min(len(rows[0]) - 2, int(math.floor(fx))))
    j = max(0, min(len(rows) - 2, int(math.floor(fy))))
    a, b = fx - i, fy - j
    return (rows[j][i] * (1 - a) * (1 - b) + rows[j][i + 1] * a * (1 - b) + rows[j + 1][i] * (1 - a) * b
            + rows[j + 1][i + 1] * a * b)


def oriented(b, pts, mat, out, tint=None):
    """Face whose normal points along `out` (a Blender-space Vector), whatever the vertex order."""
    v = [Vector(p) for p in pts]
    n = (v[1] - v[0]).cross(v[2] - v[0])
    if n.dot(out) < 0:
        pts = pts[::-1]
    return b.face(pts, mat, tint)


UP = Vector((0, 0, 1))
FRONT = Vector((VAX.x, VAX.y, 0))
EAST = Vector((UAX.x, UAX.y, 0))


def box(b, u0, u1, v0, v1, z0, z1, mat, bottom=False):
    """Axis box in site coordinates, outward faces only."""
    c = [P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)]
    lo = [(x, y, z0) for x, y, _ in c]
    hi = [(x, y, z1) for x, y, _ in c]
    oriented(b, hi, mat, UP)
    if bottom:
        oriented(b, lo, mat, -UP)
    mid = Vector(P((u0 + u1) / 2, (v0 + v1) / 2))
    for i in range(4):
        j = (i + 1) % 4
        m = (Vector(lo[i]) + Vector(lo[j])) / 2
        oriented(b, [lo[i], lo[j], hi[j], hi[i]], mat, Vector((m.x - mid.x, m.y - mid.y, 0)))


def beam(b, p0, p1, r, mat):
    """Square-section bar between two points (Blender space)."""
    a, c = Vector(p0), Vector(p1)
    d = (c - a).normalized()
    s = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((1, 0, 0))
    n1 = d.cross(s).normalized() * r
    n2 = d.cross(n1).normalized() * r
    ring_a = [a + n1 + n2, a - n1 + n2, a - n1 - n2, a + n1 - n2]
    ring_c = [c + n1 + n2, c - n1 + n2, c - n1 - n2, c + n1 - n2]
    for i in range(4):
        j = (i + 1) % 4
        mid = (ring_a[i] + ring_a[j]) / 2 - a
        oriented(b, [tuple(ring_a[i]), tuple(ring_a[j]), tuple(ring_c[j]), tuple(ring_c[i])], mat, mid)
    oriented(b, [tuple(q) for q in ring_c], mat, d)
    oriented(b, [tuple(q) for q in ring_a], mat, -d)


def uv_ring(pts):
    return ccw([P(u, v)[:2] for u, v in pts])


def base_for(e):
    """Plinth bottom for an edge: a little under the lowest terrain along it."""
    n = max(2, int(e.len // 6))
    lo = min(terrain_xy(*(e.a + e.t * e.len * k / n)) for k in range(n + 1))
    return max(-9.0, min(-0.6, lo - 0.5))


def terrain_xy(x, y):
    t = FRAME['terrain']
    fx, fy = (x - t['x0']) / t['step'], (y - t['y0']) / t['step']
    rows = t['rows']
    i = max(0, min(len(rows[0]) - 2, int(math.floor(fx))))
    j = max(0, min(len(rows) - 2, int(math.floor(fy))))
    a, b = fx - i, fy - j
    return (rows[j][i] * (1 - a) * (1 - b) + rows[j][i + 1] * a * (1 - b) + rows[j + 1][i] * (1 - a) * b
            + rows[j + 1][i + 1] * a * b)


def window(e, ua, ub, z0, z1, mat='Glass', mullion=1.6):
    """One opening: glass set back behind a protruding stone surround (reads as a reveal) and mullions."""
    d, t = 0.3, 0.2
    e.wall(ua, ub, z0, z1, 0.1, mat)
    e.wall(ua - t, ub + t, z1, z1 + t, d, 'Cap')          # lintel and its soffit
    e.flat(ua, ub, z1, 0.0, d, 'Cap', up=False)
    e.flat(ua - t, ub + t, z1 + t, 0.0, d, 'Cap')
    e.wall(ua - t, ub + t, z0 - t, z0, d + 0.1, 'Cap')    # sill and its top
    e.flat(ua, ub, z0, 0.0, d + 0.1, 'Cap')
    for u, facing in ((ua, 1), (ub, -1)):                 # jambs
        e.wall(u - t if facing > 0 else u, u if facing > 0 else u + t, z0, z1, d, 'Cap')
        e.side(u, z0, z1, 0.0, d, 'Cap', facing)
    n = max(1, round((ub - ua) / mullion))
    for k in range(1, n):
        u = ua + (ub - ua) * k / n
        e.wall(u - 0.05, u + 0.05, z0, z1, 0.16, 'Frame')


def strip_windows(e, z0, z1, pitch, mat='Glass', frame=True, inset=0.0, margin=1.5):
    """Evenly spaced window openings along an edge between heights z0 and z1."""
    L = e.len
    n = max(1, int((L - 2 * margin) // pitch))
    step = (L - 2 * margin) / n
    for k in range(n):
        ua = margin + k * step + step * 0.12
        ub = margin + (k + 1) * step - step * 0.12
        window(e, ua, ub, z0, z1, mat)


def seams(e, z0, z1, wide=1.5, high=1.5):
    """Thin dark joint strips every `wide` x `high` m: cladding panels without cutting the wall into quads."""
    L = e.len
    for k in range(1, int(L // wide) + 1):
        u = k * wide
        if u < L - 0.3:
            e.wall(u - 0.02, u + 0.02, z0, z1, 0.04, 'Seam')
    for k in range(1, int((z1 - z0) // high) + 1):
        e.wall(0.0, L, z0 + k * high - 0.02, z0 + k * high + 0.02, 0.04, 'Seam')


def facade(b, e, h, kind):
    """Dress one outward wall of a block. kind: front-cream, front-red, side, back."""
    L = e.len
    lo = base_for(e)
    e.wall(0, L, lo, 1.0, 0.0, 'Base', course=max(2.0, (1.0 - lo) / 2))
    if kind == 'back' or kind == 'side':
        e.wall(0, L, 1.0, h, 0.0, 'Stone', cols=max(1, round(L / 8)), course=4.0)
        seams(e, 1.0, h, 1.5, 1.5)
        for k in range(1, int(L // 9) + 1):
            u = k * 9 - 4.5
            if u + 2.6 < L - 1.5 and h >= 8:
                e.wall(u, u + 2.6, 0.2, 3.6, 0.07, 'Shutter')
                e.box(u - 0.1, u + 2.7, 3.6, 3.85, 0.0, 0.1, 'Frame')
        if kind == 'side':
            strip_windows(e, 6.5, 8.4, 5.0, 'Glass', margin=3.0) if h >= 12 else None
        e.box(0, L, h - 0.2, h + 0.55, 0.0, 0.45, 'Cap')
        return
    e.wall(0, L, 1.0, h, 0.0, 'Stone', cols=max(1, round(L / 6)), course=3.0)
    if kind != 'front-red':  # the red cladding already sits proud of the wall and is courses-only
        seams(e, 5.4, h, 1.5, 1.2)
    for k in range(int(L // 21) + 1):
        u = k * 21 + 0.5
        if u < L:
            e.box(u, min(L, u + 1.0), 1.0, h, 0.0, 0.45, 'StoneWhite')
    if kind == 'front-red':
        # shop glazing under a red upper storey with square windows
        e.wall(0, L, 1.0, 5.0, 0.0, 'Frame')
        n = max(1, int(L // 3.2))
        for k in range(n):
            ua, ub = k * L / n + 0.25, (k + 1) * L / n - 0.25
            e.wall(ua, ub, 1.2, 4.8, 0.08, 'GlassStore')
        e.box(0, L, 4.9, 5.4, 0.0, 3.0, 'Cap')  # awning slab
        e.wall(0, L, 5.4, h, 0.06, 'Red', cols=max(1, round(L / 6)), course=2.0)
        strip_windows(e, 7.0, 8.6, 3.6, 'Glass', margin=1.4)
    else:
        e.wall(0, L, 1.0, 5.2, 0.0, 'Frame')
        n = max(1, int(L // 4.0))
        for k in range(n):
            ua, ub = k * L / n + 0.2, (k + 1) * L / n - 0.2
            e.wall(ua, ub, 1.2, 5.0, 0.08, 'Glass')
        strip_windows(e, 7.0, 8.8, 4.2, 'Glass', margin=1.5)
        if h > 13:
            strip_windows(e, 11.2, 12.9, 4.2, 'Glass', margin=1.5)
            e.box(0, L, 9.9, 10.2, 0.0, 0.35, 'Cap')
    e.box(0, L, h - 0.2, h + 0.6, 0.0, 0.5, 'Cap')


def block(b, pts_uv, h, kinds):
    """Prism over a local polygon with per-edge facade kinds (by outward direction), roof and hvac."""
    outer = uv_ring(pts_uv)
    n = len(outer)
    for i in range(n):
        e = Edge(b, outer[i], outer[(i + 1) % n])
        d = Vector((e.n.x, e.n.y, 0))
        if d.dot(FRONT) > 0.7:
            kind = kinds[0]
        elif d.dot(FRONT) < -0.7:
            kind = 'back'
        else:
            kind = kinds[1]
        facade(b, e, h, kind)
    b.cap([outer], h, 'Roof')
    COLL.append((outer, -6.0, h))
    return outer


def hvac(b, u0, u1, v0, v1, z, seed):
    import random
    rng = random.Random(seed)
    u = u0
    while u < u1 - 6:
        w, d, t = rng.uniform(3, 6), rng.uniform(2.5, 5), rng.uniform(1.4, 2.4)
        v = rng.uniform(v0, v1 - d)
        box(b, u, u + w, v, v + d, z, z + t, 'Hvac')
        x, y, _ = P(u + w / 2, v + d / 2)
        b.prism(x, y, z + t, z + t + 0.1, min(w, d) * 0.3, 8, 'Louvre')
        u += rng.uniform(10, 24)


def vault(b, cu, span, v0, v1, z0, rise):
    """Barrel vault skylight along v: blue-grey ribbed roof, glazed arched ends."""
    R = (span * span / 4 + rise * rise) / (2 * rise)
    a_max = math.asin(span / 2 / R)
    steps = 12
    arch = [(R * math.sin(-a_max + 2 * a_max * k / steps), z0 + R * math.cos(-a_max + 2 * a_max * k / steps) - (R - rise)) for k in range(steps + 1)]
    axis = Vector(P(cu, (v0 + v1) / 2, z0 + rise - R))
    for (ua, za), (ub, zb) in zip(arch, arch[1:]):
        quad = [P(cu + ua, v0, za), P(cu + ub, v0, zb), P(cu + ub, v1, zb), P(cu + ua, v1, za)]
        m = (Vector(quad[0]) + Vector(quad[2])) / 2
        out = Vector((m.x - axis.x, m.y - axis.y, m.z - axis.z))
        out = out - FRONT * out.dot(FRONT)
        oriented(b, quad, 'RoofBlue', out)
    for k in range(int((v1 - v0) // 6) + 1):
        v = v0 + k * 6
        for (ua, za), (ub, zb) in zip(arch, arch[1:]):
            ra = Vector((ua, za - (z0 + rise - R))).normalized() * 0.12
            rb = Vector((ub, zb - (z0 + rise - R))).normalized() * 0.12
            quad = [P(cu + ua + ra.x, v - 0.2, za + ra.y), P(cu + ub + rb.x, v - 0.2, zb + rb.y),
                    P(cu + ub + rb.x, v + 0.2, zb + rb.y), P(cu + ua + ra.x, v + 0.2, za + ra.y)]
            m = (Vector(quad[0]) + Vector(quad[2])) / 2
            out = Vector((m.x - axis.x, m.y - axis.y, m.z - axis.z))
            oriented(b, quad, 'Steel', out - FRONT * out.dot(FRONT))
    # glazed arched gable at the front, solid at the back
    for v, mat, out in ((v1, 'GlassVault', FRONT), (v0, 'Stone', -FRONT)):
        for (ua, za), (ub, zb) in zip(arch, arch[1:]):
            oriented(b, [P(cu + ua, v, z0), P(cu + ub, v, z0), P(cu + ub, v, zb), P(cu + ua, v, za)], mat, out)
        if mat == 'GlassVault':
            for k in range(0, steps + 1, 2):
                ua, za = arch[k]
                oriented(b, [P(cu + ua - 0.12, v + 0.05, z0), P(cu + ua + 0.12, v + 0.05, z0), P(cu + ua + 0.12, v + 0.05, za), P(cu + ua - 0.12, v + 0.05, za)], 'Frame', out)
            oriented(b, [P(cu - span / 2, v + 0.05, z0 + rise * 0.55), P(cu + span / 2, v + 0.05, z0 + rise * 0.55), P(cu + span / 2, v + 0.05, z0 + rise * 0.55 + 0.25), P(cu - span / 2, v + 0.05, z0 + rise * 0.55 + 0.25)], 'Frame', out)


def Q(u, v, z=0.0):
    return Vector(P(u, v, z))


def slat(b, a, c, width, ztop, depth, mat):
    """Rectangular bar from site point a to c (u, v) hanging `depth` below the sloped ceiling `ztop(v)`: three faces."""
    d = Vector((c[0] - a[0], c[1] - a[1])).normalized()
    nu, nv = -d.y * width / 2, d.x * width / 2
    lo = lambda p, k: Q(p[0] + k * nu, p[1] + k * nv, ztop(p[1]) - depth)
    hi = lambda p, k: Q(p[0] + k * nu, p[1] + k * nv, ztop(p[1]))
    oriented(b, [tuple(lo(a, -1)), tuple(lo(a, 1)), tuple(lo(c, 1)), tuple(lo(c, -1))], mat, -UP)
    for k in (-1, 1):
        out = Q(k * nu, k * nv) - Q(0, 0)
        oriented(b, [tuple(lo(a, k)), tuple(lo(c, k)), tuple(hi(c, k)), tuple(hi(a, k))], mat, out)


def canopy(b, cu, V, hw=16.0, proj=13.0, zc=8.9, tilt=0.5):
    """Brass coffered lattice canopy over the main entrance: a deep grid of beams under a dark ceiling, a warm light
    point in every coffer, a thick brass fascia, tilted slightly down to the front, hung from the sign block."""
    depth, pitch = 0.85, 1.25

    def zt(v):
        return zc - tilt * (v - V) / proj

    nu, nv = round(2 * hw / pitch), round(proj / pitch)
    oriented(b, [P(cu - hw, V, zt(V)), P(cu + hw, V, zt(V)), P(cu + hw, V + proj, zt(V + proj)), P(cu - hw, V + proj, zt(V + proj))], 'Canopy', -UP)
    oriented(b, [P(cu - hw, V, zt(V) + 0.3), P(cu + hw, V, zt(V) + 0.3), P(cu + hw, V + proj, zt(V + proj) + 0.3),
                 P(cu - hw, V + proj, zt(V + proj) + 0.3)], 'Brass', UP)
    for i in range(nu + 1):  # beams along v
        u = cu - hw + 2 * hw * i / nu
        slat(b, (u, V), (u, V + proj), 0.16, zt, depth, 'Brass')
    for j in range(1, nv + 1):  # cross beams along u, a touch shallower so the two bottoms never coincide
        v = V + proj * j / nv
        slat(b, (cu - hw, v), (cu + hw, v), 0.16, zt, depth - 0.07, 'Brass')
    for i in range(nu):  # a warm light point in the middle of every coffer
        for j in range(nv):
            u, v = cu - hw + 2 * hw * (i + 0.5) / nu, V + proj * (j + 0.5) / nv
            z = zt(v) - 0.03
            oriented(b, [P(u - 0.13, v - 0.13, z), P(u + 0.13, v - 0.13, z), P(u + 0.13, v + 0.13, z), P(u - 0.13, v + 0.13, z)], 'LEDWarm', -UP)
    zf = zt(V + proj)  # fascia: front bar and both sloped sides, with a warm line under the front edge
    box(b, cu - hw - 0.2, cu + hw + 0.2, V + proj - 0.1, V + proj + 0.2, zf - depth - 0.1, zf + 0.3, 'Brass')
    box(b, cu - hw, cu + hw, V + proj - 0.1, V + proj + 0.1, zf - depth - 0.16, zf - depth - 0.1, 'LEDWarm')
    for s_ in (-1, 1):
        u = cu + s_ * hw
        for uu, out in ((u + s_ * 0.2, EAST * s_), (u - s_ * 0.1, -EAST * s_)):
            oriented(b, [P(uu, V, zt(V) - depth - 0.1), P(uu, V + proj, zf - depth - 0.1), P(uu, V + proj, zf + 0.3), P(uu, V, zt(V) + 0.3)], 'Brass', out)
    for k in range(4):  # tie rods up to the sign block
        u = cu - hw + 2 * hw * (k + 0.5) / 4
        beam(b, P(u, V + proj, zf + 0.3), P(u, V + 0.5, 13.5), 0.05, 'SteelDark')


def entrance(b):
    """Pier portico on both sides, steel-lattice canopy over the doors, blank sign block above."""
    BU0, BU1, V = 137.0, 210.0, 88.5
    for u0, u1 in ((138.0, 163.0), (193.0, 209.0)):
        box(b, u0, u1, V, V + 5.5, 8.6, 9.5, 'StoneWhite', bottom=True)
        box(b, u0 - 0.2, u1 + 0.2, V + 5.3, V + 5.7, 9.5, 10.1, 'Cap')
        u = u0 + 1.0
        while u < u1:
            box(b, u, u + 1.4, V + 4.2, V + 5.4, 1.0, 8.6, 'StoneWhite')
            box(b, u - 0.15, u + 1.55, V + 4.1, V + 5.5, 0.0, 1.0, 'Base')
            u += 7.5
    # central entrance: tall glazed bay, steel canopy with warm edge lights, blank sign block
    cu = 178.0
    for k in range(9):
        u = cu - 10 + k * 2.5
        oriented(b, [P(u - 0.06, V + 0.12, 0.3), P(u + 0.06, V + 0.12, 0.3), P(u + 0.06, V + 0.12, 8.0), P(u - 0.06, V + 0.12, 8.0)], 'Frame', FRONT)
    oriented(b, [P(cu - 10, V + 0.1, 0.3), P(cu + 10, V + 0.1, 0.3), P(cu + 10, V + 0.1, 8.0), P(cu - 10, V + 0.1, 8.0)], 'Glass', FRONT)
    # revolving doors strip
    oriented(b, [P(cu - 4, V + 0.14, 0.3), P(cu + 4, V + 0.14, 0.3), P(cu + 4, V + 0.14, 3.4), P(cu - 4, V + 0.14, 3.4)], 'GlassStore', FRONT)
    canopy(b, cu, V)
    # sign block (blank panel): projecting cream frame with an empty light-grey face
    box(b, cu - 19, cu + 19, V - 0.1, V + 1.1, 10.4, 17.2, 'StoneWhite')
    oriented(b, [P(cu - 17, V + 1.12, 11.6), P(cu + 17, V + 1.12, 11.6), P(cu + 17, V + 1.12, 16.0), P(cu - 17, V + 1.12, 16.0)], 'Blank', FRONT)
    COLL.append((uv_ring([(cu - 19, V), (cu + 19, V), (cu + 19, V + 1.1), (cu - 19, V + 1.1)]), 10.4, 17.2))


def tower(b, cu, cv):
    """Four-legged steel lattice tower carrying a clock cube, a blank screen panel and a lattice crown."""
    z_top = 24.0

    def leg(z):
        k = 2.1 - 0.9 * z / z_top
        return [(cu - k, cv - k), (cu + k, cv - k), (cu + k, cv + k), (cu - k, cv + k)]

    levels = [0, 4, 8, 12, 16, 20, z_top]
    for z in levels:
        c = leg(z)
        for i in range(4):
            j = (i + 1) % 4
            beam(b, P(*c[i], z), P(*c[j], z), 0.1, 'SteelDark')
    for z0, z1 in zip(levels, levels[1:]):
        a, c = leg(z0), leg(z1)
        for i in range(4):
            beam(b, P(*a[i], z0), P(*c[i], z1), 0.17, 'Steel')
            j = (i + 1) % 4
            beam(b, P(*a[i], z0), P(*c[j], z1), 0.07, 'SteelDark')
    k = 2.1
    for i, (sx, sy) in enumerate([(-1, -1), (1, -1), (1, 1), (-1, 1)]):
        box(b, cu + sx * k - 0.4, cu + sx * k + 0.4, cv + sy * k - 0.4, cv + sy * k + 0.4, -0.5, 0.6, 'Base')
    # blank screen panel facing the front (and back), mid height
    for out, sgn in ((FRONT, 1), (-FRONT, -1)):
        v = cv + sgn * 1.5
        oriented(b, [P(cu - 2.2, v + sgn * 0.08, 12.4), P(cu + 2.2, v + sgn * 0.08, 12.4), P(cu + 2.2, v + sgn * 0.08, 19.6), P(cu - 2.2, v + sgn * 0.08, 19.6)], 'Frame', out)
        oriented(b, [P(cu - 1.95, v + sgn * 0.14, 12.65), P(cu + 1.95, v + sgn * 0.14, 12.65), P(cu + 1.95, v + sgn * 0.14, 19.35), P(cu - 1.95, v + sgn * 0.14, 19.35)], 'Blank', out)
    # clock cube with four faces
    box(b, cu - 2.4, cu + 2.4, cv - 2.4, cv + 2.4, z_top, z_top + 4.8, 'SteelDark')
    zc = z_top + 2.4
    for (du, dv, out) in ((0, 2.45, FRONT), (0, -2.45, -FRONT), (2.45, 0, EAST), (-2.45, 0, -EAST)):
        cx, cy, _ = P(cu + du, cv + dv)
        n = Vector((out.x, out.y, 0))
        t = Vector((-n.y, n.x, 0))
        disc = [(cx + n.x * 0.04 + t.x * 1.8 * math.cos(a) , cy + n.y * 0.04 + t.y * 1.8 * math.cos(a), zc + 1.8 * math.sin(a)) for a in [2 * math.pi * i / 20 for i in range(20)]]
        oriented(b, disc, 'ClockFace', n)
        for ang, ln in ((math.radians(40), 1.4), (math.radians(-70), 1.0)):
            hx, hz = math.cos(ang) * ln, math.sin(ang) * ln
            oriented(b, [(cx + n.x * 0.08 - t.x * 0.07, cy + n.y * 0.08 - t.y * 0.07, zc), (cx + n.x * 0.08 + t.x * 0.07, cy + n.y * 0.08 + t.y * 0.07, zc),
                         (cx + n.x * 0.08 + t.x * (hx + 0.05), cy + n.y * 0.08 + t.y * (hx + 0.05), zc + hz), (cx + n.x * 0.08 + t.x * (hx - 0.05), cy + n.y * 0.08 + t.y * (hx - 0.05), zc + hz)], 'Frame', n)
    # lattice crown
    for sx in (-1, 1):
        for sy in (-1, 1):
            beam(b, P(cu + sx * 2.4, cv + sy * 2.4, z_top + 4.8), P(cu + sx * 0.8, cv + sy * 0.8, z_top + 7.6), 0.12, 'Steel')
    beam(b, P(cu, cv, z_top + 7.6), P(cu, cv, z_top + 9.0), 0.1, 'Steel')
    COLL.append((uv_ring([(cu - 2.2, cv - 2.2), (cu + 2.2, cv - 2.2), (cu + 2.2, cv + 2.2), (cu - 2.2, cv + 2.2)]), -1.0, z_top + 4.8))


def wing_extras(b):
    """East wing: glass bay on the front, red base band, blank billboard panels on the courtyard face."""
    # glazed bay projecting from the front (north) wall near its west end
    v = 155.7
    box(b, 214.0, 232.0, v, v + 2.2, 7.0, 11.4, 'Frame')
    oriented(b, [P(214.4, v + 2.25, 7.3), P(231.6, v + 2.25, 7.3), P(231.6, v + 2.25, 11.1), P(214.4, v + 2.25, 11.1)], 'Glass', FRONT)
    for k in range(1, 8):
        u = 214 + k * 18 / 8
        oriented(b, [P(u - 0.07, v + 2.27, 7.0), P(u + 0.07, v + 2.27, 7.0), P(u + 0.07, v + 2.27, 11.4), P(u - 0.07, v + 2.27, 11.4)], 'Frame', FRONT)
    # red fascia band over the shop glazing on the front and courtyard faces
    box(b, 210.2, 281.6, v, v + 0.5, 4.9, 6.0, 'Red')
    for vv in (110.0, 135.0):
        box(b, 209.4, 210.0, vv - 7, vv + 7, 4.9, 6.0, 'Red')
    # blank billboard panels on the courtyard (west) face, framed
    for vv in (101.0, 120.0, 139.0):
        for u, ln in ((209.45, 0.0),):
            pts = [P(209.4, vv - 4, 7.5), P(209.4, vv + 4, 7.5), P(209.4, vv + 4, 12.3), P(209.4, vv - 4, 12.3)]
            oriented(b, [P(209.35, vv - 4.2, 7.3), P(209.35, vv + 4.2, 7.3), P(209.35, vv + 4.2, 12.5), P(209.35, vv - 4.2, 12.5)], 'Frame', -EAST)
            oriented(b, [P(209.3, vv - 3.8, 7.7), P(209.3, vv + 3.8, 7.7), P(209.3, vv + 3.8, 12.1), P(209.3, vv - 3.8, 12.1)], 'Blank', -EAST)


def ground_quad(b, pts, mat, dz):
    """Upward quad whose corners (u, v) each follow the terrain."""
    oriented(b, [P(u, v, terrain(u, v) + dz) for u, v in pts], mat, UP)


def drape(b, u0, u1, v0, v1, mat, dz=0.06, step=5.0):
    nu, nv = max(1, round((u1 - u0) / step)), max(1, round((v1 - v0) / step))
    for i in range(nu):
        for j in range(nv):
            a, c = u0 + (u1 - u0) * i / nu, u0 + (u1 - u0) * (i + 1) / nu
            d, e = v0 + (v1 - v0) * j / nv, v0 + (v1 - v0) * (j + 1) / nv
            ground_quad(b, [(a, d), (c, d), (c, e), (a, e)], mat, dz)


def drape_ring(b, cu, cv, r0, r1, mat, dz=0.06, segs=48):
    for i in range(segs):
        a0, a1 = math.tau * i / segs, math.tau * (i + 1) / segs
        pts = [(cu + r * math.cos(a), cv + r * math.sin(a)) for r, a in ((r0, a0), (r1, a0), (r1, a1), (r0, a1))]
        if r0 == 0:
            pts = pts[1:3] + [(cu, cv)]
        ground_quad(b, pts, mat, dz)


def fountain_roundabout(b, cu, cv):
    """Ring road around a landscaped island with a stone-rimmed basin, a tiered fountain and low jets."""
    z = terrain(cu, cv)
    x, y, _ = P(cu, cv)
    drape_ring(b, cu, cv, 13.4, 24.0, 'Asphalt', 0.06)
    drape_ring(b, cu, cv, 8.4, 13.0, 'Grass', 0.1)
    b.lathe(x, y, [(13.4, z - 0.5), (13.4, z + 0.2), (13.0, z + 0.2), (13.0, z + 0.1)], 'Cap', segs=48, caps=False)
    b.lathe(x, y, [(8.5, z - 0.5), (8.5, z + 0.9), (7.7, z + 0.9), (7.7, z + 0.5)], 'StoneWhite', segs=32, caps=False)
    b.lathe(x, y, [(7.7, z + 0.5), (0, z + 0.5)], 'Water', segs=32)
    b.lathe(x, y, [(0.9, z + 0.5), (0.9, z + 2.3), (3.0, z + 2.9), (2.8, z + 3.1), (0.0, z + 2.7)], 'StoneWhite', segs=24)
    b.lathe(x, y, [(0.4, z + 2.9), (0.05, z + 6.8)], 'Jet', segs=8, caps=False)
    for k in range(10):  # low jets around the basin
        a = math.tau * k / 10
        b.lathe(x + 5.2 * math.cos(a), y + 5.2 * math.sin(a), [(0.18, z + 0.5), (0.03, z + 2.4)], 'Jet', segs=6, caps=False)


def lamp_post(b, u, v, arm=1.2, height=9.0):
    z = terrain(u, v)
    x, y, _ = P(u, v)
    b.prism(x, y, z, z + height, 0.1, 6, 'SteelDark')
    box(b, u - arm, u, v - 0.05, v + 0.05, z + height - 0.1, z + height, 'SteelDark')
    box(b, u - arm - 0.5, u - arm + 0.5, v - 0.2, v + 0.2, z + height - 0.2, z + height - 0.08, 'LEDWarm')


def car(b, u, v, mat, rng):
    """Parked car nose-in along v: body, glass cabin, dark underside for the wheels."""
    z = terrain(u, v)
    w, ln = 0.92, rng.uniform(4.2, 4.8)
    v0 = v - ln / 2
    box(b, u - w + 0.05, u + w - 0.05, v0 + 0.5, v0 + ln - 0.5, z + 0.05, z + 0.34, 'CarDark')
    box(b, u - w, u + w, v0, v0 + ln, z + 0.3, z + 0.95, mat)
    c0, c1 = v0 + ln * 0.28, v0 + ln * 0.78
    box(b, u - w + 0.08, u + w - 0.08, c0, c1, z + 0.95, z + 1.45, 'Glass')
    oriented(b, [P(u - w + 0.1, c0 + 0.3, z + 1.46), P(u + w - 0.1, c0 + 0.3, z + 1.46), P(u + w - 0.1, c1 - 0.3, z + 1.46), P(u - w + 0.1, c1 - 0.3, z + 1.46)], mat, UP)


def parking(b):
    """Asphalt apron with double bays of painted stalls and parked cars, the access road and lamp posts."""
    import random
    rng = random.Random(77)
    drape(b, 4.0, 206.0, 99.5, 150.0, 'Asphalt', 0.06)
    drape(b, 52.0, 206.0, 150.0, 160.0, 'Asphalt', 0.06)
    drape(b, 118.0, 218.0, 88.5, 99.5, 'Pave', 0.05)   # forecourt under the canopy
    for u in range(54, 206, 8):  # dashed centre line of the access road
        ground_quad(b, [(u, 154.9), (u + 4, 154.9), (u + 4, 155.1), (u, 155.1)], 'Line', 0.1)
    for lot in ((6.0, 56.0), (66.0, 204.0)):
        for v0 in (100.5, 118.5, 136.5)[:3 if lot[0] > 60 else 2]:  # double bays: stalls | aisle | stalls (one row on the last)
            for row_v in (v0, v0 + 11.0)[:1 if (v0 > 130 and lot[0] > 60) else 2]:
                n = int((lot[1] - lot[0]) / 2.5)
                for k in range(n + 1):
                    u = lot[0] + k * 2.5
                    ground_quad(b, [(u - 0.06, row_v), (u + 0.06, row_v), (u + 0.06, row_v + 5.0), (u - 0.06, row_v + 5.0)], 'Line', 0.1)
                    if k < n and rng.random() < 0.55 and math.hypot(u + 1.25 - 152.0, row_v + 2.5 - 104.0) > 7.0:  # clock tower base
                        car(b, u + 1.25, row_v + (2.6 if row_v > v0 else 2.4), rng.choice(CARS), rng)
            # island with a kerb between double bays
            for a in range(int(lot[0]), int(lot[1]), 6):
                a1 = min(a + 6, lot[1])
                zk = terrain((a + a1) / 2, v0 + 16.7)
                box(b, a, a1, v0 + 16.0, v0 + 17.4, zk - 0.25, zk + 0.16, 'Cap')
            if v0 < 130:
                for u in range(int(lot[0]) + 8, int(lot[1]) - 2, 22):
                    lamp_post(b, u, v0 + 16.7)
    for u in range(10, 205, 24):  # along the building front, clear of the entrance forecourt
        if not 140 < u < 216:
            lamp_post(b, u, 99.2)


def plant(b, u0, v0, z, seed):
    """Rooftop plant: a louvred plant room, chillers with fans, a cooling tower, a duct run and two stacks."""
    import random
    rng = random.Random(seed)
    box(b, u0, u0 + 12, v0, v0 + 8, z, z + 3.4, 'Hvac')
    box(b, u0 - 0.1, u0 + 12.1, v0 - 0.1, v0 + 8.1, z + 3.4, z + 3.6, 'Cap')
    for k in range(7):  # louvre bands on the front and east faces
        zz = z + 0.6 + k * 0.38
        oriented(b, [P(u0 + 1.5, v0 + 8.04, zz), P(u0 + 10.5, v0 + 8.04, zz), P(u0 + 10.5, v0 + 8.04, zz + 0.2), P(u0 + 1.5, v0 + 8.04, zz + 0.2)], 'Louvre', FRONT)
        oriented(b, [P(u0 + 12.04, v0 + 1.2, zz), P(u0 + 12.04, v0 + 6.8, zz), P(u0 + 12.04, v0 + 6.8, zz + 0.2), P(u0 + 12.04, v0 + 1.2, zz + 0.2)], 'Louvre', EAST)
    for k in range(3):  # chillers with a fan on top
        cu = u0 + 15 + k * 6.4
        box(b, cu, cu + 5.4, v0 + 0.5, v0 + 3.1, z, z + 2.2, 'Hvac')
        for f in (1.35, 4.05):
            x, y, _ = P(cu + f, v0 + 1.8)
            b.prism(x, y, z + 2.2, z + 2.3, 0.95, 10, 'Louvre')
        box(b, cu, cu + 5.4, v0 + 3.1, v0 + 3.14, z + 0.3, z + 1.9, 'Louvre')
    box(b, u0 + 14, u0 + 18, v0 + 5.5, v0 + 9.5, z, z + 3.4, 'Hvac')  # cooling tower
    x, y, _ = P(u0 + 16, v0 + 7.5)
    b.prism(x, y, z + 3.4, z + 3.5, 1.4, 12, 'Louvre')
    for k in range(5):
        zz = z + 0.4 + k * 0.55
        oriented(b, [P(u0 + 14.3, v0 + 9.54, zz), P(u0 + 17.7, v0 + 9.54, zz), P(u0 + 17.7, v0 + 9.54, zz + 0.3), P(u0 + 14.3, v0 + 9.54, zz + 0.3)], 'Louvre', FRONT)
    box(b, u0 + 12.1, u0 + 14.0, v0 + 5.0, v0 + 6.0, z + 2.0, z + 2.9, 'Steel')
    for k, (du, dv) in enumerate(((2.0, 2.0), (5.0, 2.0))):
        x, y, _ = P(u0 + du, v0 + dv)
        b.prism(x, y, z + 3.6, z + 7.2 - k, 0.35, 8, 'Steel')
        b.prism(x, y, z + 7.2 - k, z + 7.4 - k, 0.5, 8, 'SteelDark')
    for k in range(3):  # a few smaller package units around the plant
        du, dv = rng.uniform(0, 8), rng.uniform(-8, -4)
        box(b, u0 + du, u0 + du + 3, v0 + dv, v0 + dv + 2, z, z + 1.5, 'Hvac')


def main():
    scene_setup('Majidi Mall')
    b = Builder(COLOURS, JITTER, 4411, ROUGH)
    block(b, [(0, 0), (72, 0), (72, 97.5), (29.9, 98.1), (0, 78.2)], 10.5, ('front-red', 'side'))
    block(b, [(72, 0), (137, 0), (137, 88.5), (72, 88.5)], 12.0, ('front-red', 'side'))
    block(b, [(137, 0), (210, 0), (210, 88.5), (137, 88.5)], 16.0, ('front-cream', 'side'))
    block(b, [(210, 0), (263, 0), (263, 137), (281.5, 136.4), (281.5, 155.7), (210, 155.7)], 13.5, ('front-cream', 'side'))
    # roof dressing: HVAC, vault skylights with solid plinths up to their springing line
    hvac(b, 4, 70, 4, 60, 10.5, 1)
    hvac(b, 212, 260, 4, 130, 13.5, 2)
    for cu in (95.0, 140.0, 185.0):
        top = 16.0
        z0 = top
        if cu < 130:
            box(b, cu - 12.5, cu + 12.5, 10.0, 76.0, 12.0, 16.0, 'Stone')
            COLL.append((uv_ring([(cu - 12.5, 10.0), (cu + 12.5, 10.0), (cu + 12.5, 76.0), (cu - 12.5, 76.0)]), 12.0, 16.0))
        vault(b, cu, 24.0, 10.0, 76.0, z0, 6.5)
    entrance(b)
    tower(b, 152.0, 104.0)
    wing_extras(b)
    plant(b, 8.0, 66.0, 10.5, 5)
    plant(b, 110.0, 76.0, 12.0, 6)
    plant(b, 218.0, 12.0, 13.5, 7)
    plant(b, 218.0, 74.0, 13.5, 8)
    fountain_roundabout(b, 30.0, 160.0)
    parking(b)
    ob = b.finish('Majidi Mall', bpy.data.collections['Export'], weather=True, growth=WEATHER_GROWTH, keep=GROUND)
    for mat in ob.data.materials:
        if mat.name in EMISSIVE:
            p = next(x for x in mat.node_tree.nodes if x.type == 'BSDF_PRINCIPLED')
            p.inputs['Emission Color'].default_value = (*COLOURS[mat.name], 1)
            p.inputs['Emission Strength'].default_value = EMISSIVE[mat.name]
    build_collider()
    print('majidi mall', len(ob.data.polygons), 'faces')


def build_collider():
    """Walls and roofs of the solid blocks, the sign block and the tower base."""
    c = bmesh.new()
    for pts, z0, z1 in COLL:
        for a, d in zip(pts, pts[1:] + pts[:1]):
            c.faces.new([c.verts.new(p) for p in ((*a, z0), (*d, z0), (*d, z1), (*a, z1))])
        vs = [[Vector((x, y, 0)) for x, y in pts]]
        flat = vs[0]
        for tri in tessellate_polygon(vs):
            c.faces.new([c.verts.new((flat[i].x, flat[i].y, z1)) for i in tri])
    me = bpy.data.meshes.new('Collider')
    c.to_mesh(me)
    c.free()
    ob = bpy.data.objects.new('Collider', me)
    bpy.data.collections['Collider'].objects.link(ob)
    ob.hide_render = True


main()
