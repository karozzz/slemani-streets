"""Collider vs drawn surface by material, straight down on a grid over a model's footprint (headless Blender).

    Blender -b ~/Documents/ErbilLandmarks/models/<id>.blend -P tools/landmarks/floor_by_material.py [-- STEP]

Prints, per drawn material, how many points have the collider 0.08-1.6 m over / under the first drawn face. Roof, glass-roof
and vault materials are expected mismatches (boxy collider over a roof nobody reaches); a floor material (Paving, Sett,
RampRoad, Concrete steps...) in the list is a collider offset worth fixing. Roofs of Citadel 2026-11-18: 1,485 points,
floor materials: none.
"""
import bpy, bmesh, sys, collections, json
from mathutils import Vector
from mathutils.bvhtree import BVHTree
def bvh(name):
    bm = bmesh.new(); mats=[]
    for ob in [o for o in bpy.data.objects if any(c.name==name for c in o.users_collection)]:
        if ob.type != 'MESH' or ob.name.startswith('_'): continue
        t = bmesh.new(); t.from_mesh(ob.data); t.transform(ob.matrix_world)
        me = bpy.data.meshes.new('_t'); t.to_mesh(me)
        base=len(bm.faces); bm.from_mesh(me)
        for p in me.polygons: mats.append(ob.data.materials[p.material_index].name if ob.data.materials and p.material_index < len(ob.data.materials) and ob.data.materials[p.material_index] else '')
        bpy.data.meshes.remove(me); t.free()
    return BVHTree.FromBMesh(bm), mats, bm
ex, em, bme = bvh('Export'); co, _, _ = bvh('Collider')
xs=[v.co.x for v in bme.verts]; ys=[v.co.y for v in bme.verts]
STEP = float(sys.argv[sys.argv.index('--')+1]) if '--' in sys.argv else 3.0
STEP = max(STEP, ((max(xs)-min(xs))*(max(ys)-min(ys))/30000)**0.5)
tot=0; cnt = collections.Counter(); ex_pts = collections.defaultdict(list)
x=min(xs)
while x<=max(xs):
    y=min(ys)
    while y<=max(ys):
        e = ex.ray_cast(Vector((x,y,300)), Vector((0,0,-1)), 600); c = co.ray_cast(Vector((x,y,300)), Vector((0,0,-1)), 600)
        if e[0] is not None and c[0] is not None:
            tot+=1; d = c[0].z - e[0].z
            m = em[e[2]]
            if 0.08 < abs(d) < 1.6 and m not in ('Roof', 'RoofFlat', 'RoofGrey', 'RoofWhite', 'RoofDark', 'RoofRed'):
                cnt[(m, 'over' if d>0 else 'under')] += 1; ex_pts[m].append((round(x),round(y),round(e[0].z,1),round(d,2)))
        y+=STEP
    x+=STEP
import os
print('RES', os.path.basename(bpy.data.filepath), 'step', round(STEP,1), 'pts', tot, 'mism', sum(cnt.values()), [ (k, v) for k, v in cnt.most_common(6)])
for k,_ in cnt.most_common(3): print('   ', k, ex_pts[k[0]][:4])
