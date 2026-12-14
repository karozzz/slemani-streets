"""Headless entry: `Blender -b --factory-startup -P tools/landmarks/run.py -- <id> <frame.json> [render.png]`.

Builds tools/landmarks/build_<id>.py in an empty file, exports data/landmarks/<id>.{bin,json}, saves
~/Documents/SlemaniLandmarks/<id>.blend and optionally renders a quick preview.
"""
import math
import os
import sys

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
lid, frame = sys.argv[sys.argv.index('--') + 1:][:2]
render = sys.argv[sys.argv.index('--') + 3:][:1]
os.environ['LANDMARK_FRAME'] = frame
os.environ['LANDMARK_ID'] = lid
bpy.ops.wm.read_homefile(use_empty=True)
for script in (f'build_{lid}.py', 'export_landmark.py'):
    path = os.path.join(HERE, script)
    exec(compile(open(path).read(), path, 'exec'), {'__name__': '__main__', '__file__': path})
out = os.path.expanduser('~/Documents/SlemaniLandmarks')
os.makedirs(out, exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out, f'{lid}.blend'))

if render:
    scene = bpy.context.scene
    model = bpy.data.collections['Export'].objects[0]
    xs = [v.co for v in model.data.vertices]
    size = max(max(c[i] for c in xs) - min(c[i] for c in xs) for i in range(3))
    # show the baked weather pass (`Shade` corner colour) on the diffuse materials, as the game will
    if 'Shade' in model.data.attributes:
        for mat in model.data.materials:
            nodes, links = mat.node_tree.nodes, mat.node_tree.links
            p = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
            if mat.name.startswith('Glass') or p.inputs['Emission Strength'].default_value > 0:
                continue
            attr, mul = nodes.new('ShaderNodeAttribute'), nodes.new('ShaderNodeMix')
            attr.attribute_name = 'Shade'
            mul.data_type, mul.blend_type = 'RGBA', 'MULTIPLY'
            mul.inputs[0].default_value = 1
            mul.inputs[6].default_value = p.inputs['Base Color'].default_value
            links.new(attr.outputs['Color'], mul.inputs[7])
            links.new(mul.outputs[2], p.inputs['Base Color'])
    cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam'))
    scene.collection.objects.link(cam)
    scene.camera = cam
    cam.data.clip_end = 5000
    sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN'))
    sun.data.energy = 4
    sun.rotation_euler = (math.radians(50), 0, math.radians(30))
    scene.collection.objects.link(sun)
    world = bpy.data.worlds.new('W')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.55, 0.65, 0.8, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 1.0
    scene.world = world
    scene.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE_NEXT'
    scene.render.resolution_x, scene.render.resolution_y = 1280, 720
    # LANDMARK_CAMS="x,y,z,tx,ty,tz;..." (Blender metres) overrides the two default views
    custom = [[float(v) for v in c.split(',')] for c in os.environ.get('LANDMARK_CAMS', '').split(';') if c]
    views = []
    for az, el, dist in [(200, 12, 1.25), (330, 25, 1.4)]:
        a, e = math.radians(az), math.radians(el)
        d = size * dist
        views.append((d * math.sin(a) * math.cos(e), d * math.cos(a) * math.cos(e), d * math.sin(e) + size * 0.15, 0, 0, size * 0.2))
    for i, (x, y, z, tx, ty, tz) in enumerate(custom or views):
        cam.location = (x, y, z)
        cam.rotation_euler = Vector((tx - x, ty - y, tz - z)).to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = render[0].replace('.png', f'-{i}.png')
        bpy.ops.render.render(write_still=True)
