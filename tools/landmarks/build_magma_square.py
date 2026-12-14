"""Builds Magma Square (open-air lifestyle mall at the American University gate, Kirkuk road) on its game footprint,
after ~235 reference photos and the satellite view (docs/landmarks-brief.md, "magma_square").

The baked footprint is an L: a 121.5 x 88 m rectangle along the road plus a 49 x 34 m leg to the south-west. Laid
out in a (u, v) grid from the north-west corner (u east along the road, v south into the site): a two-storey shop
row on the road, west / south / east shop blocks around a central plaza with checkerboard paving and floor
fountains, a grey metal rotunda with a white ring canopy, timber-slat soffits under white LED canopies, stone
planters with trees, wooden kiosks, cafe seating, string lights over the lanes, a kids hall and a five-a-side
pitch in the leg, and outside the east front a stone entrance tower and a parking lot under shade sails.
The plaza and lanes are walkable (they are in the collider). No names or logos (CLAUDE.md): sign panels are blank.
Run headless via run.py with the frame JSON (footprint, frame centre, groundY and a terrain grid around the site).
"""
import math

import bmesh
import bpy
from mathutils import Vector
from blender_kit import Builder, Edge, load_frame, ring, scene_setup

FRAME = load_frame()
COLOURS = {
    'Stone': (0.72, 0.64, 0.5),
    'StoneWhite': (0.82, 0.8, 0.75),
    'Cap': (0.86, 0.85, 0.82),
    'Canopy': (0.88, 0.88, 0.86),
    'Timber': (0.24, 0.12, 0.05),
    'Frame': (0.06, 0.06, 0.065),
    'Glass': (0.05, 0.07, 0.08),
    'GlassShop': (0.16, 0.12, 0.08),
    'Louver': (0.32, 0.33, 0.34),
    'Red': (0.6, 0.03, 0.02),
    'Metal': (0.2, 0.21, 0.22),
    'Seam': (0.1, 0.1, 0.11),
    'Roof': (0.42, 0.42, 0.41),
    'Hvac': (0.6, 0.6, 0.6),
    'Base': (0.4, 0.37, 0.32),
    'Pave': (0.62, 0.59, 0.53),
    'TileLight': (0.8, 0.78, 0.72),
    'TileDark': (0.5, 0.45, 0.4),
    'Water': (0.78, 0.86, 0.92),
    'Wood': (0.5, 0.33, 0.17),
    'RoofBlue': (0.22, 0.28, 0.34),
    'Soil': (0.12, 0.08, 0.05),
    'Leaf': (0.1, 0.25, 0.06),
    'Bark': (0.18, 0.12, 0.07),
    'ChairDark': (0.05, 0.05, 0.05),
    'TableTop': (0.75, 0.75, 0.72),
    'Steel': (0.45, 0.46, 0.47),
    'LED': (1.0, 0.97, 0.9),
    'LEDWarm': (1.0, 0.7, 0.35),
    'LitWhite': (0.9, 0.9, 0.88),
    'LitBlue': (0.15, 0.35, 0.8),
    'LitRed': (0.8, 0.08, 0.06),
    'Screen': (0.35, 0.55, 0.9),
    'PanelWhite': (0.8, 0.81, 0.82),
    'Orange': (0.8, 0.25, 0.03),
    'Blue': (0.05, 0.25, 0.6),
    'Turf': (0.06, 0.22, 0.05),
    'Line': (0.85, 0.85, 0.85),
    'Asphalt': (0.11, 0.11, 0.115),
    'Sail': (0.9, 0.9, 0.88),
}
JITTER = {'Stone': 0.06, 'StoneWhite': 0.05, 'Pave': 0.06, 'TileLight': 0.04, 'TileDark': 0.05, 'Wood': 0.12,
          'Roof': 0.04, 'Leaf': 0.15, 'Asphalt': 0.05, 'Turf': 0.06, 'Metal': 0.04}
ROUGH = {'Canopy': 0.5, 'Metal': 0.45, 'Steel': 0.4, 'TileLight': 0.35, 'TileDark': 0.35, 'Cap': 0.6,
         'Screen': 0.3, 'Frame': 0.5}
EMISSIVE = {'Water': 0.5, 'LED': 2.0, 'LEDWarm': 2.0, 'LitWhite': 1.2, 'LitBlue': 1.2, 'LitRed': 1.2, 'Screen': 1.6}
BASE = -8.5  # plinth depth: the site falls ~7.7 m to the south-west
GF = 4.6  # ground-floor height (canopy underside)
LONG, DEEP, LEG_U, LEG_V = 121.5, 88.1, 49.35, 122.5

