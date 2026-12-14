"""Turns a photogrammetry scan into a game landmark (ADR-037 + textured assets).

    Blender -b --factory-startup -P tools/landmarks/import_scan.py -- <id> <scan> <frame.json> [options]

<scan> is the textured mesh from RealityScan / RealityCapture / Meshroom (.glb/.gltf, .obj with its .mtl and
image, .fbx or .ply). <frame.json> is the landmark's frame (footprint + oriented-frame centre, see the frame
helper). The scan arrives at any scale and orientation; it is fitted to the footprint the game already has:

1. the ground is the low percentile of its heights (stray points below are ignored);
2. a horizontal slice of the walls (10–35 % of its height, or `--slice` metres up when `--scale` is given) gives
   its outline, whose minimum-area rectangle is matched to the footprint's: uniform scale from the long sides,
   rotation so the long axes agree (`--flip` turns it 180° when the scan came out back to front), centre on the
   footprint centre;
3. it is decimated to `--tris` triangles (UVs and the texture survive the collapse);
4. a collider is made from the footprint walls and the result goes through export_landmark.py, which writes the
   UVs and the texture (WebP).

Options: --tris 30000  --flip  --up y (the scan's up axis when the importer kept it Y-up)  --slice 1.5
--scale <metres per scan unit> (skip the fit and use this scale; the rotation and centre are still fitted)
--preview <png> (renders two views).
"""
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.geometry import convex_hull_2d

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from blender_kit import ccw, load_frame, ring, scene_setup  # noqa: E402

args = sys.argv[sys.argv.index('--') + 1:]
LID, SCAN, FRAME_PATH = args[:3]
opts = args[3:]


def opt(name, default=None, cast=str):
    return cast(opts[opts.index(name) + 1]) if name in opts else default


TRIS = opt('--tris', 30000, int)
FLIP = '--flip' in opts
UP = opt('--up', 'z')
SLICE = opt('--slice', 1.5, float)
SCALE = opt('--scale', None, float)
PREVIEW = opt('--preview')
os.environ['LANDMARK_FRAME'] = FRAME_PATH
os.environ['LANDMARK_ID'] = LID
FRAME = load_frame()


def import_scan(path):
    ext = os.path.splitext(path)[1].lower()
    before = set(bpy.data.objects)
    if ext in ('.glb', '.gltf'):
        bpy.ops.import_scene.gltf(filepath=path)
    elif ext == '.obj':
        bpy.ops.wm.obj_import(filepath=path)
    elif ext == '.fbx':
        bpy.ops.import_scene.fbx(filepath=path)
    elif ext == '.ply':
        bpy.ops.wm.ply_import(filepath=path)
    else:
        raise SystemExit(f'unsupported scan format {ext}')
    meshes = [o for o in set(bpy.data.objects) - before if o.type == 'MESH']
    if not meshes:
        raise SystemExit(f'{path}: no mesh in the scan')
    bpy.ops.object.select_all(action='DESELECT')
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if UP == 'y':
        ob.data.transform(Matrix.Rotation(math.pi / 2, 4, 'X'))
    return ob


def verts(ob):
    co = np.empty(len(ob.data.vertices) * 3, np.float32)
    ob.data.vertices.foreach_get('co', co)
    return co.reshape(-1, 3)


def min_rect(points):
    """Minimum-area rectangle of 2D points: (centre, angle of the long side, half long, half short)."""
    hull = [points[i] for i in convex_hull_2d([tuple(p) for p in points])]
    best = None
    for a, b in zip(hull, hull[1:] + hull[:1]):
        ang = math.atan2(b[1] - a[1], b[0] - a[0])
        c, s = math.cos(ang), math.sin(ang)
        u = [p[0] * c + p[1] * s for p in hull]
        v = [-p[0] * s + p[1] * c for p in hull]
        area = (max(u) - min(u)) * (max(v) - min(v))
        if best is None or area < best[0]:
            uc, vc = (max(u) + min(u)) / 2, (max(v) + min(v)) / 2
            hu, hv = (max(u) - min(u)) / 2, (max(v) - min(v)) / 2
            if hv > hu:
                ang, hu, hv = ang + math.pi / 2, hv, hu
            best = (area, (uc * c - vc * s, uc * s + vc * c), ang, hu, hv)
    return best[1:]


