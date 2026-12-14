"""Builds the character faces in Blender (man and woman) and dumps them as `head_man` / `head_woman` for
`npm run landmark head_<sex>`.

The face replaces the procedural one in createPedestrianGeometry (skull, ears, eyes, brows, nose, lips); hair styles,
moustache and beard stay procedural, so the skull keeps the procedural proportions (pedestrianHead.ts: centre 1.625 m,
radii 0.093 / 0.114 / 0.104, the jaw taper) and the features are sculpted onto it: brow ridge, eye sockets with
eyeballs (iris, pupil, lids, lashes), nose bridge, tip and nostril wings, cheekbones, philtrum, shaped lips with a
mouth line, chin and ears with a rim and bowl. Colour slots via `game_part`: skin 0, brows 1 (hair colour); eyes,
lips and lashes keep fixed colours.

Geometry is built in game coordinates (x right, y up, z forward = −z) and written to Blender as (x, −z, y).

    Blender -b --factory-startup -P tools/landmarks/build_heads.py
"""
import math
import os
import sys

import bpy
import bmesh

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from blender_kit import Builder, scene_setup  # noqa: E402

CY, RX, RY, RZ = 1.625, 0.093, 0.114, 0.104
SEX = {
    'man': dict(jaw=0.88, nose=1.0, lips=1.0, brow=1.0, chin=1.0, lips_rgb=(0.56, 0.37, 0.32), lash=0.6),
    'woman': dict(jaw=0.8, nose=0.82, lips=1.15, brow=0.55, chin=0.75, lips_rgb=(0.66, 0.36, 0.31), lash=1.0),
}
COLOURS = {
    'Skin': (0.8, 0.8, 0.8),
    'Brow': (0.8, 0.8, 0.8),
    'Lip': (0.56, 0.37, 0.32),
    'EyeWhite': (0.93, 0.92, 0.9),
    'Iris': (0.16, 0.09, 0.05),
    'Pupil': (0.02, 0.02, 0.02),
    'Lash': (0.05, 0.04, 0.04),
    'Inner': (0.32, 0.16, 0.14),
}
PARTS = {'Skin': 0, 'Brow': 1}


def clamp01(v):
    return max(0.0, min(1.0, v))


def g(x, s):
    return math.exp(-(x / s) ** 2)


def base(th, ph, jaw):
    """The procedural skull (pedestrianHead.skullPoint): ellipsoid, jaw taper on the lower front, flatter face."""
    st = math.sin(th)
    x = st * math.cos(ph) * RX
    y = CY + math.cos(th) * RY
    z = st * math.sin(ph) * RZ
    fw = clamp01((-z - 0.01) / 0.05)
    lw = clamp01((1.6 - y) / 0.07)
    x *= 1 - (1 - jaw) * fw * lw
    z -= 0.006 * fw * lw
    if z < -0.06:
        z = -0.06 + (z + 0.06) * 0.92
    return [x, y, z]


def relief(x, y, z, o):
    """Outward offset (m) of the face features at a front point (z < 0)."""
    front = clamp01((-z - 0.02) / 0.04)
    if front <= 0:
        return 0.0, 0.0
    ax = abs(x)
    d = 0.0
    # brow ridge and forehead
    d += 0.0035 * o['brow'] * g(y - 1.662, 0.008) * g(ax - 0.03, 0.03)
    # eye sockets (deep at the inner corner) and the temples
    d -= 0.0085 * g(ax - 0.031, 0.015) * g(y - 1.641, 0.011)
    d -= 0.003 * g(ax - 0.074, 0.012) * g(y - 1.65, 0.02)
    # nose: bridge growing to the tip, then the columella tucking in to the lip
    n = o['nose']
    t = clamp01((1.656 - y) / 0.058)
    bridge = 0.024 * n * (t ** 1.4) * g(x, 0.006 + 0.006 * t)
    tip = 0.004 * n * g(y - 1.6, 0.007) * g(x, 0.01)
    under = clamp01((1.6 - y) / 0.01)
    d += (bridge + tip) * (1 - under) + 0.012 * n * g(y - 1.595, 0.004) * g(x, 0.006)
    # nostril wings
    d += 0.009 * n * g(ax - 0.013 * n, 0.006) * g(y - 1.594, 0.006)
    # cheekbones and the cheeks below them
    d += 0.0045 * g(ax - 0.054, 0.016) * g(y - 1.616, 0.012)
    d -= 0.002 * g(ax - 0.05, 0.015) * g(y - 1.585, 0.01)
    # philtrum, lips and the mouth line
    lip = o['lips']
    d += 0.0035 * g(y - 1.583, 0.004) * g(x, 0.012)
    d += 0.0048 * lip * g(y - 1.5765, 0.0038) * g(x, 0.019 * lip)
    d += 0.0052 * lip * g(y - 1.5675, 0.0042) * g(x, 0.017 * lip)
    d -= 0.0024 * g(y - 1.5722, 0.0012) * g(x, 0.022 * lip)
    # chin and its dimple line, jaw corner
    d += 0.006 * o['chin'] * g(y - 1.546, 0.009) * g(x, 0.022)
    d -= 0.0015 * g(y - 1.559, 0.003) * g(x, 0.012)
    d += 0.002 * g(ax - 0.07, 0.012) * g(y - 1.56, 0.015)
    lipmask = g(y - 1.572, 0.0072) * g(x, 0.024 * lip)
    return d * front, lipmask * front


