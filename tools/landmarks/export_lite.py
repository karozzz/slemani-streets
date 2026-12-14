"""Headless export of a landmark's lighter variant, drawn up close instead of the full model on lighter tiers:
`Blender -b <models/id.blend> -P tools/landmarks/export_lite.py -- <id> low`, then `npm run landmark <id>_<variant>`.

Works on the saved `Export` meshes in memory (the .blend is not saved): small loose parts of the repeated detail
materials (window reliefs, lattices, railings, lamps) go, some rubble heaps go, and coplanar faces of one material
and tint merge. `low` drops every window and door relief,
panel lying on a wall and small prop, drops the end faces of thin wall slabs, keeps one heap in six and merges walls up to 5 degrees apart (ground surfaces stay at 1 degree
so they keep hugging the terrain). Flags are never touched. The collider is the full model's, except that the
props solid only in `Collider_solids` (rubble heaps, planters, lamp posts) lose their collider with their drawn part:
a dropped heap must not stay behind as an invisible bump.
"""
import os
import re
import sys

import bmesh
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
args = sys.argv[sys.argv.index('--') + 1:]
lid, variant = args[0], (args[1:] or ['low'])[0]
INF = float('inf')
# detail: loose parts of these materials smaller than this (m, longest bounding-box side) are dropped.
# heaps: one loose part in this many of the THIN materials is kept. wall_angle: planar merge limit (deg) off the ground.
PRESETS = {
    'low': dict(detail={'Trim': 3.0, 'Lattice': INF, 'Iron': 6.0, 'Timber': 0.6, 'TimberLight': 0.6, 'Lamp': INF},
                heaps=6, wall_angle=5.0, bare=True),
}
DETAIL, HEAPS, WALL_ANGLE, BARE = (PRESETS[variant][k] for k in ('detail', 'heaps', 'wall_angle', 'bare'))
# bare: window and door panels lying on walls go, and thin wall slabs lose their end faces.
OPENINGS = ('Shade', 'GlassDark', 'TimberGlass', 'Timber', 'TimberLight')
WALLS = re.compile(r'(Mud|Brick|Plaster|MosqueWall|OchreWall)')
THIN = ('Rubble',)
KEEP = ('Flag',)
# Walked-on surfaces following the terrain merge only at the 1 degree limit.
GROUND = re.compile(r'(RampRoad|Sett|Paving|AlleyEarth|Yard|StonePitch|TopPave|P[0-9a-f]{6}$)')
ANGLE = 1.0 * 3.14159265 / 180


def face_key(f, layers):
    return tuple(tuple(f[l]) if hasattr(f[l], '__len__') else f[l] for l in layers)


def parts(bm):
    """Loose parts: faces joined by edges within one material."""
    seen = set()
    for f in bm.faces:
        if f in seen:
            continue
        part, stack = [], [f]
        seen.add(f)
        while stack:
            g = stack.pop()
            part.append(g)
            for e in g.edges:
                for h in e.link_faces:
                    if h not in seen and h.material_index == g.material_index:
                        seen.add(h)
                        stack.append(h)
        yield part


def decals(bm, mats):
    """Parts of the opening materials (dark window and door panels, glass, doors) under 3 m lying on a wall: another
    face within 0.3 m behind them. Openings with nothing behind (passages, see-through arches) stay."""
    bm.faces.index_update()
    bm.faces.ensure_lookup_table()
    tree = BVHTree.FromBMesh(bm)
    out = []
    for part in [p for p in parts(bm) if p[0].material_index in mats]:
        ids = {g.index for g in part}
        vs = [v.co for g in part for v in g.verts]
        if max(max(c[a] for c in vs) - min(c[a] for c in vs) for a in range(3)) >= 3.0:
            continue
        c = sum((g.calc_center_median() for g in part), Vector()) / len(part)
        n = part[0].normal
        _, _, idx, _ = tree.ray_cast(c - n * 1e-3, -n, 0.3)
        if idx is not None and idx not in ids and bm.faces[idx].material_index not in mats:
            out += part
    return out


def caps(bm, walls):
    """End faces of thin wall slabs (under 0.6 m wide, over three times as tall) that butt into other geometry (a face
    within 0.15 m in front of them): hidden, so the slab reads the same without. A free end stays: without it the player
    walking up to it saw into the slab and was stopped by its collider at nothing (walk check, Citadel low)."""
    bm.faces.index_update()
    bm.faces.ensure_lookup_table()
    tree = BVHTree.FromBMesh(bm)
    out = []
    for f in bm.faces:
        if f.material_index not in walls or abs(f.normal.z) > 0.1 or len(f.verts) != 4:
            continue
        zs = [v.co.z for v in f.verts]
        h = max(zs) - min(zs)
        w = max((a.co.xy - b.co.xy).length for a in f.verts for b in f.verts)
        if w < 0.6 and h > 3 * w:
            c = f.calc_center_median()
            _, _, idx, _ = tree.ray_cast(c + f.normal * 1e-3, f.normal, 0.15)
            front = Vector((c.x, c.y, min(v.co.z for v in f.verts) + 0.9)) + f.normal * 0.4
            if (idx is not None and idx != f.index) or (SOLID is not None and inside(SOLID, front)):
                out.append(f)
    return out


def inside(tree, p):
    """Inside a closed collider volume (a solid house plot nobody walks into): odd crossings both ways along x and y."""
    odd = 0
    for d in (Vector((1, 0, 0)), Vector((0, 1, 0))):
        n, o = 0, p.copy()
        while n < 64:
            hit, _, _, dist = tree.ray_cast(o, d, 500.0)
            if hit is None:
                break
            n += 1
            o = hit + d * 1e-3
        odd += n % 2
    return odd == 2


