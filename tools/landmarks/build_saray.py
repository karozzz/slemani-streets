"""Builds the Saray (Sara building, 1926) in Blender from its game footprint, after reference photos
(docs/landmarks-brief.md, "saray"): two storeys of yellow brick on a rubble-stone base, a round-arch arcade on the
ground floor and a recessed loggia above on the square side, projecting corner pavilions with rubble ground floors,
string course, cornice, parapet and roof chimneys; arcaded courtyards inside.

Run inside Blender (Scripting tab or via the MCP): set LANDMARK_FRAME to the JSON printed for `saray` by the frame
helper (footprint, holes and the oriented-frame centre), then exec this file. It fills the collection `Export`
(model) and `Collider` in a fresh scene; `export_landmark.py` dumps them for `npm run landmark`.

Blender axes: X east, Y north, Z up, origin on the ground at the footprint centre (the game's `orientedFrame`),
so the asset is placed with heading 180 (no turn).
"""
import json
import math
import os
import random

import bpy
import bmesh
from mathutils import Vector
from mathutils.geometry import tessellate_polygon
from blender_kit import weather_bmesh

FRAME = json.loads(os.environ.get('LANDMARK_FRAME_JSON') or open(os.environ['LANDMARK_FRAME']).read())
rng = random.Random(1926)

H = 4.3  # storey height
EAVES = 2 * H + 0.3
PARAPET = 0.8
BASE = -4.0  # walls carry on below ground for sloping terrain
BAY = 3.6
FRONT_HEADING = 200  # the long face onto Sara Square
WALL_T = 0.6  # pier / wall thickness at openings

# Linear base colours (the game reads them as vertex colours, like the Grand Millennium export).
COLOURS = {
    'Brick': (0.56, 0.38, 0.18),
    'Rubble': (0.40, 0.32, 0.22),
    'Trim': (0.68, 0.57, 0.38),
    'Plaster': (0.46, 0.34, 0.19),
    'Shade': (0.2, 0.14, 0.075),
    'Wood': (0.11, 0.05, 0.02),
    'Glass': (0.05, 0.07, 0.08),
    'Roof': (0.30, 0.27, 0.24),
    'Paving': (0.50, 0.46, 0.38),
}
JITTER = {'Shade': 0.03, 'Brick': 0.05, 'Rubble': 0.14, 'Trim': 0.03, 'Plaster': 0.03, 'Roof': 0.04, 'Paving': 0.05}


def scene_setup():
    scene = bpy.data.scenes.get('Saray') or bpy.data.scenes.new('Saray')
    bpy.context.window.scene = scene
    for name in ('Export', 'Collider'):
        col = bpy.data.collections.get(name)
        if col:
            for ob in list(col.objects):
                bpy.data.objects.remove(ob, do_unlink=True)
        else:
            col = bpy.data.collections.new(name)
        if col.name not in scene.collection.children:
            scene.collection.children.link(col)
    return scene


def material(name):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    p = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    p.inputs['Base Color'].default_value = (*COLOURS[name], 1)
    p.inputs['Roughness'].default_value = 0.2 if name == 'Glass' else 0.85
    return mat


class Builder:
    """Collects faces with a material and a per-face tint (stone and brick read as blocks and courses)."""

    def __init__(self):
        self.bm = bmesh.new()
        self.names = list(COLOURS)
        self.tint = self.bm.faces.layers.float_color.new('Tint')

    def face(self, pts, mat, tint=None):
        f = self.bm.faces.new([self.bm.verts.new(p) for p in pts])
        f.material_index = self.names.index(mat)
        j = JITTER.get(mat, 0) if tint is None else tint
        k = 1 + rng.uniform(-j, j)
        f[self.tint] = (k, k, k, 1)
        return f

    def finish(self, name, collection):
        bmesh.ops.remove_doubles(self.bm, verts=self.bm.verts, dist=0.001)
        weather_bmesh(self.bm)
        me = bpy.data.meshes.new(name)
        self.bm.to_mesh(me)
        self.bm.free()
        for n in self.names:
            me.materials.append(material(n))
        ob = bpy.data.objects.new(name, me)
        collection.objects.link(ob)
        return ob