FP = [Vector(p) for p in ring(FRAME['footprint'], FRAME)]
NW = FP[0]
UAX = (FP[1] - FP[0]).normalized()
VAX = Vector((UAX.y, -UAX.x))  # into the site (south-south-west)
COLL = []  # collider boxes: list of (corner points 8) built at the end
COLL_FACES = []


def P(u, v, z=0.0):
    q = NW + UAX * u + VAX * v
    return (q.x, q.y, z)


def terrain(u, v):
    """Terrain height (m, relative to the plaza floor) at site coordinates (u, v)."""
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
    """Face whose normal points along `out` (a Vector), whatever the vertex order."""
    v = [Vector(p) for p in pts]
    n = (v[1] - v[0]).cross(v[2] - v[0])
    if n.dot(out) < 0:
        pts = pts[::-1]
    return b.face(pts, mat, tint)


def box(b, u0, u1, v0, v1, z0, z1, mat, bottom=False, collide=False):
    """Axis box in site coordinates."""
    c = [P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)]
    lo = [(x, y, z0) for x, y, _ in c]
    hi = [(x, y, z1) for x, y, _ in c]
    up = Vector((0, 0, 1))
    oriented(b, hi, mat, up)
    if bottom:
        oriented(b, lo, mat, -up)
    mid = Vector(P((u0 + u1) / 2, (v0 + v1) / 2))
    for i in range(4):
        j = (i + 1) % 4
        quad = [lo[i], lo[j], hi[j], hi[i]]
        m = (Vector(lo[i]) + Vector(lo[j])) / 2
        out = Vector((m.x - mid.x, m.y - mid.y, 0))
        oriented(b, quad, mat, out)
    if collide:
        COLL.append((u0, u1, v0, v1, z0, z1))


def quad_uv(b, u0, u1, v0, v1, z, mat, up=True):
    oriented(b, [P(u0, v0, z), P(u1, v0, z), P(u1, v1, z), P(u0, v1, z)], mat, Vector((0, 0, 1 if up else -1)))


def side_edge(b, u0, v0, u1, v1, centre):
    """Edge from (u0, v0) to (u1, v1) with its outward side away from `centre` (u, v)."""
    a, c = Vector(P(u0, v0)[:2]), Vector(P(u1, v1)[:2])
    e = Edge(b, a, c)
    mid = (a + c) / 2
    if e.n.dot(mid - Vector(P(*centre)[:2])) < 0:
        e = Edge(b, c, a)
    return e


def shopfront(b, e, h, seed):
    """Glazed ground floor, white LED canopy over a timber-slat soffit, blank lit fascias, stone upper floor with
    louvred windows or red square niches, white coping."""
    L = e.len
    e.wall(0, L, BASE, 0.25, 0.02, 'Base')
    n = max(1, round(L / 6.0))
    bay = L / n
    for i in range(n):
        u0, u1 = i * bay, (i + 1) * bay
        e.wall(u0 + 0.12, u1 - 0.12, 0.25, GF, -0.15, 'GlassShop' if (i + seed) % 3 else 'Glass')
        e.flat(u0 + 0.12, u1 - 0.12, 0.25, 0, -0.15, 'Frame')
        e.box(u0 - 0.12, u0 + 0.12, 0, GF, -0.15, 0.06, 'Frame')
        e.box(u0 + 0.12, u1 - 0.12, 2.75, 2.85, -0.15, -0.08, 'Frame')
        if (i + seed) % 4 == 1:  # glass door pair
            mid = (u0 + u1) / 2
            e.box(mid - 0.05, mid + 0.05, 0.25, 2.75, -0.15, -0.06, 'Frame')
            e.box(mid - 0.9, mid + 0.9, 0.25, 0.3, -0.16, -0.05, 'Steel')
        # blank backlit fascia panel on the canopy edge
        lit = ('LitWhite', 'LitBlue', 'LitWhite', 'LitRed')[(i + seed) % 4]
        e.box(u0 + bay * 0.25, u1 - bay * 0.25, GF + 0.55, GF + 1.15, 2.6, 2.72, lit)
        # upper floor bay
        top = h - 0.9
        if (i + seed) % 2 == 0:
            e.wall(u0, u1, GF + 0.45, h, 0, 'Stone', course=1.2, cols=2)
            e.wall(u0 + 0.9, u1 - 0.9, GF + 1.6, top - 0.6, -0.05, 'Glass')
            k = 0
            z = GF + 1.7
            while z < top - 0.7:
                e.box(u0 + 0.7, u1 - 0.7, z, z + 0.08, 0.02, 0.3, 'Louver')
                z += 0.45
                k += 1
        else:
            e.wall(u0, u1, GF + 0.45, h, 0, 'Stone', course=1.2, cols=2)
            for j, (du, dz) in enumerate(((0.25, 0.3), (0.6, 0.55), (0.4, 0.15))):
                if (i + j + seed) % 3 == 0:
                    a = u0 + bay * du
                    zz = GF + 1.2 + (top - GF - 2.2) * dz
                    e.box(a, a + 0.9, zz, zz + 0.9, 0, 0.12, 'Red')
    # canopy: white slab with an LED strip, timber slats underneath
    e.box(0, L, GF, GF + 0.45, 0, 2.7, 'Canopy')
    e.box(0, L, GF - 0.06, GF, 2.55, 2.7, 'LED')
    e.flat(0, L, GF - 0.02, 0.0, 2.55, 'Timber', up=False)
    u = 0.4
    while u < L - 0.3:
        e.box(u, u + 0.12, GF - 0.22, GF - 0.02, 0.05, 2.5, 'Timber')
        u += 0.75
    e.box(-0.1, L + 0.1, h, h + 0.25, -0.35, 0.12, 'Cap')


