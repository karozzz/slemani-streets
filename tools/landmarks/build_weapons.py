"""Builds the four player guns in Blender and dumps each as `weapon_<id>` for `npm run landmark weapon_<id>`.

Generic, unbranded designs (a polymer pistol, a compact SMG with a curved magazine and retracted stock, a pump
shotgun with a wooden forend and stock, an assault rifle with wooden furniture and a curved magazine). Game
convention (createWeaponMesh.ts): grip at the origin, barrel along game −Z (Blender +Y), up +Z, muzzles at the
MUZZLE_OFFSET distances. Run headless:
`Blender -b --factory-startup -P tools/landmarks/build_weapons.py`.
"""
import math
import os
import sys

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from blender_kit import Builder  # noqa: E402

COLOURS = {
    'Steel': (0.025, 0.025, 0.028),
    'Parker': (0.045, 0.043, 0.038),
    'Polymer': (0.016, 0.016, 0.017),
    'Wood': (0.26, 0.1, 0.03),
    'Bore': (0.003, 0.003, 0.003),
    'Bright': (0.32, 0.31, 0.29),
}
JITTER = {'Wood': 0.12, 'Parker': 0.04, 'Polymer': 0.03}
ROUGH = {'Steel': 0.35, 'Parker': 0.5, 'Polymer': 0.6, 'Wood': 0.55, 'Bore': 0.9, 'Bright': 0.3}
MUZZLE = {'pistol': 0.17, 'smg': 0.36, 'shotgun': 0.76, 'rifle': 0.68}


class Gun:
    def __init__(self, seed):
        self.b = Builder(COLOURS, JITTER, seed, ROUGH)

    def box(self, x0, x1, y0, y1, z0, z1, mat, pitch=0.0, pivot=(0.0, 0.0)):
        """Box, optionally pitched (radians, nose up) about the X axis through pivot (y, z)."""
        c, s = math.cos(pitch), math.sin(pitch)

        def P(x, y, z):
            dy, dz = y - pivot[0], z - pivot[1]
            return (x, pivot[0] + dy * c - dz * s, pivot[1] + dy * s + dz * c)

        v = [P(x, y, z) for z in (z0, z1) for y in (y0, y1) for x in (x0, x1)]
        for f in ((0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5)):
            self.b.face([v[i] for i in f], mat)

    def tube(self, x, z, y0, y1, r, mat, segs=12, r1=None, open_front=False):
        """Cylinder along +Y (a barrel or tube), optionally tapering to r1."""
        r1 = r if r1 is None else r1
        ring = lambda y, rr: [(x + rr * math.cos(2 * math.pi * k / segs), y, z + rr * math.sin(2 * math.pi * k / segs)) for k in range(segs)]
        a, b = ring(y0, r), ring(y1, r1)
        for k in range(segs):
            j = (k + 1) % segs
            self.b.face([a[k], a[j], b[j], b[k]], mat)
        self.b.face(a, mat)
        if open_front:
            # dark bore in the muzzle face
            inner = ring(y1 + 0.0005, r1 * 0.55)
            self.b.face(b[::-1], mat)
            self.b.face(inner[::-1], 'Bore')
        else:
            self.b.face(b[::-1], mat)

    def grooves(self, x0, x1, y0, y1, z, n, mat='Bore', depth=0.0008):
        """Thin dark lines across a top or side face (serrations, ribs)."""
        for k in range(n):
            y = y0 + (y1 - y0) * (k + 0.5) / n
            self.b.face([(x0, y - 0.0012, z + depth), (x1, y - 0.0012, z + depth), (x1, y + 0.0012, z + depth), (x0, y + 0.0012, z + depth)][::-1], mat)

    def curved_mag(self, y, z, w, depth, length, curve, segments, mat):
        """Magazine hanging below (y, z), bending forward by `curve` radians over its length."""
        seg = length / segments
        cy, cz = y, z
        for k in range(segments):
            a = curve * k / segments
            ny, nz = cy + math.sin(a) * seg, cz - math.cos(a) * seg
            self.box(-w / 2, w / 2, cy - depth / 2, cy + depth / 2, nz - 0.002, cz + 0.002, mat, pitch=a, pivot=(cy, cz))
            cy, cz = ny, nz

    def guard(self, y0, y1, z0, z1, t=0.006):
        """Trigger guard loop and trigger."""
        self.box(-0.006, 0.006, y0, y1, z0, z0 + t, 'Polymer')
        self.box(-0.006, 0.006, y1 - t, y1, z0, z1, 'Polymer')
        self.box(-0.0025, 0.0025, (y0 + y1) / 2 - 0.004, (y0 + y1) / 2, z0 + t, z1, 'Steel', pitch=0.25, pivot=((y0 + y1) / 2, z1))