def collider_tree():
    """The main collider (world space) as one BVH, for `inside`; None without one."""
    obs = [o for o in bpy.data.collections['Collider'].all_objects if o.type == 'MESH' and o.name == 'Collider']
    if not obs:
        return None
    bm = bmesh.new()
    for o in obs:
        t = bmesh.new()
        t.from_mesh(o.data)
        t.transform(o.matrix_world)
        me = bpy.data.meshes.new('_tmp')
        t.to_mesh(me)
        bm.from_mesh(me)
        bpy.data.meshes.remove(me)
        t.free()
    tree = BVHTree.FromBMesh(bm)
    bm.free()
    return tree


SOLID = collider_tree()


def box_of(ob, part):
    vs = [ob.matrix_world @ v.co for g in part for v in g.verts]
    return (Vector([min(v[a] for v in vs) for a in range(3)]), Vector([max(v[a] for v in vs) for a in range(3)]))


def lighten(ob, dropped):
    """Lightens `ob` in place; appends the world-space box (min, max) of every dropped loose part to `dropped`."""
    names = [s.material.name if s.material else '' for s in ob.material_slots]
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    before = sum(len(f.verts) - 2 for f in bm.faces)
    drop, thin_count = [], 0
    for part in parts(bm):
        f = part[0]
        name = names[f.material_index]
        if name.startswith(KEEP):
            continue
        if name in THIN:
            thin_count += 1
            if thin_count % HEAPS != 1 % HEAPS:
                drop += part
                dropped.append(box_of(ob, part))
            continue
        limit = DETAIL.get(name)
        if limit is None:
            continue
        vs = {v for g in part for v in g.verts}
        size = max(max(v.co[a] for v in vs) - min(v.co[a] for v in vs) for a in range(3))
        if size < limit:
            drop += part
            dropped.append(box_of(ob, part))
    bmesh.ops.delete(bm, geom=drop, context='FACES')
    flag = {i for i, n in enumerate(names) if n.startswith(KEEP)}
    if BARE:
        bmesh.ops.delete(bm, geom=decals(bm, {i for i, n in enumerate(names) if n in OPENINGS}), context='FACES')
        walls = {i for i, n in enumerate(names) if WALLS.match(n)}
        bmesh.ops.delete(bm, geom=caps(bm, walls), context='FACES')
    # Seams where the tint or group changes keep each house's colour through the planar merge.
    layers = [l for kind in (bm.faces.layers.float_color, bm.faces.layers.color, bm.faces.layers.float_vector,
                             bm.faces.layers.float, bm.faces.layers.int) for l in kind.values()
              if l.name in ('Tint', 'Grp')]
    for e in bm.edges:
        fs = e.link_faces
        e.seam = len(fs) == 2 and face_key(fs[0], layers) != face_key(fs[1], layers)
    edges = [e for e in bm.edges if not any(f.material_index in flag for f in e.link_faces)]
    verts = list({v for e in edges for v in e.verts if not any(f.material_index in flag for f in v.link_faces)})
    bmesh.ops.dissolve_limit(bm, angle_limit=ANGLE, verts=verts, edges=edges, delimit={'MATERIAL', 'SEAM'})
    if WALL_ANGLE > 1.0:
        soft = {i for i, n in enumerate(names) if not (n.startswith(KEEP) or GROUND.match(n))}
        edges = [e for e in bm.edges if e.link_faces and all(f.material_index in soft for f in e.link_faces)]
        verts = list({v for e in edges for v in e.verts if all(f.material_index in soft for f in v.link_faces)})
        bmesh.ops.dissolve_limit(bm, angle_limit=WALL_ANGLE * ANGLE, verts=verts, edges=edges,
                                 delimit={'MATERIAL', 'SEAM'})
    after = sum(len(f.verts) - 2 for f in bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    print(f'{variant} {ob.name}: {before} -> {after} triangles')


def prune_solids(ob, dropped, pad=0.35):
    """Deletes the loose parts of a `Collider_solids` mesh that sit over a dropped drawn part: their plan box inside the
    part's plan box (+ pad) and their heights overlapping. A cannon carriage whose barrel goes keeps its collider."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    gone = []
    for part in parts(bm):
        lo_s, hi_s = box_of(ob, part)
        if any(all(lo[a] - pad <= lo_s[a] and hi_s[a] <= hi[a] + pad for a in (0, 1)) and lo_s[2] < hi[2] and hi_s[2] > lo[2]
               for lo, hi in dropped):
            gone += part
    bmesh.ops.delete(bm, geom=gone, context='FACES')
    bm.to_mesh(ob.data)
    bm.free()
    print(f'{variant} {ob.name}: {len(gone)} collider faces of dropped props removed')


dropped = []
for ob in bpy.data.collections['Export'].all_objects:
    if ob.type == 'MESH':
        lighten(ob, dropped)
for ob in bpy.data.collections['Collider'].all_objects:
    if ob.type == 'MESH' and ob.name.startswith('Collider_solids'):
        prune_solids(ob, dropped)
path = os.path.join(HERE, 'export_landmark.py')
os.environ.update(LANDMARK_ID=f'{lid}_{variant}', LANDMARK_COLLECTION='Export', LANDMARK_COLLIDER='Collider')
exec(compile(open(path).read(), path, 'exec'), {'__name__': '__main__', '__file__': path})