def to_bl(p):
    return (p[0], -p[2], p[1])


def build_face(b, o):
    # Resolution goes to the face: rows bunch up between brow and chin, columns around the front (ph = 3π/2).
    lat, lon = 44, 60

    def theta(t):
        return math.pi * (t - 0.11 * math.sin(2 * math.pi * t))

    def phi(u):
        s = 2 * u - 1  # −1 … 1, 0 = straight ahead
        return 1.5 * math.pi + math.pi * math.copysign(abs(s) ** 1.9, s)

    grid = []
    for i in range(lat + 1):
        th = theta(i / lat)
        row = []
        for j in range(lon):
            ph = phi(j / lon)
            p = base(th, ph, o['jaw'])
            # outward direction of the ellipsoid
            n = [p[0] / RX ** 2, (p[1] - CY) / RY ** 2, p[2] / RZ ** 2]
            ln = math.sqrt(sum(c * c for c in n)) or 1
            n = [c / ln for c in n]
            d, lipmask = relief(p[0], p[1], p[2], o)
            row.append(([p[k] + n[k] * d for k in range(3)], lipmask))
        grid.append(row)
    for i in range(lat):
        for j in range(lon):
            jj = (j + 1) % lon
            a, bq, c, dq = grid[i][j], grid[i][jj], grid[i + 1][jj], grid[i + 1][j]
            m = 'Skin'
            pts = [to_bl(a[0]), to_bl(bq[0]), to_bl(c[0]), to_bl(dq[0])]
            if i == 0:
                b.face([pts[0], pts[2], pts[3]], m)
            elif i == lat - 1:
                b.face([pts[0], pts[1], pts[3]], m)
            else:
                b.face(pts, m)


def surface_z(x, y, o):
    """Front surface depth of the sculpted face at (x, y) (search along the ellipsoid)."""
    by = (y - CY) / RY
    z = -RZ * math.sqrt(max(0.0, 1 - (x / RX) ** 2 - by * by))
    if z < -0.06:
        z = -0.06 + (z + 0.06) * 0.92
    d, _ = relief(x, y, z, o)
    return z - d


def sphere(b, c, r, mat, lat=6, lon=10, squash=(1, 1, 1)):
    for i in range(lat):
        for j in range(lon):
            def P(ii, jj):
                th = math.pi * ii / lat
                ph = 2 * math.pi * jj / lon
                return to_bl((c[0] + math.sin(th) * math.cos(ph) * r * squash[0],
                              c[1] + math.cos(th) * r * squash[1],
                              c[2] + math.sin(th) * math.sin(ph) * r * squash[2]))
            q = [P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)]
            b.face(q[::-1], mat)


def disc(b, c, r, mat, n=10, dz=0.0):
    pts = [to_bl((c[0] + r * math.cos(2 * math.pi * k / n), c[1] + r * math.sin(2 * math.pi * k / n), c[2] + dz)) for k in range(n)]
    b.face(pts[::-1], mat)  # faces forward (−z)