def pistol(g):
    m = MUZZLE['pistol']
    g.box(-0.0145, 0.0145, -0.03, m, 0.043, 0.075, 'Parker')  # slide
    g.grooves(-0.0146, -0.0146, -0.025, 0.005, 0.06, 0)
    for k in range(7):
        y = -0.026 + k * 0.0045
        for x in (-0.0147, 0.0147):
            g.box(x - 0.0003, x + 0.0003, y, y + 0.0018, 0.048, 0.072, 'Bore')
    g.box(0.002, 0.0148, 0.02, 0.07, 0.075, 0.0752, 'Bore')  # ejection port
    g.tube(0, 0.06, m - 0.002, m + 0.0005, 0.0075, 'Steel', open_front=True)
    g.box(-0.013, 0.013, -0.02, m - 0.012, 0.028, 0.043, 'Polymer')  # frame + dust cover
    g.box(-0.012, 0.012, m - 0.05, m - 0.012, 0.03, 0.034, 'Bore')  # rail slot
    g.box(-0.013, 0.013, -0.045, -0.002, -0.07, 0.035, 'Polymer', pitch=-0.3, pivot=(-0.02, 0.03))  # grip
    for k in range(6):
        z = -0.055 + k * 0.014
        g.box(-0.0133, 0.0133, -0.044, -0.003, z, z + 0.003, 'Parker', pitch=-0.3, pivot=(-0.02, 0.03))
    g.box(-0.014, 0.014, -0.048, 0.0, -0.08, -0.07, 'Polymer', pitch=-0.3, pivot=(-0.02, 0.03))  # mag base
    g.guard(-0.002, 0.045, 0.004, 0.028)
    g.box(-0.002, 0.002, m - 0.012, m - 0.006, 0.075, 0.081, 'Steel')  # front sight
    g.box(-0.008, 0.008, -0.026, -0.018, 0.075, 0.082, 'Steel')  # rear sight
    g.box(-0.0015, 0.0015, -0.026, -0.018, 0.0755, 0.0825, 'Bright')


def smg(g):
    m = MUZZLE['smg']
    g.tube(0, 0.05, -0.07, 0.24, 0.022, 'Parker', segs=16)  # receiver
    g.box(-0.016, 0.016, -0.05, 0.12, 0.018, 0.045, 'Parker')  # lower
    g.box(-0.024, 0.024, 0.12, 0.26, 0.018, 0.07, 'Polymer')  # handguard
    for k in range(6):
        y = 0.135 + k * 0.021
        g.box(-0.0245, 0.0245, y, y + 0.006, 0.028, 0.062, 'Bore')
    g.tube(0, 0.05, 0.24, m - 0.02, 0.0105, 'Steel')
    g.tube(0, 0.05, m - 0.02, m, 0.014, 'Steel', open_front=True)  # muzzle nut
    g.tube(0, 0.082, 0.0, 0.25, 0.008, 'Parker')  # cocking tube
    g.box(-0.003, 0.003, 0.2, 0.24, 0.085, 0.092, 'Steel')
    g.tube(0, 0.1, 0.236, 0.246, 0.013, 'Steel', segs=10)  # front sight hood
    g.tube(0, 0.1, -0.06, -0.04, 0.011, 'Steel', segs=10)  # rear drum
    g.box(-0.008, 0.008, -0.07, -0.04, 0.07, 0.092, 'Parker')
    g.box(-0.014, 0.014, -0.045, -0.005, -0.075, 0.025, 'Polymer', pitch=-0.25, pivot=(-0.02, 0.025))  # grip
    g.guard(-0.004, 0.045, 0.0, 0.02)
    g.curved_mag(0.075, 0.02, 0.022, 0.03, 0.15, 0.45, 6, 'Steel')
    for x in (-0.012, 0.012):
        g.tube(x, 0.035, -0.24, -0.07, 0.005, 'Steel', segs=8)  # retracted stock rods
    g.box(-0.02, 0.02, -0.26, -0.24, -0.01, 0.07, 'Polymer')  # butt plate


