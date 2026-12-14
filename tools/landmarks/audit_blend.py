"""Read-only inventory of a landmark .blend for `npm run landmark:audit` (tools/landmarks/audit.ts):
`Blender -b <models/id.blend> --factory-startup -P tools/landmarks/audit_blend.py`. Never saves the file.

Prints one line `AUDIT_BLEND <json>`: evaluated triangle counts of Export / ExportLOD / Collider (what
export_landmark.py would write now), and everything the exporter would skip or lose: renderable objects outside those
collections, non-mesh objects and un-realised instances inside them, names it refuses (sign / emblem / logo), and
material settings it ignores (linked Base Color, missing Principled BSDF, image textures).
"""
import json
import os

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

COLLECTIONS = ('Export', 'ExportLOD', 'Collider')
BANNED = ('sign', 'emblem', 'logo')
RENDERABLE = {'MESH', 'CURVE', 'SURFACE', 'META', 'FONT', 'CURVES', 'POINTCLOUD', 'VOLUME', 'GREASEPENCIL', 'GPENCIL'}

dg = bpy.context.evaluated_depsgraph_get()
present = {name: name in bpy.data.collections for name in COLLECTIONS}
members = {name: set(bpy.data.collections[name].all_objects) if present[name] else set() for name in COLLECTIONS}
exported = set().union(*members.values())


def tris(ob):
    me = ob.evaluated_get(dg).to_mesh()
    me.calc_loop_triangles()
    n = len(me.loop_triangles)
    ob.evaluated_get(dg).to_mesh_clear()
    return n


counts = {name: sum(tris(ob) for ob in members[name] if ob.type == 'MESH') for name in COLLECTIONS}
issues = []
helpers = []
for ob in bpy.data.objects:
    where = [name for name in COLLECTIONS if ob in members[name]]
    if any(w in ob.name.lower() for w in BANNED):
        issues.append({'object': ob.name, 'issue': 'name has sign/emblem/logo: export refuses it' if where else 'name has sign/emblem/logo (outside the export collections)'})
    instances = ob.instance_type != 'NONE' or len(ob.particle_systems) > 0
    if not where:
        cols = [c.name for c in ob.users_collection]
        if ob.type in RENDERABLE or instances:
            # Collections named `_…` (`_preview`: the terrain stand-in) are the builders' helpers, never exported.
            if cols and all(c.startswith('_') for c in cols):
                helpers.append(f'{ob.name} ({",".join(cols)})')
            else:
                issues.append({'object': ob.name, 'issue': f'{ob.type} outside Export/ExportLOD/Collider (in {cols}): not exported'})
        continue
    if ob.type != 'MESH':
        issues.append({'object': ob.name, 'issue': f'{ob.type} in {where}: the exporter only takes meshes'})
    if instances:
        issues.append({'object': ob.name, 'issue': f'instances/particles in {where}: not realised by to_mesh()'})
    if any(m.type == 'NODES' for m in ob.modifiers) and ob.type == 'MESH':
        mesh_tris = tris(ob)
        if mesh_tris == 0:
            issues.append({'object': ob.name, 'issue': f'geometry nodes in {where} evaluate to 0 triangles (instances?)'})

def tint_mix(node):
    """elib's viewport-only colour x Tint attribute mix (the export multiplies Tint in itself)."""
    return node.type in ('MIX', 'MIX_RGB') and any(
        link.from_node.type == 'ATTRIBUTE' and link.from_node.attribute_name == 'Tint'
        for socket in node.inputs for link in socket.links)


materials = {}
for ob in members['Export'] | members['ExportLOD']:
    if ob.type != 'MESH':
        continue
    if not ob.material_slots:
        issues.append({'object': ob.name, 'issue': 'no material: the export crashes'})
    for slot in ob.material_slots:
        mat = slot.material
        if mat is None or mat.name in materials:
            continue
        notes = []
        bsdf = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None) if mat.node_tree else None
        if bsdf is None:
            notes.append('no Principled BSDF: the export crashes')
        elif bsdf.inputs['Base Color'].is_linked and not tint_mix(bsdf.inputs['Base Color'].links[0].from_node):
            notes.append('Base Color is linked (not the elib Tint mix): the exporter uses the unlinked socket value')
        if mat.node_tree and any(n.type == 'TEX_IMAGE' and n.image for n in mat.node_tree.nodes):
            notes.append('image texture: turns the whole export textured')
        materials[mat.name] = notes
for name, notes in materials.items():
    for note in notes:
        issues.append({'material': name, 'issue': note})

# Material + object of the Export face nearest each point (Blender XYZ) the probe passes in AUDIT_POINTS.
trees = [(ob, BVHTree.FromObject(ob, dg)) for ob in members['Export'] if ob.type == 'MESH']
near = []
for x, y, z in json.loads(os.environ.get('AUDIT_POINTS', '[]')):
    best = None
    for ob, tree in trees:
        local = ob.matrix_world.inverted() @ Vector((x, y, z))
        co, _, face, dist = tree.find_nearest(local)
        if co is not None and (best is None or dist < best[0]):
            mat = ob.material_slots[ob.evaluated_get(dg).data.polygons[face].material_index].material if ob.material_slots else None
            best = (dist, ob.name, mat.name if mat else '')
    near.append({'object': best[1], 'material': best[2], 'dist': round(best[0], 3)} if best else None)

print('AUDIT_BLEND ' + json.dumps({
    'near': near,
    'collections': present,
    'objects': {name: len(members[name]) for name in COLLECTIONS},
    'tris': counts,
    'materials': len(materials),
    'issues': issues,
    'helpers': helpers,
}))
