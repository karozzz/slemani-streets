"""Headless export of a saved, hand-modelled landmark (ADR-041):
`Blender -b <models/id.blend> -P tools/landmarks/export_blend.py -- <id>`.

Writes data/landmarks/<id>.{bin,json} from the collections `Export` + `Collider`, and <id>_lod.{bin,json} (no
collider) from `ExportLOD` when the file has one. Then `npm run landmark <id>` and `npm run landmark <id>_lod`.
"""
import os
import sys

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
lid = sys.argv[sys.argv.index('--') + 1]
path = os.path.join(HERE, 'export_landmark.py')
code = compile(open(path).read(), path, 'exec')
runs = [(lid, 'Export', 'Collider')]
if 'ExportLOD' in bpy.data.collections:
    runs.append((f'{lid}_lod', 'ExportLOD', ''))
for out_id, model, collider in runs:
    os.environ.update(LANDMARK_ID=out_id, LANDMARK_COLLECTION=model, LANDMARK_COLLIDER=collider)
    exec(code, {'__name__': '__main__', '__file__': path})