def backside(b, e, h):
    """Plain stone back wall with high window strips (sides facing the outside of the site)."""
    L = e.len
    e.wall(0, L, BASE, 0.3, 0.02, 'Base')
    e.wall(0, L, 0.3, h, 0, 'Stone', course=1.5, cols=max(1, round(L / 3)))
    n = max(1, round(L / 9))
    for i in range(n):
        a = L * i / n + 2
        e.wall(a, a + L / n - 4, h - 3.0, h - 1.6, 0.03, 'Glass')
    e.box(-0.1, L + 0.1, h, h + 0.25, -0.35, 0.12, 'Cap')


def block(b, u0, u1, v0, v1, h, sides, seed=0, turf=False):
    """Shop block over [u0,u1]x[v0,v1]; sides: dict N/E/S/W -> 'shop' | 'back' | 'blank'."""
    c = ((u0 + u1) / 2, (v0 + v1) / 2)
    edges = {'N': (u0, v0, u1, v0), 'E': (u1, v0, u1, v1), 'S': (u1, v1, u0, v1), 'W': (u0, v1, u0, v0)}
    for k, (a0, b0, a1, b1) in edges.items():
        kind = sides.get(k, 'shop')
        e = side_edge(b, a0, b0, a1, b1, c)
        if kind == 'shop':
            shopfront(b, e, h, seed + len(k))
        elif kind == 'back':
            backside(b, e, h)
        else:
            e.wall(0, e.len, 0, h, 0, 'Stone')
    quad_uv(b, u0, u1, v0, v1, h, 'Roof')
    COLL.append((u0, u1, v0, v1, BASE, h))
    # rooftop plant and, on some blocks, a green roof court with a railing (seen from the satellite)
    for i in range(int((u1 - u0) // 14)):
        uu = u0 + 5 + i * 14
        box(b, uu, uu + 2.4, v0 + 3, v0 + 4.6, h, h + 1.6, 'Hvac')
    if turf:
        a0, a1, b0, b1 = u0 + 9, u1 - 9, v0 + 8, v1 - 8
        quad_uv(b, a0, a1, b0, b1, h + 0.06, 'Turf')
        for (p0, q0, p1, q1) in ((a0, b0, a1, b0), (a1, b0, a1, b1), (a1, b1, a0, b1), (a0, b1, a0, b0)):
            e = side_edge(b, p0, q0, p1, q1, ((a0 + a1) / 2, (b0 + b1) / 2))
            e.box(0, e.len, h + 1.0, h + 1.06, -0.03, 0.03, 'Steel')
            k = 0.0
            while k <= e.len:
                e.box(k - 0.03, k + 0.03, h, h + 1.0, -0.03, 0.03, 'Steel')
                k += 2.0


def rotunda(b, cu, cv):
    """Grey metal drum with horizontal panel seams, a glazed ground floor and a wide white ring canopy."""
    cx, cy, _ = P(cu, cv)
    r = 8.5
    b.lathe(cx, cy, [(r - 0.3, 0.0), (r - 0.3, GF)], 'Glass', segs=32, caps=False)
    for k in range(16):
        a = 2 * math.pi * k / 16
        b.prism(cx + (r - 0.2) * math.cos(a), cy + (r - 0.2) * math.sin(a), 0, GF, 0.18, 6, 'Frame')
    b.lathe(cx, cy, [(12.5, GF), (12.5, GF + 0.55), (r, GF + 0.55)], 'Canopy', segs=40, caps=False)
    b.lathe(cx, cy, [(r, GF), (12.5, GF)], 'Timber', segs=40, caps=False)
    b.lathe(cx, cy, [(12.55, GF - 0.05), (12.55, GF + 0.1)], 'LED', segs=40, caps=False)
    z = GF + 0.55
    k = 0
    while z < 14.5:
        z1 = min(14.5, z + 1.2)
        b.lathe(cx, cy, [(r, z), (r, z1 - 0.06)], 'Metal', segs=40, caps=False)
        b.lathe(cx, cy, [(r - 0.04, z1 - 0.06), (r - 0.04, z1)], 'Seam', segs=40, caps=False)
        z = z1
        k += 1
    b.lathe(cx, cy, [(r + 0.25, 14.5), (r + 0.25, 15.0), (0.0, 15.0)], 'Cap', segs=40, caps=False)
    COLL_FACES.append(('cyl', cx, cy, r, BASE, 15.0))


def tree(b, u, v, z, scale=1.0):
    x, y, _ = P(u, v)
    b.prism(x, y, z, z + 2.4 * scale, 0.13 * scale, 6, 'Bark')
    prof = [(0.0, 1.9), (1.0, 2.2), (1.5, 2.9), (1.45, 3.6), (0.9, 4.2), (0.0, 4.45)]
    b.lathe(x, y, [(rr * scale, zz * scale) for rr, zz in prof], 'Leaf', segs=9, z0=z, caps=False)


def planter(b, u, v, along_u=True, with_tree=True):
    du, dv = (1.6, 0.75) if along_u else (0.75, 1.6)
    box(b, u - du, u + du, v - dv, v + dv, 0.18, 0.85, 'StoneWhite', collide=True)
    box(b, u - du + 0.05, u + du - 0.05, v - dv + 0.05, v + dv - 0.05, 0.0, 0.18, 'LEDWarm')
    quad_uv(b, u - du + 0.1, u + du - 0.1, v - dv + 0.1, v + dv - 0.1, 0.8, 'Soil')
    if with_tree:
        tree(b, u, v, 0.8)


def kiosk(b, u, v):
    """Wooden market hut with a blue-grey gable roof."""
    box(b, u - 1.3, u + 1.3, v - 1.2, v + 1.2, 0, 2.4, 'Wood', collide=True)
    e = side_edge(b, u - 1.3, v + 1.2, u + 1.3, v + 1.2, (u, v))
    e.wall(0.3, 2.3, 0.9, 2.0, 0.02, 'Timber')
    for s in (-1, 1):
        oriented(b, [P(u - 1.5, v + s * 1.45, 2.4), P(u + 1.5, v + s * 1.45, 2.4), P(u + 1.5, v, 3.3), P(u - 1.5, v, 3.3)],
                 'RoofBlue', Vector((0, 0, 1)) + Vector(P(0, s, 0)) - Vector(P(0, 0, 0)))
    for s in (-1, 1):
        oriented(b, [P(u + s * 1.3, v - 1.2, 2.4), P(u + s * 1.3, v + 1.2, 2.4), P(u + s * 1.3, v, 3.25)], 'Wood',
                 Vector(P(s, 0, 0)) - Vector(P(0, 0, 0)))


def cafe_set(b, u, v):
    x, y, _ = P(u, v)
    b.prism(x, y, 0, 0.72, 0.05, 6, 'Steel', top=False)
    b.prism(x, y, 0.72, 0.76, 0.42, 10, 'TableTop')
    for du, dv in ((0.75, 0.0), (-0.75, 0.0), (0.0, 0.75), (0.0, -0.75)):
        cu, cv = u + du, v + dv
        box(b, cu - 0.22, cu + 0.22, cv - 0.22, cv + 0.22, 0.42, 0.47, 'ChairDark')
        for leg_u, leg_v in ((-0.18, -0.18), (0.18, -0.18), (-0.18, 0.18), (0.18, 0.18)):
            box(b, cu + leg_u - 0.02, cu + leg_u + 0.02, cv + leg_v - 0.02, cv + leg_v + 0.02, 0.0, 0.42, 'Steel')
        # back rest on the side away from the table
        bu, bv = cu + du * 0.27, cv + dv * 0.27
        hu, hv = (0.03, 0.22) if du else (0.22, 0.03)
        box(b, bu - hu, bu + hu, bv - hv, bv + hv, 0.47, 0.92, 'ChairDark')


def heater(b, u, v):
    x, y, _ = P(u, v)
    b.prism(x, y, 0, 0.1, 0.3, 8, 'Steel')
    b.lathe(x, y, [(0.09, 0.1), (0.09, 1.7), (0.0, 1.7)], 'LEDWarm', segs=8, caps=False)
    b.lathe(x, y, [(0.1, 1.7), (0.55, 2.15), (0.55, 2.22), (0.0, 2.3)], 'Steel', segs=10, caps=False)


def fountain_jet(b, u, v, height):
    x, y, _ = P(u, v)
    b.prism(x, y, 0.02, 0.05, 0.16, 8, 'Steel')
    b.lathe(x, y, [(0.035, 0.05), (0.03, height * 0.8), (0.12, height * 0.95), (0.08, height + 0.1), (0.0, height + 0.14)],
            'Water', segs=6, caps=False)
    b.lathe(x, y, [(0.6, 0.045), (0.0, 0.05)], 'Water', segs=8, caps=False)


def string_lights(b, u0, v0, u1, v1, z, sag=0.8, bulbs=14):
    """A sagging string of warm bulbs between two canopy edges."""
    for k in range(bulbs + 1):
        t = k / bulbs
        u, v = u0 + (u1 - u0) * t, v0 + (v1 - v0) * t
        zz = z - sag * 4 * t * (1 - t)
        x, y, _ = P(u, v)
        b.prism(x, y, zz - 0.08, zz, 0.06, 4, 'LEDWarm')


def bollard(b, u, v, z):
    x, y, _ = P(u, v)
    b.prism(x, y, z, z + 0.8, 0.09, 6, 'Steel')
    b.prism(x, y, z + 0.6, z + 0.75, 0.095, 6, 'LEDWarm', top=False)


def lamp_post(b, u, v, z, height=8.0):
    x, y, _ = P(u, v)
    b.prism(x, y, z, z + height, 0.11, 6, 'Steel')
    hx, hy, _ = P(u - 1.2, v)
    b.prism(hx, hy, z + height - 0.25, z + height, 0.35, 6, 'Steel')
    b.prism(hx, hy, z + height - 0.3, z + height - 0.25, 0.3, 6, 'LED', top=False)
    box(b, u - 1.2, u, v - 0.05, v + 0.05, z + height - 0.12, z + height - 0.02, 'Steel')


def plaza(b):
    """Checkerboard paving with floor fountains, kiosks, planters, cafe tables and heaters."""
    u0, u1, v0, v1 = 31.0, 79.0, 22.0, 62.0
    tile = 2.4
    nu, nv = int((u1 - u0) / tile), int((v1 - v0) / tile)
    for i in range(nu):
        for j in range(nv):
            a, c = u0 + i * tile, v0 + j * tile
            quad_uv(b, a, a + tile, c, c + tile, 0.04, 'TileLight' if (i + j) % 2 else 'TileDark')
    for i in range(6):
        for j in range(4):
            fountain_jet(b, 42 + i * 4.8, 34 + j * 4.8, 1.4 + 0.5 * ((i + j) % 3))
    for k, u in enumerate((35, 41, 47, 63, 69, 75)):
        kiosk(b, u, 25.5)
    for u in (35, 75):
        for v in (33, 45, 55):
            planter(b, u, v, along_u=False)
    for i in range(4):
        for j in range(2):
            cafe_set(b, 44 + i * 6, 56 + j * 2.8)
    for u in (41, 53, 65, 77):
        heater(b, u, 59.5)


def lanes(b):
    """Planters, trees, heaters and string lights along the lanes between the blocks."""
    for u in range(8, 120, 12):
        if not 50 < u < 62:
            planter(b, u + 0.5, 19.0)
    for v in (66, 76):
        planter(b, 83, v, along_u=False)
    for u in range(92, 120, 9):
        planter(b, u, 52.0, with_tree=u % 2 == 0)
    for u in range(4, 118, 6):
        if not 50 < u < 62:
            string_lights(b, u, 16.2, u + 3, 21.8, 6.2)
    for v in range(20, 86, 6):
        string_lights(b, 80.2, v, 85.8, v + 3, 6.2)
    for u in range(88, 120, 6):
        string_lights(b, u, 48.2, u + 3, 55.8, 6.2)
    for v in (64, 72, 80):
        heater(b, 81.2, v)


def entrance_tower(b, u, v):
    """Stone pylon by the parking with a glazed slot, blank lit panels and a white crown."""
    z0 = terrain(u, v)
    box(b, u - 2.4, u + 2.4, v - 2.4, v + 2.4, z0 - 1, 22.0, 'Stone', collide=True)
    for s in (-1, 1):
        e = side_edge(b, u - 2.4, v + s * 2.4, u + 2.4, v + s * 2.4, (u, v))
        e.wall(1.8, 3.0, z0 + 1.0, 17.0, 0.03, 'Glass')
        e.box(0.6, 4.2, 17.6, 20.4, 0.0, 0.15, 'LitWhite')
    e = side_edge(b, u - 2.4, v - 2.4, u - 2.4, v + 2.4, (u, v))
    e.box(0.6, 4.2, 17.6, 20.4, 0.0, 0.15, 'LitBlue')
    box(b, u - 2.9, u + 2.9, v - 2.9, v + 2.9, 22.0, 22.6, 'Cap')
    box(b, u - 1.2, u + 1.2, v - 1.2, v + 1.2, 22.6, 25.5, 'Cap')
    box(b, u - 1.25, u + 1.25, v - 1.25, v + 1.25, 25.5, 25.7, 'LED')


def roof_screen(b, u0, u1, v, z, facing_v):
    """Big LED screen on steel legs on a roof (blank, it shows a soft glow)."""
    d = 0.4 * facing_v
    box(b, u0, u1, v, v + 0.3, z + 2.0, z + 7.5, 'Frame')
    box(b, u0 + 0.25, u1 - 0.25, v + (0.3 if facing_v > 0 else -0.06), v + (0.36 if facing_v > 0 else 0.0), z + 2.25,
        z + 7.25, 'Screen')
    for uu in (u0 + 1, (u0 + u1) / 2, u1 - 1):
        box(b, uu - 0.12, uu + 0.12, v - d - 0.12, v - d + 0.12, z, z + 2.0, 'Steel')


def kids_hall(b):
    """White metal hall (trampoline and play park) in the south-west leg with orange and blue stripes."""
    u0, u1, v0, v1, h = 0.0, 30.0, DEEP, LEG_V, 12.0
    c = ((u0 + u1) / 2, (v0 + v1) / 2)
    for (a0, b0, a1, b1) in ((u1, v0, u1, v1), (u1, v1, u0, v1), (u0, v1, u0, v0)):
        e = side_edge(b, a0, b0, a1, b1, c)
        e.wall(0, e.len, BASE, 0.3, 0.02, 'Base')
        e.wall(0, e.len, 0.3, h, 0, 'PanelWhite', course=1.0, cols=max(1, round(e.len / 1.2)))
        e.box(0, e.len, 7.0, 7.6, 0, 0.06, 'Orange')
        e.box(0, e.len, 7.8, 8.2, 0, 0.06, 'Blue')
        e.wall(2, e.len - 2, 9.0, 10.8, 0.04, 'Glass')
        e.box(-0.1, e.len + 0.1, h, h + 0.3, -0.3, 0.1, 'Cap')
    e = side_edge(b, u1, v0, u1, v1, c)
    e.wall(e.len / 2 - 3, e.len / 2 + 3, 0.3, 3.6, 0.05, 'Glass')
    e.box(e.len / 2 - 4, e.len / 2 + 4, 3.6, 4.0, 0, 2.5, 'Canopy')
    quad_uv(b, u0, u1, v0, v1, h, 'PanelWhite')
    COLL.append((u0, u1, v0, v1, BASE, h))


def pitch(b):
    """Five-a-side artificial-turf pitch with a net fence frame, in the leg next to the hall."""
    u0, u1, v0, v1 = 31.5, LEG_U - 1.0, DEEP + 2.0, LEG_V - 1.5
    quad_uv(b, 30.0, LEG_U, DEEP, LEG_V, 0.03, 'Pave')
    quad_uv(b, u0, u1, v0, v1, 0.06, 'Turf')
    w = 0.12
    for (a0, a1, b0, b1) in ((u0 + 1, u1 - 1, v0 + 1, v0 + 1 + w), (u0 + 1, u1 - 1, v1 - 1 - w, v1 - 1),
                             (u0 + 1, u0 + 1 + w, v0 + 1, v1 - 1), (u1 - 1 - w, u1 - 1, v0 + 1, v1 - 1),
                             (u0 + 1, u1 - 1, (v0 + v1) / 2 - w / 2, (v0 + v1) / 2 + w / 2)):
        quad_uv(b, a0, a1, b0, b1, 0.08, 'Line')
    for vv in (v0 + 1.2, v1 - 1.2):
        mu = (u0 + u1) / 2
        box(b, mu - 1.5, mu - 1.4, vv - 0.05, vv + 0.05, 0, 2.0, 'Line')
        box(b, mu + 1.4, mu + 1.5, vv - 0.05, vv + 0.05, 0, 2.0, 'Line')
        box(b, mu - 1.5, mu + 1.5, vv - 0.05, vv + 0.05, 2.0, 2.1, 'Line')
    c = ((u0 + u1) / 2, (v0 + v1) / 2)
    for (a0, b0, a1, b1) in ((u0, v0, u1, v0), (u1, v0, u1, v1), (u1, v1, u0, v1), (u0, v1, u0, v0)):
        e = side_edge(b, a0, b0, a1, b1, c)
        e.box(0, e.len, 0, 1.0, -0.05, 0.05, 'Frame')
        e.box(0, e.len, 5.9, 6.0, -0.05, 0.05, 'Steel')
        k = 0.0
        while k <= e.len + 0.01:
            e.box(k - 0.06, k + 0.06, 0, 6.0, -0.06, 0.06, 'Steel')
            k += 3.5
    COLL.append((u0, u1, v0, v0 + 0.1, 0, 6))
    COLL.append((u0, u1, v1 - 0.1, v1, 0, 6))


def steps(b, u0, u1, v_edge, direction, drop):
    """Stairs from the site floor (0) down `drop` metres, outward from v_edge (direction +1 = increasing v)."""
    if drop < 0.15:
        return
    n = max(1, round(drop / 0.17))
    rise = drop / n
    for k in range(n):
        v0 = v_edge + direction * k * 0.32
        v1 = v0 + direction * 0.32
        z1 = -k * rise
        box(b, u0, u1, min(v0, v1), max(v0, v1), z1 - rise - 0.4, z1 - rise + 0.0001 if k == n - 1 else z1 - rise,
            'StoneWhite')
        box(b, u0, u1, min(v0, v1), max(v0, v1), z1 - rise, z1, 'StoneWhite')
    ramp_end = v_edge + direction * n * 0.32
    COLL_FACES.append(('ramp', u0, u1, v_edge, ramp_end, 0.0, -drop))


def parking(b):
    """East parking lot: asphalt draped on the terrain, bay lines, shade-sail rows, lamps and bollards."""
    u0, u1, v0, v1 = LONG + 3, LONG + 50, -2.0, DEEP + 2
    step = 4.0
    us = [u0 + i * step for i in range(int((u1 - u0) / step) + 1)]
    vs = [v0 + j * step for j in range(int((v1 - v0) / step) + 1)]
    for a, a1 in zip(us, us[1:]):
        for c, c1 in zip(vs, vs[1:]):
            pts = [P(a, c, terrain(a, c) + 0.06), P(a1, c, terrain(a1, c) + 0.06), P(a1, c1, terrain(a1, c1) + 0.06),
                   P(a, c1, terrain(a, c1) + 0.06)]
            oriented(b, pts, 'Asphalt', Vector((0, 0, 1)))
    for row in range(3):
        uu = u0 + 14 + row * 12
        for k in range(int((v1 - v0 - 4) / 2.6)):
            vv = v0 + 2 + k * 2.6
            for side in (-1, 1):
                a = uu + side * 2.6
                z = terrain(a, vv) + 0.1
                oriented(b, [P(min(a, uu), vv - 0.06, z), P(max(a, uu), vv - 0.06, z), P(max(a, uu), vv + 0.06, z),
                             P(min(a, uu), vv + 0.06, z)], 'Line', Vector((0, 0, 1)))
        # shade sails: a row of posts carrying tilted white fabric over the bays on both sides
        k = 0
        vv = v0 + 3
        while vv < v1 - 3:
            for side in (-1, 1):
                pu = uu + side * 5.2
                z = terrain(pu, vv)
                x, y, _ = P(pu, vv)
                b.prism(x, y, z, z + 3.2, 0.09, 6, 'Steel')
            zc = terrain(uu, vv)
            for side in (-1, 1):
                pts = [P(uu, vv, zc + 3.5), P(uu, vv + 6, zc + 3.5), P(uu + side * 5.2, vv + 6, zc + 3.0),
                       P(uu + side * 5.2, vv, zc + 3.0)]
                oriented(b, pts, 'Sail', Vector((0, 0, 1)))
                # underside a hair lower: identical vertices would be welded into one single-sided face
                oriented(b, [(x, y, z - 0.03) for x, y, z in pts], 'Sail', Vector((0, 0, -1)))
            x, y, _ = P(uu, vv)
            b.prism(x, y, zc, zc + 3.5, 0.11, 6, 'Steel')
            vv += 6
            k += 1
    for vv in range(4, 88, 16):
        lamp_post(b, LONG + 2.5, vv, terrain(LONG + 2.5, vv))
    for vv in range(2, 88, 5):
        bollard(b, LONG + 1.4, vv + 0.5, terrain(LONG + 1.4, vv + 0.5))


def main():
    scene_setup('Magma Square')
    b = Builder(COLOURS, JITTER, 3713, ROUGH)
    # site floor and the plinth walls down to the sloping terrain
    outline = [(0, 0), (LONG, 0), (LONG, DEEP), (LEG_U, DEEP), (LEG_U, LEG_V), (0, LEG_V)]
    floor = [P(u, v)[:2] for u, v in outline]
    b.cap([floor[::-1] if (Vector(floor[1]) - Vector(floor[0])).cross(Vector(floor[2]) - Vector(floor[1])) < 0 else floor],
          0.02, 'Pave')
    cu, cv = LONG / 2, DEEP / 2
    for (a0, b0), (a1, b1) in zip(outline, outline[1:] + outline[:1]):
        e = side_edge(b, a0, b0, a1, b1, (cu, cv) if not (a0 < LEG_U + 1 and b0 > DEEP - 1 and b1 > DEEP - 1) else (20, 100))
        e.wall(0, e.len, BASE, 0.02, 0.0, 'Base', course=1.0)
    # blocks (u0, u1, v0, v1, height, sides)
    block(b, 0, 52, 0, 16, 11.5, {'N': 'shop', 'W': 'back'}, 1)
    block(b, 60, LONG, 0, 16, 11.5, {'N': 'shop', 'E': 'shop'}, 2)
    block(b, 0, 14, 22, 44, 10.5, {'W': 'back', 'N': 'shop'}, 3)
    block(b, 0, 14, 52, DEEP, 10.5, {'W': 'back', 'S': 'blank'}, 4)
    block(b, 14, 80, 66, DEEP, 10.5, {'W': 'blank', 'S': 'back'}, 5)
    block(b, 86, LONG, 22, 48, 10.5, {'E': 'shop'}, 6, turf=True)
    block(b, 86, LONG, 56, DEEP, 10.5, {'E': 'shop', 'S': 'back'}, 7, turf=True)
    # north gateway from the road into the plaza, and the west passage
    for uu in (52, 60):
        box(b, uu - 0.6, uu + 0.6, -0.6, 1.0, 0, 9.0, 'Stone', collide=True)
    box(b, 51.4, 60.6, -0.8, 1.2, 9.0, 10.2, 'Cap')
    box(b, 52.8, 59.2, -0.85, -0.7, 9.2, 10.0, 'LitWhite')
    rotunda(b, 22.0, 31.5)
    plaza(b)
    lanes(b)
    roof_screen(b, 2.5, 11.5, 48.0, 10.5, 1)
    kids_hall(b)
    pitch(b)
    # stairs where the terrain falls away: north gate, south lane exit
    steps(b, 52.6, 59.4, 0.0, -1, max(0.0, -terrain(56, -1)))
    steps(b, 80.6, 85.4, DEEP, 1, max(0.0, -terrain(83, DEEP + 1)))
    entrance_tower(b, LONG + 7.5, 36.0)
    parking(b)
    ob = b.finish('Magma Square', bpy.data.collections['Export'], weather=True, growth=1.3, keep=('Asphalt', 'Line', 'Pave', 'TileLight', 'TileDark'))
    for mat in ob.data.materials:
        if mat.name in EMISSIVE:
            p = next(x for x in mat.node_tree.nodes if x.type == 'BSDF_PRINCIPLED')
            p.inputs['Emission Color'].default_value = (*COLOURS[mat.name], 1)
            p.inputs['Emission Strength'].default_value = EMISSIVE[mat.name]
    build_collider(floor)
    print('magma square', len(ob.data.polygons), 'faces')


def build_collider(floor):
    """Walkable site floor, plinth walls, solid blocks, rotunda, planters, kiosks, tower, pitch fence and steps."""
    c = bmesh.new()

    def poly(pts):
        c.faces.new([c.verts.new(p) for p in pts])

    poly([(x, y, 0.02) for x, y in floor])
    poly([(x, y, BASE) for x, y in floor])
    for a, d in zip(floor, floor[1:] + floor[:1]):
        poly([(*a, BASE), (*d, BASE), (*d, 0.02), (*a, 0.02)])
    for u0, u1, v0, v1, z0, z1 in COLL:
        cs = [P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)]
        for i in range(4):
            j = (i + 1) % 4
            poly([(cs[i][0], cs[i][1], z0), (cs[j][0], cs[j][1], z0), (cs[j][0], cs[j][1], z1), (cs[i][0], cs[i][1], z1)])
        poly([(x, y, z1) for x, y, _ in cs])
    for item in COLL_FACES:
        if item[0] == 'cyl':
            _, cx, cy, r, z0, z1 = item
            pts = [(cx + r * math.cos(2 * math.pi * k / 16), cy + r * math.sin(2 * math.pi * k / 16)) for k in range(16)]
            for a, d in zip(pts, pts[1:] + pts[:1]):
                poly([(*a, z0), (*d, z0), (*d, z1), (*a, z1)])
            poly([(x, y, z1) for x, y in pts])
        else:
            _, u0, u1, va, vb, za, zb = item
            poly([P(u0, va, za), P(u1, va, za), P(u1, vb, zb), P(u0, vb, zb)])
    me = bpy.data.meshes.new('Collider')
    c.to_mesh(me)
    c.free()
    ob = bpy.data.objects.new('Collider', me)
    bpy.data.collections['Collider'].objects.link(ob)
    ob.hide_render = True


main()