def eyes(b, o):
    for side in (-1, 1):
        x, y = side * 0.031, 1.641
        zs = surface_z(x, y, o)
        r = 0.0118
        c = (x, y, zs + r * 0.62)
        sphere(b, c, r, 'EyeWhite', 7, 12)
        front = (x + side * 0.0006, y - 0.0003, c[2] - r * 0.985)
        disc(b, front, 0.0056, 'Iris', 12)
        disc(b, front, 0.0024, 'Pupil', 8, -0.0003)
        # upper and lower lids: skin arcs over the eyeball, lashes along the upper rim
        for k in range(10):
            a0, a1 = math.pi * k / 10, math.pi * (k + 1) / 10
            for rim, lid_y, mat, thick in ((1, 0.0042, 'Skin', 0.0034), (-1, 0.0055, 'Skin', 0.0022)):
                p0 = (x - math.cos(a0) * 0.0135, y + rim * lid_y * math.sin(a0), 0)
                p1 = (x - math.cos(a1) * 0.0135, y + rim * lid_y * math.sin(a1), 0)
                z0 = c[2] - r * 0.95
                quad = [(p0[0], p0[1], z0), (p1[0], p1[1], z0), (p1[0], p1[1] + rim * thick, z0 + 0.002), (p0[0], p0[1] + rim * thick, z0 + 0.002)]
                quad = [to_bl(q) for q in quad]
                b.face(quad if rim > 0 else quad[::-1], mat)
            lash = [(x - math.cos(a0) * 0.0138, y + 0.0045 * math.sin(a0), c[2] - r * 0.97),
                    (x - math.cos(a1) * 0.0138, y + 0.0045 * math.sin(a1), c[2] - r * 0.97),
                    (x - math.cos(a1) * 0.0142, y + 0.0045 * math.sin(a1) + 0.0012 * o['lash'], c[2] - r * 1.02),
                    (x - math.cos(a0) * 0.0142, y + 0.0045 * math.sin(a0) + 0.0012 * o['lash'], c[2] - r * 1.02)]
            b.face([to_bl(q) for q in lash], 'Lash')


def brows(b, o):
    woman = o['brow'] < 1
    for side in (-1, 1):
        pts = []
        for k in range(7):
            u = k / 6
            x = side * (0.012 + 0.046 * u)
            y = (1.676 if woman else 1.667) + (0.006 if woman else 0.0025) * math.sin(math.pi * min(1, u * 0.9 + 0.05)) - (0 if woman else 0.002 * u)
            thick = (0.0028 if woman else 0.0048) * (1 - 0.55 * u)
            z = surface_z(x, y, o) - 0.0012
            pts.append((x, y, z, thick))
        for (x0, y0, z0, t0), (x1, y1, z1, t1) in zip(pts, pts[1:]):
            q = [(x0, y0 - t0 / 2, z0), (x1, y1 - t1 / 2, z1), (x1, y1 + t1 / 2, z1 - 0.0006), (x0, y0 + t0 / 2, z0 - 0.0006)]
            q = [to_bl(p) for p in q]
            b.face(q if side < 0 else q[::-1], 'Brow')


def lips(b, o):
    """Upper lip with a Cupid's bow and a fuller lower lip: thin smooth shells following the face."""
    lip = o['lips']
    half = 0.0205 * lip
    cols, rows = 16, 4

    def shell(top, bottom, bulge):
        for i in range(cols):
            for j in range(rows):
                def P(ii, jj):
                    u = -1 + 2 * ii / cols
                    x = u * half
                    t = jj / rows
                    y = bottom(u) + (top(u) - bottom(u)) * t
                    out = bulge * math.sin(math.pi * t) * (1 - u * u) + 0.0006
                    return to_bl((x, y, surface_z(x, y, o) - out))
                q = [P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)]
                b.face(q[::-1], 'Lip')

    mouth = 1.5722
    # upper lip: thin at the corners, two peaks either side of the centre dip
    shell(lambda u: mouth + 0.0072 * lip * (1 - u * u) ** 0.6 * (1 - 0.18 * math.exp(-(u / 0.12) ** 2)),
          lambda u: mouth, 0.0016)
    shell(lambda u: mouth, lambda u: mouth - 0.0085 * lip * (1 - u * u) ** 0.7, 0.0022)
    # the dark line where the lips meet
    for i in range(cols):
        u0, u1 = -1 + 2 * i / cols, -1 + 2 * (i + 1) / cols
        x0, x1 = u0 * half, u1 * half
        q = [(x0, mouth - 0.0006, surface_z(x0, mouth, o) - 0.0018), (x1, mouth - 0.0006, surface_z(x1, mouth, o) - 0.0018),
             (x1, mouth + 0.0006, surface_z(x1, mouth, o) - 0.0018), (x0, mouth + 0.0006, surface_z(x0, mouth, o) - 0.0018)]
        b.face([to_bl(v) for v in q][::-1], 'Inner')


