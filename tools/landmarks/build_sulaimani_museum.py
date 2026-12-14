"""Builds the Slemani Museum in Blender on its game footprint, after reference photos (docs/landmarks-brief.md,
"sulaimani_museum"): low modernist volumes clad in a grid of pale stone tiles, a dark stone tower panel carrying a
large carved relief figure beside the entrance, a deep entrance canopy with a navy sign band, glazed doors, wide
steps between low planter walls. The sign band carries abstract gold marks, never text (world signs are
translation keys). Run headless via run.py.
"""
import math

import bpy
from blender_kit import Builder, Edge, ccw, collider, load_frame, ring, scene_setup

FRAME = load_frame()
COLOURS = {
    'Tile': (0.58, 0.55, 0.48),
    'Dark': (0.12, 0.09, 0.075),
    'Relief': (0.55, 0.44, 0.3),
    'Navy': (0.02, 0.02, 0.12),
    'Gold': (0.7, 0.5, 0.15),
    'Glass': (0.04, 0.05, 0.06),
    'Frame': (0.6, 0.6, 0.58),
    'Soffit': (0.75, 0.74, 0.7),
    'Step': (0.62, 0.6, 0.55),
    'Roof': (0.4, 0.38, 0.35),
}
JITTER = {'Tile': 0.07, 'Dark': 0.1, 'Relief': 0.06, 'Step': 0.04, 'Roof': 0.04}
TOP = 7.5
BASE = -4.0
FRONT_HEADING = 290  # the long face on the street to the west


def tiled(e, u0, u1, v0, v1, w=0.0):
    e.wall(u0, u1, v0, v1, w, 'Tile', course=0.6, cols=max(1, round((u1 - u0) / 0.6)))


def relief(e, uc, v0, w):
    """A carved standing figure, stylised: robe, arms and head as raised blocks on the dark panel."""
    e.box(uc - 0.9, uc + 0.9, v0 + 0.6, v0 + 1.4, w, w + 0.12, 'Relief')  # robe hem
    e.box(uc - 0.7, uc + 0.7, v0 + 1.4, v0 + 3.6, w, w + 0.16, 'Relief')  # robe
    e.box(uc - 0.55, uc + 0.55, v0 + 3.6, v0 + 4.6, w, w + 0.18, 'Relief')  # chest
    e.box(uc + 0.45, uc + 0.85, v0 + 2.9, v0 + 4.4, w, w + 0.14, 'Relief')  # arm
    e.box(uc - 0.2, uc + 0.2, v0 + 4.6, v0 + 4.85, w, w + 0.12, 'Relief')  # neck
    e.box(uc - 0.32, uc + 0.32, v0 + 4.85, v0 + 5.55, w, w + 0.2, 'Relief')  # head
    e.box(uc - 0.4, uc + 0.4, v0 + 5.55, v0 + 5.75, w, w + 0.16, 'Relief')  # cap


def front(b, e):
    L = e.len
    uc = L / 2
    door = (uc - 3.0, uc + 3.0)
    tower = (door[0] - 6.0, door[0] - 0.6)
    tiled(e, 0, tower[0], 0, TOP)
    tiled(e, tower[1], door[0], 0, TOP)
    tiled(e, door[1], L, 0, TOP)
    # glazed entrance recess
    e.opening(door[0], door[1], 0, TOP, door[0] + 0.3, door[1] - 0.3, 0.6, 3.6, None, 'Tile', 1.2, 'Soffit', 'Glass')
    for k in range(5):
        u = door[0] + 0.3 + (door[1] - door[0] - 0.6) * k / 4
        e.box(u - 0.05, u + 0.05, 0.6, 3.6, -1.2, -1.1, 'Frame')
    e.box(door[0] + 0.3, door[1] - 0.3, 2.6, 2.7, -1.2, -1.1, 'Frame')
    # deep canopy with the navy sign band and abstract gold marks
    e.box(door[0] - 0.4, door[1] + 0.4, 3.6, 3.75, -0.2, 3.2, 'Soffit')
    e.box(door[0] - 0.4, door[1] + 0.4, 3.75, 4.6, 3.0, 3.25, 'Navy')
    u = door[0] + 0.2
    while u < door[1] - 0.2:
        w = b.rng.uniform(0.15, 0.4)
        e.wall(u, min(u + w, door[1]), 3.95 + b.rng.uniform(0, 0.15), 4.35, 3.26, 'Gold', tint=0)
        u += w + b.rng.uniform(0.08, 0.2)
    for s in (door[0], door[1] - 0.3):
        e.box(s, s + 0.3, 0.6, 3.6, 2.8, 3.1, 'Frame')
    # dark tower panel with the relief
    e.box(tower[0], tower[1], BASE, TOP + 2.5, 0, 0.8, 'Dark')
    relief(e, (tower[0] + tower[1]) / 2, 1.6, 0.8)
    # steps and planter walls
    for k in range(4):
        e.box(door[0] - 0.4, door[1] + 0.4, -0.05, 0.6 - k * 0.15, 0, 3.2 + k * 0.4, 'Step')
    for s in (door[0] - 1.6, door[1] + 0.4):
        e.box(s, s + 1.2, -0.05, 1.0, 0.2, 4.8, 'Tile')


def facade(b, e, is_front):
    L = e.len
    e.wall(0, L, BASE, 0.0, 0.03, 'Step')
    if is_front:
        front(b, e)
    else:
        # tile walls with tall narrow window slots
        n = max(1, round(L / 6))
        for i in range(n):
            u0, u1 = L * i / n, L * (i + 1) / n
            uc = (u0 + u1) / 2
            e.opening(u0, u1, 0, TOP, uc - 0.35, uc + 0.35, 1.0, 5.8, None, 'Tile', 0.3, 'Dark', 'Glass')
    e.box(0, L, TOP, TOP + 0.35, -0.1, 0.12, 'Soffit')


def main():
    scene_setup('Slemani Museum')
    b = Builder(COLOURS, JITTER, 1961)
    outer = ccw(ring(FRAME['footprint'], FRAME))
    edges = [Edge(b, a, c) for a, c in zip(outer, outer[1:] + outer[:1])]
    face = min(edges, key=lambda e: abs((e.heading() - FRONT_HEADING + 180) % 360 - 180) - e.len * 0.01)
    for e in edges:
        facade(b, e, e is face)
    b.cap([outer], TOP + 0.35, 'Roof')
    # a raised clerestory over the galleries
    cx = sum(p[0] for p in outer) / 4
    cy = sum(p[1] for p in outer) / 4
    inner = [(cx + (x - cx) * 0.45, cy + (y - cy) * 0.45) for x, y in outer]
    for a, c in zip(inner, inner[1:] + inner[:1]):
        Edge(b, a, c).wall(0, Edge(b, a, c).len, TOP + 0.35, TOP + 2.2, 0, 'Tile', course=0.6)
    b.cap([inner], TOP + 2.2, 'Roof')
    b.finish('Slemani Museum', bpy.data.collections['Export'], weather=True)
    collider([outer], BASE, TOP)
    print('museum', len(bpy.data.objects['Slemani Museum'].data.polygons), 'faces')


main()
