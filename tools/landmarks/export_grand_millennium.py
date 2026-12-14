"""Run inside Blender with Grand_Millennium_Photo_Reconstruction.blend open (Scripting tab, or
`blender -b <file>.blend -P tools/landmarks/export_grand_millennium.py`).

Dumps the hotel tower as one vertex-coloured mesh for the game's landmark material (ADR-037) into
data/landmarks/; `npm run landmark` packs that dump into public/models/grand_millennium.glbz.
The tower, its crown and the podium drum only: the wings, canopies and grounds of the Blender scene
have no room on the game's plot. No textures, and no hotel name signs or emblem (CLAUDE.md: no real
business names or logos).
"""
import bpy, json, os
import numpy as np
from mathutils.geometry import convex_hull_2d

OUT = os.environ.get('LANDMARK_OUT') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'data', 'landmarks')
SCENE = 'Grand Millennium | Photo Reconstruction'
TOWER = ('01 Tower glazing', '02 Structural ribs', '03 Crown restaurant', '06 Lighting')
PODIUM = '04 Podium and arrival'
PODIUM_REACH = 26.5  # metres from the tower axis that still fit the plot
BANNED = ('sign', 'emblem', 'logo')
SKIPPED = ('Balcony baluster',)  # 280 posts above 24 m: never readable from the street
TOLERANCE = 0.05  # metres a simplified mullion may leave its curve
GLASS_GAIN = 5.0  # Blender glazing is near-black under a mirror coat; the game's glass shader wants the tint itself
PLINTH = (0.1, -4.0)  # top and bottom of the base that meets sloping terrain


def simplify(points, tolerance):
    """Ramer-Douglas-Peucker on a polyline."""
    if len(points) <= 2:
        return points
    a, b = points[0], points[-1]
    d = b - a
    l2 = d.length_squared
    dist = [(p - (a + d * max(0, min(1, (p - a).dot(d) / l2)))).length if l2 else (p - a).length for p in points]
    k = max(range(len(points)), key=dist.__getitem__)
    if dist[k] <= tolerance:
        return [a, b]
    return simplify(points[: k + 1], tolerance)[:-1] + simplify(points[k:], tolerance)


def surface(mat):
    """Linear colour and (roughness, glass, emissive) for the landmark material."""
    p = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    rgb = np.array(p.inputs['Base Color'].default_value[:3])
    glass = mat.name.startswith('Blue reflective glazing')
    rough = 0.18 if glass else p.inputs['Roughness'].default_value
    emit = min(1.0, p.inputs['Emission Strength'].default_value * 0.5)
    return np.clip(rgb * (GLASS_GAIN if glass else 1), 0, 1), (rough, float(glass), emit)


scene = bpy.data.scenes[SCENE]
groups = {c.name.split('.')[0]: c for c in scene.collection.children_recursive}
picked = [(o, name == TOWER[0]) for name in TOWER for o in groups[name].objects]
picked += [(o, False) for o in groups[PODIUM].objects]
picked = [(o, shaft) for o, shaft in picked if o.type in {'MESH', 'CURVE'} and not o.name.startswith(SKIPPED)]

# Work on copies: coarser tubes and no bevels for the game, the source scene stays as it is.
temp = bpy.data.collections.new('Landmark export')
scene.collection.children.link(temp)
copies = []
for ob, shaft in picked:
    cp = ob.copy()
    cp.data = ob.data.copy()
    temp.objects.link(cp)
    if cp.type == 'CURVE':
        cp.data.bevel_resolution = 0
        for sp in list(cp.data.splines):
            if sp.type != 'POLY' or len(sp.points) <= 4:
                continue
            ring = [p.co.to_3d() for p in sp.points]
            points = simplify(ring + ring[:1], TOLERANCE)[:-1] if sp.use_cyclic_u else simplify(ring, TOLERANCE)
            new = cp.data.splines.new('POLY')
            new.points.add(len(points) - 1)
            for p, v in zip(new.points, points):
                p.co = (*v, 1)
            new.use_cyclic_u = sp.use_cyclic_u
            new.material_index = sp.material_index
            cp.data.splines.remove(sp)
    for mod in cp.modifiers:
        if mod.type == 'BEVEL':
            mod.show_viewport = False
    copies.append((cp, ob.name, shaft, ob.type == 'MESH', ob.users_collection[0].name.startswith(PODIUM)))