def shotgun(g):
    m = MUZZLE['shotgun']
    g.box(-0.023, 0.023, -0.06, 0.17, 0.015, 0.075, 'Parker')  # receiver
    g.box(0.008, 0.0232, 0.02, 0.1, 0.035, 0.065, 'Bore')  # ejection port
    g.tube(0, 0.06, 0.17, m, 0.0165, 'Steel', segs=14, open_front=True)
    g.tube(0, 0.03, 0.17, m - 0.12, 0.014, 'Steel', segs=12)  # mag tube
    g.box(-0.004, 0.004, m - 0.12, m - 0.1, 0.03, 0.06, 'Steel')  # barrel clamp
    g.tube(0, 0.078, m - 0.012, m - 0.006, 0.003, 'Bright', segs=6)  # bead
    g.box(-0.026, 0.026, 0.3, 0.5, 0.008, 0.052, 'Wood')  # pump
    for k in range(9):
        y = 0.31 + k * 0.021
        g.box(-0.0262, 0.0262, y, y + 0.006, 0.012, 0.048, 'Bore')
    g.guard(-0.01, 0.05, -0.012, 0.015)
    g.box(-0.018, 0.018, -0.12, -0.05, -0.04, 0.05, 'Wood', pitch=-0.35, pivot=(-0.06, 0.04))  # wrist
    g.box(-0.02, 0.02, -0.36, -0.1, -0.05, 0.045, 'Wood', pitch=-0.07, pivot=(-0.1, 0.04))  # stock
    g.box(-0.021, 0.021, -0.375, -0.36, -0.07, 0.048, 'Polymer', pitch=-0.07, pivot=(-0.1, 0.04))  # pad


def rifle(g):
    m = MUZZLE['rifle']
    g.box(-0.021, 0.021, -0.07, 0.21, 0.01, 0.07, 'Parker')  # receiver
    g.box(-0.02, 0.02, -0.06, 0.18, 0.07, 0.085, 'Parker')  # dust cover
    for k in range(5):
        y = 0.0 + k * 0.03
        g.box(-0.0205, 0.0205, y, y + 0.004, 0.084, 0.0855, 'Bore')
    g.box(0.01, 0.0215, 0.04, 0.14, 0.02, 0.05, 'Bore')  # selector slot / port
    g.box(-0.024, 0.024, 0.21, 0.43, 0.015, 0.06, 'Wood')  # lower handguard
    g.box(-0.018, 0.018, 0.22, 0.4, 0.06, 0.09, 'Wood')  # upper handguard
    g.tube(0, 0.05, 0.21, m - 0.045, 0.011, 'Steel', segs=12)
    g.tube(0, 0.08, 0.38, 0.55, 0.008, 'Parker', segs=10)  # gas tube
    g.box(-0.004, 0.004, 0.53, 0.55, 0.05, 0.11, 'Steel')  # front sight block
    g.box(-0.0015, 0.0015, 0.535, 0.545, 0.11, 0.125, 'Steel')
    g.tube(0, 0.05, m - 0.045, m, 0.015, 'Steel', segs=12, open_front=True)  # muzzle brake
    g.box(-0.01, 0.01, 0.17, 0.2, 0.085, 0.1, 'Steel')  # rear sight leaf
    g.box(-0.013, 0.013, -0.05, -0.012, -0.075, 0.015, 'Wood', pitch=-0.28, pivot=(-0.03, 0.015))  # grip
    g.guard(-0.008, 0.04, -0.008, 0.012)
    g.curved_mag(0.07, 0.012, 0.024, 0.05, 0.2, 0.55, 7, 'Parker')
    g.box(-0.019, 0.019, -0.33, -0.07, -0.035, 0.06, 'Wood', pitch=-0.12, pivot=(-0.07, 0.06))  # stock
    g.box(-0.02, 0.02, -0.345, -0.33, -0.06, 0.062, 'Steel', pitch=-0.12, pivot=(-0.07, 0.06))  # butt plate


BUILDERS = {'pistol': pistol, 'smg': smg, 'shotgun': shotgun, 'rifle': rifle}


def main():
    from blender_kit import scene_setup
    import bmesh
    for gid, build in BUILDERS.items():
        bpy.ops.wm.read_homefile(use_empty=True)
        scene_setup(f'weapon_{gid}')
        g = Gun(hash(gid) & 0xFFFF)
        build(g)
        g.b.finish(f'weapon_{gid}', bpy.data.collections['Export'])
        # a token collider (guns have none in the game; the pack format wants one)
        c = bmesh.new()
        c.faces.new([c.verts.new(p) for p in ((0, 0, 0), (0.01, 0, 0), (0, 0.01, 0))])
        me = bpy.data.meshes.new('Collider')
        c.to_mesh(me)
        c.free()
        bpy.data.collections['Collider'].objects.link(bpy.data.objects.new('Collider', me))
        os.environ['LANDMARK_ID'] = f'weapon_{gid}'
        path = os.path.join(HERE, 'export_landmark.py')
        exec(compile(open(path).read(), path, 'exec'), {'__name__': '__main__', '__file__': path})
        out = os.path.expanduser('~/Documents/SlemaniLandmarks')
        os.makedirs(out, exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out, f'weapon_{gid}.blend'))


main()