def fit(ob):
    v = verts(ob)
    ground = float(np.percentile(v[:, 2], 1))
    span = float(np.percentile(v[:, 2], 99)) - ground
    # the walls' outline: a slice above the ground (in metres when --scale is known, else a share of the height,
    # since scans come at any scale)
    if SCALE:
        band = v[(v[:, 2] > ground + SLICE / SCALE) & (v[:, 2] < ground + (SLICE + 2.0) / SCALE)]
    else:
        band = v[(v[:, 2] > ground + span * 0.1) & (v[:, 2] < ground + span * 0.35)]
    if len(band) < 20:
        raise SystemExit('too few scan points in the wall slice; pass --scale or --slice')
    centre, ang, hu, hv = min_rect([tuple(p[:2]) for p in band])
    f = FRAME['frame']
    target_ang = -f['angle']  # game x/z → Blender x/−z flips the angle
    scale = SCALE or f['halfLong'] / hu
    turn = target_ang - ang + (math.pi if FLIP else 0)
    m = (Matrix.Rotation(turn, 4, 'Z') @ Matrix.Scale(scale, 4) @ Matrix.Translation((-centre[0], -centre[1], -ground)))
    ob.data.transform(m)
    ob.data.update()
    print(f'fit: scale {scale:.4f} m/unit, turn {math.degrees(turn):.1f}°, outline {2 * hu * scale:.1f} x {2 * hv * scale:.1f} m '
          f'vs footprint {2 * f["halfLong"]:.1f} x {2 * f["halfShort"]:.1f} m, height {span * scale:.1f} m')
    return span * scale


def decimate(ob):
    tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    if tris > TRIS:
        mod = ob.modifiers.new('decimate', 'DECIMATE')
        mod.ratio = TRIS / tris
        bpy.context.view_layer.objects.active = ob
        bpy.ops.object.modifier_apply(modifier=mod.name)
    print('triangles', tris, '->', sum(len(p.vertices) - 2 for p in ob.data.polygons))


def collider(height):
    import bmesh
    outer = ccw(ring(FRAME['footprint'], FRAME))
    c = bmesh.new()
    for a, d in zip(outer, outer[1:] + outer[:1]):
        c.faces.new([c.verts.new(p) for p in ((*a, -4.0), (*d, -4.0), (*d, height), (*a, height))])
    me = bpy.data.meshes.new('Collider')
    c.to_mesh(me)
    c.free()
    bpy.data.collections['Collider'].objects.link(bpy.data.objects.new('Collider', me))


def main():
    bpy.ops.wm.read_homefile(use_empty=True)
    scene_setup(LID)
    ob = import_scan(SCAN)
    height = fit(ob)
    decimate(ob)
    for col in ob.users_collection:
        col.objects.unlink(ob)
    bpy.data.collections['Export'].objects.link(ob)
    collider(min(height, 12.0))
    path = os.path.join(HERE, 'export_landmark.py')
    exec(compile(open(path).read(), path, 'exec'), {'__name__': '__main__', '__file__': path})
    out = os.path.expanduser('~/Documents/SlemaniLandmarks')
    os.makedirs(out, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out, f'{LID}_scan.blend'))
    if PREVIEW:
        scene = bpy.context.scene
        cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam'))
        scene.collection.objects.link(cam)
        scene.camera = cam
        sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN'))
        sun.data.energy = 4
        sun.rotation_euler = (math.radians(50), 0, math.radians(30))
        scene.collection.objects.link(sun)
        size = max(ob.dimensions)
        for i, az in enumerate((200, 330)):
            a = math.radians(az)
            cam.location = (size * math.sin(a), size * math.cos(a), size * 0.5)
            cam.rotation_euler = (Vector((0, 0, height / 3)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
            scene.render.filepath = PREVIEW.replace('.png', f'-{i}.png')
            bpy.ops.render.render(write_still=True)


main()