bpy.context.window.scene = scene
bpy.context.view_layer.update()
dg = bpy.context.evaluated_depsgraph_get()
parts = []  # (name, positions, normals, colours, surfaces, triangles, shaft, solid)
for cp, name, shaft, solid, podium in copies:
    me = cp.evaluated_get(dg).to_mesh()
    n = len(me.loops)
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', co)
    vi = np.empty(n, np.int32)
    me.loops.foreach_get('vertex_index', vi)
    nr = np.empty(n * 3, np.float32)
    me.corner_normals.foreach_get('vector', nr)
    tri = np.empty(len(me.loop_triangles) * 3, np.int32)
    me.loop_triangles.foreach_get('loops', tri)
    slot = np.empty(len(me.polygons), np.int32)
    me.polygons.foreach_get('material_index', slot)
    total = np.empty(len(me.polygons), np.int32)
    me.polygons.foreach_get('loop_total', total)
    m = np.array(cp.matrix_world)
    pos = co.reshape(-1, 3)[vi] @ m[:3, :3].T + m[:3, 3]
    nrm = nr.reshape(-1, 3) @ np.linalg.inv(m[:3, :3])
    table = [surface(mat) for mat in me.materials]
    corner = np.repeat(slot, total)
    col = np.array([t[0] for t in table])[corner]
    srf = np.array([t[1] for t in table])[corner]
    cp.evaluated_get(dg).to_mesh_clear()
    if podium and np.hypot(pos[:, 0], pos[:, 1]).max() > PODIUM_REACH:
        continue
    assert not any(word in name.lower() for word in BANNED), name
    parts.append((name, pos, nrm, col, srf, tri, shaft, solid))
for cp, *_ in copies:
    data = cp.data
    bpy.data.objects.remove(cp, do_unlink=True)
    bpy.data.batch_remove([data])
bpy.data.collections.remove(temp)

# Plinth: the outline of everything that touches the ground, carried down so sloping terrain leaves no gap.
low = np.concatenate([p[1][p[1][:, 2] < 0.5] for p in parts])
hull = low[convex_hull_2d([tuple(v[:2]) for v in low])][:, :2]
if np.cross(hull, np.roll(hull, -1, axis=0)).sum() < 0:
    hull = hull[::-1]  # counter-clockwise seen from above
stone = surface(next(m for m in bpy.data.materials if m.name.startswith('Warm pale limestone') and m.users))
top, bottom = PLINTH
ppos, pnrm, ptri = [], [], []
for a, b in zip(hull, np.roll(hull, -1, axis=0)):
    out = np.array([b[1] - a[1], a[0] - b[0], 0.0])
    k = len(ppos)
    ppos += [(*a, top), (*b, top), (*b, bottom), (*a, bottom)]
    pnrm += [out / np.linalg.norm(out)] * 4
    ptri += [k, k + 3, k + 2, k, k + 2, k + 1]
k = len(ppos)
ppos += [(*v, top) for v in hull]
pnrm += [(0.0, 0.0, 1.0)] * len(hull)
for i in range(1, len(hull) - 1):
    ptri += [k, k + i, k + i + 1]
size = len(ppos)
parts.append(('Plinth', np.array(ppos), np.array(pnrm), np.tile(stone[0], (size, 1)), np.tile(stone[1], (size, 1)), np.array(ptri), False, True))

# Game frame: origin on the ground under the centre of the glazed shaft, y up, the entrance looking along +z (glTF axes).
shaft = np.concatenate([p[1] for p in parts if p[6]])
cx, cy = (shaft[:, :2].min(0) + shaft[:, :2].max(0)) / 2
to_game = lambda v, shift: np.stack([v[:, 0] - cx * shift, v[:, 2], -(v[:, 1] - cy * shift)], axis=1)


def merged(chosen):
    offset = np.cumsum([0] + [len(p[1]) for p in chosen])[:-1]
    return (
        to_game(np.concatenate([p[1] for p in chosen]), 1),
        np.concatenate([p[5] + o for p, o in zip(chosen, offset)]),
    )


pos, idx = merged(parts)
nrm = to_game(np.concatenate([p[2] for p in parts]), 0)
nrm /= np.linalg.norm(nrm, axis=1, keepdims=True)
col = np.concatenate([p[3] for p in parts])
srf = np.concatenate([p[4] for p in parts])
# Collider: the solid walls a player or a car can reach.
cpos, cidx = merged([p for p in parts if p[7] and p[1][:, 2].min() < 3])

os.makedirs(OUT, exist_ok=True)
with open(os.path.join(OUT, 'grand_millennium.bin'), 'wb') as f:
    for block, kind in ((pos, '<f4'), (nrm, '<f4'), (col * 255, 'u1'), (srf * 255, 'u1'), (idx, '<u4'), (cpos, '<f4'), (cidx, '<u4')):
        f.write(np.ascontiguousarray(np.round(block) if kind == 'u1' else block).astype(kind).tobytes())
meta = {
    'vertices': len(pos),
    'triangles': len(idx) // 3,
    'colliderVertices': len(cpos),
    'colliderTriangles': len(cidx) // 3,
    'height': float(pos[:, 1].max()),
    'reach': float(np.hypot(pos[:, 0], pos[:, 2]).max()),
    'source': os.path.basename(bpy.data.filepath),
}
with open(os.path.join(OUT, 'grand_millennium.json'), 'w') as f:
    json.dump(meta, f, indent=2)
print(json.dumps(meta), 'objects', len(parts))