class Edge:
    """A footprint edge seen from outside: u along it, v up, w out of the building."""

    def __init__(self, b, a, c):
        self.b, self.a, self.c = b, Vector(a), Vector(c)
        d = self.c - self.a
        self.len = d.length
        self.t = d / self.len
        self.n = Vector((self.t.y, -self.t.x))  # right-hand side: outward for CCW rings, into holes for CW ones

    def p(self, u, v, w):
        q = self.a + self.t * u + self.n * w
        return (q.x, q.y, v)

    def heading(self):
        return math.degrees(math.atan2(self.n.x, self.n.y)) % 360

    def wall(self, u0, u1, v0, v1, w, mat, course=None, facing=1):
        """Vertical rectangle in the plane w, split into courses (brick) or blocks (rubble) for the tint."""
        if u1 - u0 < 1e-3 or v1 - v0 < 1e-3:
            return
        ch = course or {'Brick': 0.55, 'Rubble': 0.42}.get(mat)
        rows = max(1, round((v1 - v0) / ch)) if ch else 1
        cols = max(1, round((u1 - u0) / 0.7)) if mat == 'Rubble' else 1
        for i in range(rows):
            va = v0 + (v1 - v0) * i / rows
            vb = v0 + (v1 - v0) * (i + 1) / rows
            for j in range(cols):
                ua = u0 + (u1 - u0) * j / cols
                ub = u0 + (u1 - u0) * (j + 1) / cols
                pts = [self.p(ua, va, w), self.p(ub, va, w), self.p(ub, vb, w), self.p(ua, vb, w)]
                self.b.face(pts if facing > 0 else pts[::-1], mat)

    def side(self, u, v0, v1, w0, w1, mat, facing):
        """Plane across the edge at u (a jamb or pier side); facing +1 looks along +t."""
        pts = [self.p(u, v0, w0), self.p(u, v0, w1), self.p(u, v1, w1), self.p(u, v1, w0)]
        self.b.face(pts if facing < 0 else pts[::-1], mat)

    def flat(self, u0, u1, v, w0, w1, mat, up=True):
        pts = [self.p(u0, v, w0), self.p(u1, v, w0), self.p(u1, v, w1), self.p(u0, v, w1)]
        self.b.face(pts[::-1] if up == (w1 > w0) else pts, mat)

    def box(self, u0, u1, v0, v1, w0, w1, mat):
        self.wall(u0, u1, v0, v1, w1, mat, course=v1 - v0)
        self.flat(u0, u1, v1, w0, w1, mat)
        self.flat(u0, u1, v0, w0, w1, mat, up=False)
        self.side(u0, v0, v1, w0, w1, mat, -1)
        self.side(u1, v0, v1, w0, w1, mat, 1)

    # ── openings ───────────────────────────────────────────────────────────────────────────────

    def arch_bay(self, u0, u1, v0, v1, depth, back):
        """Round-arch opening in [u0, u1] of the storey [v0, v1] with a gallery `depth` deep."""
        pier = 0.45
        a, b = u0 + pier, u1 - pier
        r = (b - a) / 2
        uc = (a + b) / 2
        spring = min(v1 - 0.35 - r, v0 + 2.7)
        self.wall(u0, a, v0, v1, 0, 'Brick')
        self.wall(b, u1, v0, v1, 0, 'Brick')
        arc = [(uc - r * math.cos(math.pi * k / 10), spring + r * math.sin(math.pi * k / 10)) for k in range(11)]
        for (ua, va), (ub, vb) in zip(arc, arc[1:]):
            self.b.face([self.p(ua, va, 0), self.p(ub, vb, 0), self.p(ub, v1, 0), self.p(ua, v1, 0)], 'Brick')
            # intrados (the arch soffit), trimmed in cut stone
            self.b.face([self.p(ua, va, -WALL_T), self.p(ub, vb, -WALL_T), self.p(ub, vb, 0), self.p(ua, va, 0)], 'Trim')
        self.side(a, v0, spring, 0, -WALL_T, 'Brick', 1)
        self.side(b, v0, spring, 0, -WALL_T, 'Brick', -1)
        self.wall(u0, u1, v0, v1, -depth, back)
        self.flat(u0, u1, v1, 0, -depth, 'Shade', up=False)
        self.flat(u0, u1, v0 + 0.15, 0, -depth, 'Paving')
        # piers continue back as the gallery's cross walls are left open; a door on every bay's back wall
        dw = 1.3
        self.wall(uc - dw / 2, uc + dw / 2, v0 + 0.15, v0 + 2.6, -depth + 0.03, 'Wood')
        # keystone
        self.box(uc - 0.18, uc + 0.18, spring + r - 0.1, spring + r + 0.35, 0, 0.06, 'Trim')

    def loggia_bay(self, u0, u1, v0, v1, depth):
        """Recessed upper gallery: a rectangular opening between pilasters over a low parapet."""
        pil = 0.5
        a, b = u0 + pil, u1 - pil
        sill, head = v0 + 1.0, v1 - 0.55
        self.wall(u0, a, v0, v1, 0, 'Brick')
        self.wall(b, u1, v0, v1, 0, 'Brick')
        self.wall(a, b, v0, sill, 0, 'Brick')
        self.wall(a, b, head, v1, 0, 'Brick')
        self.flat(a, b, sill, 0, -WALL_T, 'Trim')
        self.flat(a, b, head, 0, -WALL_T, 'Plaster', up=False)
        self.side(a, sill, head, 0, -WALL_T, 'Brick', 1)
        self.side(b, sill, head, 0, -WALL_T, 'Brick', -1)
        self.wall(a, b, sill - 0.5, sill, -WALL_T, 'Brick')  # parapet's inner face
        self.wall(u0, u1, v0, v1, -depth, 'Shade')
        self.flat(u0, u1, v1, -WALL_T, -depth, 'Shade', up=False)
        self.flat(u0, u1, v0 + 0.05, -WALL_T, -depth, 'Paving')
        uc = (u0 + u1) / 2
        self.wall(uc - 0.6, uc + 0.6, v0 + 0.05, v0 + 2.5, -depth + 0.03, 'Wood')
        # pilaster faces stand slightly proud
        for c in (u0, b):
            self.box(c, c + pil, v0, v1, 0, 0.05, 'Brick')

    def window_bay(self, u0, u1, v0, v1, mat, width=1.2, height=2.1, sill_h=1.0):
        uc = (u0 + u1) / 2
        a, b = uc - width / 2, uc + width / 2
        s, h = v0 + sill_h, v0 + sill_h + height
        reveal = 0.28
        self.wall(u0, a, v0, v1, 0, mat)
        self.wall(b, u1, v0, v1, 0, mat)
        self.wall(a, b, v0, s, 0, mat)
        self.wall(a, b, h, v1, 0, mat)
        self.side(a, s, h, 0, -reveal, mat, 1)
        self.side(b, s, h, 0, -reveal, mat, -1)
        self.flat(a, b, h, 0, -reveal, mat, up=False)
        self.flat(a, b, s, 0, -reveal, 'Trim')
        self.wall(a, b, s, h, -reveal, 'Glass')
        # wooden frame cross
        self.box(uc - 0.04, uc + 0.04, s, h, -reveal, -reveal + 0.05, 'Wood')
        self.box(a, b, s + height * 0.62, s + height * 0.62 + 0.07, -reveal, -reveal + 0.05, 'Wood')
        # flat-arch lintel and sill in cut stone
        self.box(a - 0.15, b + 0.15, h, h + 0.32, 0, 0.05, 'Trim')
        self.box(a - 0.08, b + 0.08, s - 0.1, s, 0, 0.08, 'Trim')