def ears(b, o):
    """Helix rim curling round a bowl, a soft lobe, and the backing that joins the skull."""
    s = 1.0 if o['brow'] >= 1 else 0.85
    for side in (-1, 1):
        cx, cy, cz = side * 0.0905, 1.62, 0.008
        tilt = math.radians(14)

        def P(u, v, out):
            # u forward/back (−z front), v up, out away from the head
            yy = cy + (v * math.cos(tilt) + u * math.sin(tilt)) * s
            zz = cz + (u * math.cos(tilt) - v * math.sin(tilt)) * s
            return (cx + side * out * s, yy, zz)

        # the C-shaped helix: from the front top, over the top and down the back to the lobe
        path = []
        for k in range(17):
            a = math.radians(70 + 230 * k / 16)  # 70° (front top) … 300° (back bottom)
            path.append(P(0.0145 * math.cos(a) * -1, 0.026 * math.sin(a) * 0.95 + 0.002, 0.008))
        sides = 6
        rings = []
        for k, c in enumerate(path):
            nxt = path[min(k + 1, len(path) - 1)]
            prv = path[max(k - 1, 0)]
            d = [nxt[i] - prv[i] for i in range(3)]
            ld = math.sqrt(sum(x * x for x in d)) or 1
            d = [x / ld for x in d]
            ax = (side, 0.0, 0.0)
            # perpendicular frame: out of the head and the in-plane normal
            n2 = (d[1] * ax[2] - d[2] * ax[1], d[2] * ax[0] - d[0] * ax[2], d[0] * ax[1] - d[1] * ax[0])
            r = 0.0032 * s * (1.25 if k > 13 else 1)
            ring = [tuple(c[i] + (ax[i] * math.cos(2 * math.pi * m / sides) + n2[i] * math.sin(2 * math.pi * m / sides)) * r for i in range(3)) for m in range(sides)]
            rings.append(ring)
        for r0, r1 in zip(rings, rings[1:]):
            for m in range(sides):
                mm = (m + 1) % sides
                q = [to_bl(r0[m]), to_bl(r0[mm]), to_bl(r1[mm]), to_bl(r1[m])]
                b.face(q if side > 0 else q[::-1], 'Skin')
        # bowl (concha) and backing, as fans from the centre of the ear
        centre_out = P(-0.001, 0.0, 0.003)
        back = P(0.002, 0.0, -0.002)
        for k in range(16):
            a0 = [path[k][i] for i in range(3)]
            a1 = [path[k + 1][i] for i in range(3)]
            for tri, flip in (((centre_out, a0, a1), 1), ((back, a1, a0), 1)):
                q = [to_bl(v) for v in tri]
                b.face(q if side > 0 else q[::-1], 'Skin')
        # lobe
        lc = P(0.0045, -0.024, 0.006)
        sphere(b, lc, 0.0055 * s, 'Skin', 4, 8, (0.55, 1, 0.9))


def build(sex):
    o = SEX[sex]
    bpy.ops.wm.read_homefile(use_empty=True)
    cid = f'head_{sex}'
    scene_setup(cid)
    colours = dict(COLOURS, Lip=o['lips_rgb'])
    b = Builder(colours, {}, 3)
    build_face(b, o)
    eyes(b, o)
    brows(b, o)
    lips(b, o)
    ears(b, o)
    ob = b.finish(cid, bpy.data.collections['Export'])
    ob.data.shade_smooth()
    ob.data.set_sharp_from_angle(angle=math.radians(70))
    for m in ob.data.materials:
        if m.name in PARTS:
            m['game_part'] = PARTS[m.name]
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


for sex in SEX:
    build(sex)