def ring(points):
    """Blender XY for a footprint ring (game x east, z south) around the frame centre."""
    cx, cz = FRAME['frame']['cx'], FRAME['frame']['cz']
    return [(x - cx, -(z - cz)) for x, z in points]


def signed_area(pts):
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pts, pts[1:] + pts[:1])) / 2


def facade(b, e, kind):
    L = e.len
    top = EAVES
    if L < 2.0:
        e.wall(0, L, 0, top, 0, 'Brick')
    elif kind == 'plain':
        n = max(1, round(L / BAY))
        for i in range(n):
            u0, u1 = L * i / n, L * (i + 1) / n
            if u1 - u0 < 2.2:
                e.wall(u0, u1, 0, top, 0, 'Brick')
                continue
            e.window_bay(u0, u1, 0, H, 'Rubble', sill_h=1.2)
            e.window_bay(u0, u1, H, top, 'Brick', height=2.2)
    else:
        court = kind == 'court'
        pav = 0 if court else min(6.5, L * 0.14)
        n = max(1, round((L - 2 * pav) / BAY))
        span = (L - 2 * pav) / n
        depth = 1.8 if court else 2.4
        for i in range(n):
            u0, u1 = pav + span * i, pav + span * (i + 1)
            e.arch_bay(u0, u1, 0, H, depth, 'Shade')
            e.loggia_bay(u0, u1, H, top, depth)
        if pav:
            # projecting corner pavilions: rubble-stone ground floor, brick above, a raised parapet
            out = 0.35
            for p0, p1 in ((0, pav), (L - pav, L)):
                inner = Edge(b, e.p(p0, 0, out)[:2], e.p(p1, 0, out)[:2])
                inner.window_bay(0, pav, 0, H, 'Rubble', width=1.1, sill_h=1.2)
                inner.window_bay(0, pav, H, top, 'Brick', height=2.2)
                inner.wall(0, pav, top, top + PARAPET + 0.6, 0, 'Brick')
                inner.box(0, pav, top + PARAPET + 0.6, top + PARAPET + 0.75, -0.05, 0.12, 'Trim')
                inner.wall(0, pav, BASE, 0.4, 0.06, 'Rubble')
                for u, f in ((p0, -1), (p1, 1)):
                    e.side(u, BASE, top + PARAPET + 0.6, 0, out, 'Brick', f)
            # the arcade's end walls
            e.side(pav, 0, top, 0, -depth, 'Plaster', 1)
            e.side(L - pav, 0, top, 0, -depth, 'Plaster', -1)
    # string course, cornice and parapet with coping
    e.box(0, L, H - 0.12, H + 0.12, 0, 0.12, 'Trim')
    e.box(0, L, top - 0.05, top + 0.22, 0, 0.28, 'Trim')
    e.wall(0, L, top, top + PARAPET, 0, 'Brick')
    e.wall(0, L, top - 0.6, top + PARAPET, -0.3, 'Brick', facing=-1)
    e.flat(0, L, top + PARAPET, 0.05, -0.35, 'Trim')
    # rubble base, carried below ground
    e.wall(0, L, BASE, 0.15 if kind != 'plain' else 0.6, 0.04, 'Rubble')
    e.flat(0, L, 0.15 if kind != 'plain' else 0.6, 0.04, 0, 'Trim')


def main():
    scene = scene_setup()
    b = Builder()
    outer = ring(FRAME['footprint'])
    if signed_area(outer) < 0:
        outer.reverse()
    holes = [ring(h) for h in FRAME['holes']]
    holes = [h[::-1] if signed_area(h) > 0 else h for h in holes]
    for pts, court in [(outer, False)] + [(h, True) for h in holes]:
        for a, c in zip(pts, pts[1:] + pts[:1]):
            e = Edge(b, a, c)
            front = not court and e.len >= 15 and abs((e.heading() - FRONT_HEADING + 180) % 360 - 180) < 45
            facade(b, e, 'court' if court else 'front' if front else 'plain')
            if not court and e.len > 6:
                # chimneys along the roof, set back from the parapet
                for k in range(1, int(e.len // 9) + 1):
                    u = e.len * k / (int(e.len // 9) + 1)
                    e.box(u - 0.35, u + 0.35, EAVES - 0.6, EAVES + 1.5, -1.9, -1.2, 'Brick')
                    e.box(u - 0.45, u + 0.45, EAVES + 1.5, EAVES + 1.62, -2.0, -1.1, 'Trim')
    # roof and courtyard paving
    rings = [[Vector((x, y, 0)) for x, y in r] for r in [outer] + holes]
    verts = [v for r in rings for v in r]
    for tri in tessellate_polygon(rings):
        pts = [(verts[i].x, verts[i].y, EAVES - 0.6) for i in tri]
        b.face(pts if signed_area([p[:2] for p in pts]) > 0 else pts[::-1], 'Roof')
    for h in holes:
        tris = tessellate_polygon([[Vector((x, y, 0)) for x, y in h]])
        for tri in tris:
            pts = [(h[i][0], h[i][1], 0.1) for i in tri]
            b.face(pts if signed_area([p[:2] for p in pts]) > 0 else pts[::-1], 'Paving')
    model = b.finish('Saray', bpy.data.collections['Export'])

    # collider: the outer and courtyard walls as a closed shell up to the eaves
    c = bmesh.new()
    for pts in [outer] + holes:
        for a, d in zip(pts, pts[1:] + pts[:1]):
            vs = [c.verts.new(p) for p in ((*a, BASE), (*d, BASE), (*d, EAVES), (*a, EAVES))]
            c.faces.new(vs)
    me = bpy.data.meshes.new('Collider')
    c.to_mesh(me)
    c.free()
    col = bpy.data.objects.new('Collider', me)
    bpy.data.collections['Collider'].objects.link(col)
    col.hide_render = True
    print('saray', len(model.data.polygons), 'faces')


main()
