"""Builds one realistic character (ADR-045) in headless Blender with MPFB2 and the MakeHuman CC0 system assets.

    BLENDER_USER_RESOURCES=<dir with the MPFB extension + CC0 asset pack> \
      Blender -b -P tools/characters/build_character.py -- <id> <out dir> [--preview]

Steps: MakeHuman body (macro sliders, no real person) + CC0 clothes / hair / eyes, the MPFB `game_engine` skeleton
posed with the arms hanging (the game's rest pose), everything baked. Garments MakeHuman has none of (long skirt,
headscarf, shal u shapik, kras, coat, loose trousers) are built here from rings measured around the baked body (`STEPS`).
Then everything is scaled so the hip joint is at 0.92 m (the game's `JOINTS.hip`) and turned to face -Z in three.
Every vertex gets the game's two strongest bones (`_SKIN`), its crowd limb and colour slot (`_RIG`). All materials go
into one 2048 atlas (albedo + alpha, normal). Three LODs: `lod0` (player), `lod1` (near crowd), `lod2` (far crowd).
Output: `<id>.json` + `<id>.bin` + two PNGs, packed by `tools/characters/pack.ts`.
"""

import json
import math
import os
import sys
import zlib

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

from bl_ext.user_default.mpfb.services.humanservice import HumanService
from bl_ext.user_default.mpfb.services.locationservice import LocationService

ARGS = sys.argv[sys.argv.index('--') + 1:]
CHAR_ID, OUT = ARGS[0], ARGS[1]
PREVIEW = '--preview' in ARGS
DATA = LocationService.get_user_data()

# Same order as POSE_BONE_NAMES in src/game/player/footAnimator.ts.
GAME_BONES = ['root', 'pelvis', 'spine', 'chest', 'head', 'upperArmL', 'forearmL', 'handL', 'upperArmR', 'forearmR',
              'handR', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR', 'hem']
LIMB = {'thighL': 1, 'shinL': 1, 'footL': 1, 'thighR': 2, 'shinR': 2, 'footR': 2, 'upperArmL': 3, 'forearmL': 3,
        'handL': 3, 'upperArmR': 4, 'forearmR': 4, 'handR': 4, 'hem': 5, 'head': 7}
GAME_HIP = 0.92
ATLAS = 2048
SEG = 72  # points per garment ring (enough to model folds)


def mpfb_to_game(name):
    """MPFB game_engine bone -> game bone (MakeHuman `_l` is the character's left = -X in the game)."""
    side = 'L' if name.endswith('_l') else 'R' if name.endswith('_r') else ''
    base = name[:-2] if side else name
    if base in ('Root', 'pelvis'):
        return 'pelvis'
    if base in ('spine_01', 'spine_02'):
        return 'spine'
    if base in ('spine_03', 'clavicle'):
        return 'chest'
    if base in ('neck_01', 'head'):
        return 'head'
    if base == 'upperarm':
        return 'upperArm' + side
    if base == 'lowerarm':
        return 'forearm' + side
    if base == 'hand' or base.split('_')[0] in ('thumb', 'index', 'middle', 'ring', 'pinky'):
        return 'hand' + side
    if base == 'thigh':
        return 'thigh' + side
    if base == 'calf':
        return 'shin' + side
    if base in ('foot', 'ball'):
        return 'foot' + side
    if name == 'hem':
        return 'hem'
    return None


# ---------------------------------------------------------------------------------------------------------------
# Outfits. Colour slots (content/pedestrians Part): 0 skin, 1 hair, 2 top, 3 bottom, 4 shoes, 5 accent, 6 headwear,
# 7 fixed. The game tints slots 2, 3, 5 and 6 per person over the texture's shading, so garment colours below are
# only the authored look (and what the previews show); hand-built cloth is mid-grey-ish so the tint reads true.
# ---------------------------------------------------------------------------------------------------------------
RACE = {'asian': 0.1, 'caucasian': 0.82, 'african': 0.08}


def man(**kw):
    return {'gender': 1.0, 'age': 0.55, 'muscle': 0.5, 'weight': 0.55, 'proportions': 0.6, 'height': 0.5,
            'cupsize': 0.5, 'firmness': 0.5, 'race': RACE, **kw}


def woman(**kw):
    return {'gender': 0.0, 'age': 0.5, 'muscle': 0.45, 'weight': 0.55, 'proportions': 0.6, 'height': 0.55,
            'cupsize': 0.45, 'firmness': 0.5, 'race': RACE, **kw}


MALE_SKIN = ('skins/young_caucasian_male/young_caucasian_male.mhmat', (0.93, 0.82, 0.70))
MALE_SKIN_OLD = ('skins/middleage_caucasian_male/middleage_caucasian_male.mhmat', (0.93, 0.82, 0.70))
FEMALE_SKIN = ('skins/young_caucasian_female/young_caucasian_female.mhmat', (0.94, 0.83, 0.72))


def cloth(name, key='suit'):
    return (f'clothes/{name}/{name}.mhclo', 'Clothes', key, (1024, 1024, 1024))


def shoes(name):
    return (f'clothes/{name}/{name}.mhclo', 'Clothes', 'shoes', (0, 512, 512))


def hair(name):
    return (f'hair/{name}/{name}.mhclo', 'Hair', 'hair', (512, 512, 512))


def face(brow, lash):
    return [(f'eyebrows/{brow}/{brow}.mhclo', 'Eyebrows', 'brows', (1024, 768, 256)),
            ('eyes/low-poly/low-poly.mhclo', 'Eyes', 'eyes', (1280, 768, 256)),
            (f'eyelashes/{lash}/{lash}.mhclo', 'Eyelashes', 'lashes', (1536, 768, 256))]


FACE_M = face('eyebrow001', 'eyelashes01')
FACE_F = face('eyebrow010', 'eyelashes02')
# Eyes ride with the skin (slot 0): slot 7 is matte cloth in the game (shirts, braid, coins).
BASE_PARTS = {'body': 0, 'hair': 1, 'brows': 1, 'lashes': 1, 'shoes': 4, 'eyes': 0}

# Authored colours (sRGB): brief.md palettes.
NAVY_SUIT = (0.30, 0.32, 0.40)
STRIPE_SUIT = (0.45, 0.38, 0.30)
SASH = (0.60, 0.40, 0.24)
JAMANA = (0.42, 0.42, 0.42)
SKIRT = (0.20, 0.22, 0.30)
SCARF = (0.35, 0.22, 0.26)
KRAS = (0.62, 0.16, 0.20)
KAWA = (0.16, 0.14, 0.24)
COINS = (0.70, 0.55, 0.25)
COAT = (0.42, 0.38, 0.32)
TROUSERS = (0.18, 0.18, 0.20)


# Crowd variety (content/realisticHumans `variant`): extra hair styles and facial hair ride in lod1/lod2 tagged
# 2..5 (`var_<n>` groups); the crowd shader shows one hair style (tag 1 = the model's own, 2, 3) and the moustache (4)
# and/or beard (5) a person was given. lod0 (the player) keeps only the model's own hair.
ALT_HAIR = ('hair2', 'hair3')
VARIANT_TAG = {'hair': 1, 'hair2': 2, 'hair3': 3, 'moustache': 4, 'beard': 5}
HAIR_KEYS = {'hair', 'hair2', 'hair3', 'moustache', 'beard'}
# Every hair-slot texture is levelled to this mean brightness, so the game's hair tint (`hairGain` = 1 / this) gives
# the person's hair colour whichever style or beard they have.
HAIR_LUMA = 0.25
FACIAL_HAIR = [('beard', {'key': 'moustache', 'kind': 'moustache'}), ('beard', {'key': 'beard', 'kind': 'beard'})]


def variety(spec, alt_hair=(), beards=False):
    spec['assets'] += [(*hair(name)[:2], key, None) for key, name in zip(ALT_HAIR, alt_hair)]
    spec['parts'] = {**spec['parts'], **{key: 1 for key in ALT_HAIR}, 'moustache': 1, 'beard': 1}
    if beards:
        spec['steps'] = spec['steps'] + FACIAL_HAIR
    return spec


def modern_man(suit, shoe, hair_style, alt_hair, **macro):
    return variety({'macro': man(**macro), 'skin': MALE_SKIN,
                    'assets': [cloth(suit), shoes(shoe), hair(hair_style), *FACE_M],
                    'parts': BASE_PARTS, 'split_part': ('suit', 2, 3), 'steps': []}, alt_hair, beards=True)


def shal(pattern, headwrap, **macro):
    """Shal u shapik: the CC0 shirt re-cut as the short jacket (white shirt V and cuffs kept), wide trousers, the
    wound sash, and optionally the jamana over a cap."""
    steps = [
        ('cut', {'key': 'suit', 'at': ('hip', 0.05)}),
        ('retex', {'key': 'suit', 'rgb': STRIPE_SUIT if pattern == 'stripe' else NAVY_SUIT, 'pattern': pattern}),
        ('undershirt', {'src': 'suit', 'key': 'shirt'}),
        ('hide_legs', {'lo': ('ankle', 0.03), 'hi': ('hip', 0.12)}),
        ('shal', {'key': 'shal', 'part': 3, 'rgb': STRIPE_SUIT if pattern == 'stripe' else NAVY_SUIT,
                  'pattern': pattern}),
        ('sash', {'key': 'sash', 'part': 5, 'rgb': SASH, 'over': ['suit', 'shal']}),
    ]
    if headwrap:
        steps.append(('jamana', {'key': 'jamana', 'part': 6, 'rgb': JAMANA}))
    assets = [cloth('male_casualsuit01'), shoes('shoes04'), *FACE_M]
    if not headwrap:
        assets.append(hair('short02'))
    return variety({'macro': man(**macro), 'skin': MALE_SKIN_OLD if macro.get('age', 0.5) > 0.65 else MALE_SKIN,
                    'assets': assets, 'parts': {**BASE_PARTS, 'suit': 2}, 'steps': steps},
                   () if headwrap else ('short04',), beards=True)


def blouse_woman(steps, extra_assets=(), blouse_part=2, **macro):
    return {'macro': woman(**macro), 'skin': FEMALE_SKIN,
            'assets': [cloth('female_elegantsuit01', 'blouse'), shoes('shoes04'), *FACE_F, *extra_assets],
            'parts': {**BASE_PARTS, 'blouse': blouse_part}, 'steps': steps}


WAIST = ('hip', 0.08)
SPECS = {
    'man_casual': modern_man('male_casualsuit01', 'shoes01', 'short02', ('short04', 'short01')),
    'man_shirt': modern_man('male_casualsuit03', 'shoes05', 'short04', ('short02', 'short03'), age=0.4, weight=0.5),
    'man_jacket': modern_man('male_casualsuit05', 'shoes02', 'short01', ('short03', 'short02'), age=0.5, weight=0.6,
                             muscle=0.55),
    'man_suit': modern_man('male_elegantsuit01', 'shoes04', 'short03', ('short01', 'short04'), age=0.65, weight=0.62),
    'man_shal': shal('plain', True, age=0.75, weight=0.68, muscle=0.45),
    'man_shal_stripe': shal('stripe', False, age=0.5, weight=0.6),
    # Blouse and ankle-length skirt with the headscarf (the prototype, fixed).
    'woman_hijab': blouse_woman([
        ('cut', {'key': 'blouse', 'at': WAIST, 'hem_out': True}),
        ('hide_legs', {'lo': ('ankle', 0.08), 'hi': WAIST}),
        ('skirt', {'key': 'skirt', 'part': 3, 'rgb': SKIRT, 'top': WAIST, 'bottom': ('ankle', 0.03),
                   'flare': 0.13, 'over': 'blouse'}),
        ('scarf', {'key': 'scarf', 'part': 6, 'rgb': SCARF, 'drape': 0.13}),
    ]),
    # Long coat (manto; in black it is the abaya) with loose trousers and a longer scarf.
    'woman_coat': blouse_woman([
        ('cut', {'key': 'blouse', 'at': WAIST, 'hem_out': True}),
        ('retex', {'key': 'blouse', 'rgb': COAT, 'pattern': 'plain'}),
        ('hide_legs', {'lo': ('ankle', 0.03), 'hi': WAIST}),
        ('trousers', {'key': 'trousers', 'part': 3, 'rgb': TROUSERS, 'top': ('knee', 0.0)}),
        ('skirt', {'key': 'coat', 'part': 2, 'rgb': COAT, 'top': WAIST, 'bottom': ('ankle', 0.11),
                   'flare': 0.07, 'over': 'blouse', 'pattern': 'placket'}),
        ('scarf', {'key': 'scarf', 'part': 6, 'rgb': SCARF, 'drape': 0.2}),
    ], age=0.55, weight=0.6),
    # Modern: plain tunic to the knee over loose trousers, hair uncovered.
    'woman_modern': variety(blouse_woman([
        ('cut', {'key': 'blouse', 'at': WAIST, 'hem_out': True}),
        ('retex', {'key': 'blouse', 'rgb': (0.55, 0.42, 0.45), 'pattern': 'plain'}),
        ('hide_legs', {'lo': ('ankle', 0.03), 'hi': WAIST}),
        ('trousers', {'key': 'trousers', 'part': 3, 'rgb': TROUSERS, 'top': ('hip', -0.06)}),
        ('skirt', {'key': 'tunic', 'part': 2, 'rgb': (0.55, 0.42, 0.45), 'top': WAIST, 'bottom': ('knee', -0.03),
                   'flare': 0.05, 'over': 'blouse', 'follow': False}),
    ], extra_assets=[hair('long01')], age=0.35, weight=0.5), ('bob01', 'ponytail01')),
    # Kras u kawa: floor-length dress with long flared sleeves, a short velvet kawa on top, coin belt, hair down.
    'woman_kras': blouse_woman([
        ('cut', {'key': 'blouse', 'at': WAIST, 'hem_out': False}),
        ('retex', {'key': 'blouse', 'rgb': KRAS, 'pattern': 'sequin'}),
        ('hide_legs', {'lo': ('ankle', 0.08), 'hi': WAIST}),
        ('skirt', {'key': 'dress', 'part': 3, 'rgb': KRAS, 'top': WAIST, 'bottom': ('ankle', -0.045),
                   'flare': 0.16, 'over': 'blouse', 'pattern': 'kras'}),
        ('vest', {'key': 'kawa', 'src': 'blouse', 'part': 5, 'rgb': KAWA}),
        ('sleeves', {'key': 'sleeves', 'part': 3, 'rgb': KRAS}),
        ('belt', {'key': 'belt', 'part': 7, 'rgb': COINS, 'over': ['blouse', 'dress', 'kawa']}),
    ], extra_assets=[hair('braid01')], blouse_part=3, age=0.4, weight=0.52),
}
SPEC = SPECS[CHAR_ID]
LOD_TRIS = {'lod1': 5200, 'lod2': 1100}
# Thin alpha cards and tiny parts do not survive decimation; the far crowd drops them.
LOD_DROP = {'lod1': {'lashes'}, 'lod2': {'lashes', 'brows', 'eyes'}}
# Atlas cells for hand-built garments (x, y from the top-left, size), handed out in order.
FREE_CELLS = {512: [(0, 0), (512, 0), (1024, 0), (1536, 0)],
              256: [(1024, 512), (1280, 512), (1536, 512), (1792, 512), (1792, 768)]}


# ---------------------------------------------------------------------------------------------------------------
# Textures
# ---------------------------------------------------------------------------------------------------------------
def image_pixels(img, size):
    """RGBA float array (size, size, 4), rows bottom-up like Blender, of an image scaled to `size`."""
    copy = img.copy()
    copy.scale(size, size)
    px = np.empty(size * size * 4, dtype=np.float32)
    copy.pixels.foreach_get(px)
    bpy.data.images.remove(copy)
    return px.reshape(size, size, 4)


def material_images(mat):
    diffuse = normal = None
    if not mat or not mat.node_tree:
        return None, None
    for n in mat.node_tree.nodes:
        if n.type != 'TEX_IMAGE' or not n.image:
            continue
        name = os.path.basename(n.image.filepath).lower()
        if 'normal' in name:
            normal = n.image
        elif '_ao' not in name and 'roughness' not in name and diffuse is None:
            diffuse = n.image
    return diffuse, normal


def pattern_luma(size, pattern, rng):
    """Brightness pattern of a cloth over the cell (x = u around a garment, y = v along it, rows bottom-up)."""
    y, x = np.mgrid[0:size, 0:size].astype(np.float32) / size
    one = np.ones((size, size), np.float32)
    if pattern == 'stripe':
        # Self-striped suiting: ~44 light stripes round the trousers, soft edges.
        f = (x * 44) % 1.0
        return 0.62 + 0.55 * np.clip(1 - np.abs(f - 0.5) / 0.16, 0, 1)
    if pattern == 'check':
        # Jamana: a black-and-white gingham reads as the woven check from the street.
        a = ((x * 40) % 1.0) < 0.5
        b = ((y * 14) % 1.0) < 0.5
        return np.where(a & b, 0.25, np.where(a ^ b, 0.95, 1.9))
    if pattern == 'wrap':
        # Wound sash cloth: soft diagonal folds over a fine woven stripe.
        return (0.92 + 0.12 * np.sin(2 * np.pi * (x * 7 + y * 2.5)) + 0.06 * np.sin(2 * np.pi * (x * 13 - y * 4))
                - 0.1 * (((y * 22) % 1.0) < 0.12))
    if pattern == 'kras':
        # Festive dress: sequin sparkle, a lattice of small embroidered diamonds, and a denser band at the hem.
        d = np.abs((x * 30) % 1.0 - 0.5) + np.abs((y * 16) % 1.0 - 0.5)
        hem = (y < 0.12) & (np.abs((x * 60) % 1.0 - 0.5) + np.abs((y * 40) % 1.0 - 0.5) < 0.3)
        return one + 0.9 * (rng.random((size, size)) > 0.985) + 0.35 * (np.abs(d - 0.2) < 0.05) + 0.45 * hem
    if pattern == 'trim':
        # Gold braid: small diamonds between two edge lines.
        d = np.abs((x * 24) % 1.0 - 0.5) + np.abs(y - 0.5)
        return 1.0 + 0.5 * (d < 0.3) - 0.4 * ((y < 0.12) | (y > 0.88))
    if pattern == 'coins':
        cx, cy = (x * 26) % 1.0 - 0.5, y - 0.5
        disc = (cx ** 2 + (cy * 0.9) ** 2) < 0.15
        return np.where(disc, 1.9, 0.6)
    if pattern == 'sequin':
        return one + 0.9 * (rng.random((size, size)) > 0.985)
    if pattern == 'placket':
        # Coat front: a darker line down the opening (u = 0.75 is the front, -Y).
        return one - 0.35 * (np.abs(x - 0.75) < 0.004)
    return one


# Sequins, embroidery, gold braid and coins catch the light; every other cloth is matte woven wool or cotton. The
# game reads shine from the albedo alpha (opaque texels below 1, alpha-tested hair stays a separate colour slot).
SHINY = {'kras', 'sequin', 'trim', 'coins'}
SHINE_ALPHA = 0.7


def fabric(size, rgb, seed, pattern='plain'):
    """Woven fabric: colour with soft low-frequency variation, a pattern, and a weave in the normal map coarse enough
    to survive the half-resolution normal atlas (a 6-texel plain weave over a 12-texel twill)."""
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:size, 0:size].astype(np.float32)
    k = max(1, size // 32)
    low = rng.normal(0, 1, (size // k + 1, size // k + 1)).astype(np.float32)
    low = blur(np.kron(low, np.ones((k, k), np.float32))[:size, :size], k)
    w = 2 * np.pi / 6
    weave = np.sin(x * w) * np.sin(y * w)
    pat = pattern_luma(size, pattern, rng)
    lum = (1.0 + 0.035 * low + 0.04 * weave) * pat
    albedo = np.ones((size, size, 4), np.float32)
    albedo[..., :3] = np.clip(np.array(rgb, np.float32)[None, None, :] * lum[..., None], 0, 1)
    if pattern in SHINY:
        albedo[..., 3] = 1 - (1 - SHINE_ALPHA) * np.clip((pat - 1.15) / 0.2, 0, 1)
    normal = np.ones((size, size, 4), np.float32)
    twill = np.cos((x + y) * np.pi / 6)
    normal[..., 0] = 0.5 + 0.14 * np.cos(x * w) * np.sin(y * w) + 0.07 * twill
    normal[..., 1] = 0.5 + 0.14 * np.sin(x * w) * np.cos(y * w) + 0.07 * twill
    return albedo, normal


def blur(a, r):
    """Box blur (twice: close to a Gaussian) of a 2D array, edges clamped."""
    for _ in range(2):
        for axis in (0, 1):
            p = np.pad(a, [(r + 1, r) if i == axis else (0, 0) for i in range(2)], mode='edge')
            c = np.cumsum(p, axis=axis)
            a = (np.take(c, range(2 * r + 1, c.shape[axis]), axis=axis)
                 - np.take(c, range(0, c.shape[axis] - 2 * r - 1), axis=axis)) / (2 * r + 1)
    return a


# ---------------------------------------------------------------------------------------------------------------
# Geometry helpers
# ---------------------------------------------------------------------------------------------------------------
def realize(obj, depsgraph):
    """A new object holding `obj`'s evaluated mesh (pose, shape keys, masks applied) with its vertex groups."""
    me = bpy.data.meshes.new_from_object(obj.evaluated_get(depsgraph), preserve_all_data_layers=True,
                                         depsgraph=depsgraph)
    new = bpy.data.objects.new(obj.name + '.baked', me)
    new.matrix_world = obj.matrix_world.copy()
    for vg in obj.vertex_groups:
        new.vertex_groups.new(name=vg.name)
    bpy.context.scene.collection.objects.link(new)
    return new


def pose_arms_down(rig):
    """Turns the A-pose arms to hang beside the body, elbows slightly bent forward (front is -Y here)."""
    bpy.context.view_layer.update()
    for side, sx in (('l', 1), ('r', -1)):
        for bone, out, fwd in (('upperarm', math.radians(6), 0.0), ('lowerarm', math.radians(7), math.radians(9))):
            pb = rig.pose.bones[f'{bone}_{side}']
            head = pb.head.copy()
            d = (pb.tail - pb.head).normalized()
            target = Vector((sx * math.sin(out), -math.sin(fwd), -math.cos(out) * math.cos(fwd))).normalized()
            rot = d.rotation_difference(target).to_matrix().to_4x4()
            pb.matrix = Matrix.Translation(head) @ rot @ Matrix.Translation(-head) @ pb.matrix
            bpy.context.view_layer.update()


def arm_weight(obj, v):
    names = obj.vertex_groups
    return sum(g.weight for g in v.groups if LIMB.get(mpfb_to_game(names[g.group].name)) in (3, 4))


def points(obj, arms=True):
    """World positions of a mesh's vertices (optionally without the ones weighted to an arm or hand)."""
    me = obj.data
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    m = np.array(obj.matrix_world, np.float32)
    co = co @ m[:3, :3].T + m[:3, 3]
    if not arms:
        co = co[np.array([arm_weight(obj, v) < 0.2 for v in me.vertices], bool)]
    return co


def centre(pts, z, band=0.015):
    sel = pts[np.abs(pts[:, 2] - z) < band]
    return np.array([(sel[:, 0].min() + sel[:, 0].max()) / 2, (sel[:, 1].min() + sel[:, 1].max()) / 2], np.float32)


ANGLES = 2 * np.pi * np.arange(SEG) / SEG


def radial(pts, z, c, band=0.015):
    """Outer radius of `pts` round `c` at height z, per ring angle (gaps interpolated, lightly smoothed)."""
    sel = pts[np.abs(pts[:, 2] - z) < band]
    r = np.zeros(SEG, np.float32)
    if len(sel) == 0:
        return r
    d = sel[:, :2] - c
    b = np.round(np.arctan2(d[:, 1], d[:, 0]) / (2 * np.pi / SEG)).astype(int) % SEG
    np.maximum.at(r, b, np.hypot(d[:, 0], d[:, 1]))
    have = np.nonzero(r > 0)[0]
    if len(have) < SEG:
        r = np.interp(np.arange(SEG), np.concatenate([have - SEG, have, have + SEG]), np.tile(r[have], 3))
    for _ in range(2):
        r = (np.roll(r, 1) + 2 * r + np.roll(r, -1)) / 4
    return r.astype(np.float32)


def smooth_rings(rings, c, passes=4):
    """Evens out lumps (hands, folds of the clothes under) round and along a loft, keeping its first ring."""
    rs = np.array([np.hypot(rg[:, 0] - c[0], rg[:, 1] - c[1]) for rg in rings])
    for _ in range(passes):
        rs = (np.roll(rs, 1, 1) + 2 * rs + np.roll(rs, -1, 1)) / 4
        rs[1:-1] = (rs[:-2] + 2 * rs[1:-1] + rs[2:]) / 4
    return [rings[0]] + [ring(c, rs[k], rings[k][:, 2]) for k in range(1, len(rings))]


def ring(c, r, z):
    z = np.broadcast_to(np.asarray(z, np.float32), (SEG,))
    return np.stack([c[0] + r * np.cos(ANGLES), c[1] + r * np.sin(ANGLES), z], 1)


def loft(name, rings, cap_top=False, cap_bottom=False):
    """A tube through rings (top to bottom, counter-clockwise from above): outward normals, u round, v down."""
    n, nr = len(rings[0]), len(rings)
    verts = [tuple(map(float, p)) for rg in rings for p in rg]
    faces = [(r * n + s, (r + 1) * n + s, (r + 1) * n + (s + 1) % n, r * n + (s + 1) % n)
             for r in range(nr - 1) for s in range(n)]
    if cap_top:
        verts.append(tuple(map(float, rings[0].mean(0))))
        faces += [(len(verts) - 1, s, (s + 1) % n) for s in range(n)]
    if cap_bottom:
        verts.append(tuple(map(float, rings[-1].mean(0))))
        o = (nr - 1) * n
        faces += [(len(verts) - 1, o + (s + 1) % n, o + s) for s in range(n)]
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    uv = me.uv_layers.new(name='UVMap')
    for poly in me.polygons:
        cols = [vi % n for vi in poly.vertices if vi < nr * n]
        wraps = max(cols) - min(cols) > 1 if cols else False
        for li in poly.loop_indices:
            vi = me.loops[li].vertex_index
            if vi >= nr * n:
                uv.data[li].uv = (0.5, 0.5)
                continue
            s, r = vi % n, vi // n
            if wraps and s == 0:
                s = n  # seam: the closing column takes u = 1
            uv.data[li].uv = (s / n, 1 - r / (nr - 1))
    me.shade_smooth()
    me.update()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def ribbon(name, top, down, across, width, length, n=6):
    """A hanging cloth strip (the sash's tucked end, the jamana's loose end): from `top` along `down`."""
    verts = [tuple(top + down * (length * k / n) + across * (width * (j - 0.5))) for k in range(n + 1) for j in (0, 1)]
    faces = [(2 * k, 2 * k + 2, 2 * k + 3, 2 * k + 1) for k in range(n)]
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    uv = me.uv_layers.new(name='UVMap')
    for loop in me.loops:
        vi = loop.vertex_index
        uv.data[loop.index].uv = (vi % 2, 1 - (vi // 2) / n)
    me.shade_smooth()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def weigh(obj, fn):
    """Vertex groups from `fn(world position) -> {mpfb bone: weight}` (at most two bones)."""
    groups = {}
    for v in obj.data.vertices:
        for name, w in fn(v.co).items():
            if w <= 1e-4:
                continue
            if name not in groups:
                groups[name] = obj.vertex_groups.new(name=name)
            groups[name].add([v.index], float(w), 'REPLACE')


def join(objs, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    out = bpy.context.view_layer.objects.active
    out.name = name
    return out


def delete_faces(obj, doomed):
    """Deletes the faces for which `doomed(world centre, face, deform layer)` is true."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    dl = bm.verts.layers.deform.active
    mw = obj.matrix_world
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if doomed(mw @ f.calc_center_median(), f, dl)], context='FACES')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bm.to_mesh(obj.data)
    bm.free()


def clamp01(x):
    return min(1.0, max(0.0, x))


# ---------------------------------------------------------------------------------------------------------------
# Garment steps: each takes the build context and the step's parameters from SPECS.
# ---------------------------------------------------------------------------------------------------------------
class Ctx:
    def __init__(self, rig, baked):
        self.rig, self.baked = rig, baked
        self.textures, self.parts, self.cells = {}, {}, {}
        self.free = {k: list(v) for k, v in FREE_CELLS.items()}
        # MPFB masks the skin under clothes away: the figure is the body and its CC0 clothes together.
        figure = [o for k, o in baked.items() if k not in HAIR_KEYS | {'brows', 'lashes', 'eyes'}]
        self.body_all = np.concatenate([points(o) for o in figure])
        self.body = np.concatenate([points(o, arms=False) for o in figure])
        self.hip = self.jw('thigh_l').z
        self.knee = self.jw('calf_l').z
        self.ankle = self.jw('foot_l').z
        self.shoulder = self.jw('upperarm_l').z
        self.left = 1.0 if self.jw('thigh_l').x > 0 else -1.0
        self.head_top = float(self.body_all[:, 2].max())
        eyes = points(baked['eyes'])
        self.eye, self.eye_y = float(eyes[:, 2].mean()), float(eyes[:, 1].min())

    def jw(self, bone, end='head'):
        return self.rig.matrix_world @ getattr(self.rig.pose.bones[bone], end)

    def z(self, at):
        name, off = at
        return getattr(self, name) + off

    def add(self, key, obj, part, rgb, pattern='plain', size=512):
        x, y = self.free[size].pop(0)
        self.baked[key] = obj
        self.parts[key] = part
        self.cells[key] = (x, y, size)
        self.textures[key] = fabric(size, rgb, zlib.crc32(key.encode()), pattern)


def step_cut(ctx, key, at, hem_out=False):
    """Cuts a CC0 garment off below a height (the long garment built next takes over); optionally flares its new
    hem a little outward so it hangs over that garment instead of meeting it edge to edge."""
    cut = ctx.z(at)
    obj = ctx.baked[key]
    delete_faces(obj, lambda c, f, dl: c.z < cut)
    if hem_out:
        c = centre(ctx.body, cut + 0.02)
        mw, inv = obj.matrix_world, obj.matrix_world.inverted()
        for v in obj.data.vertices:
            p = mw @ v.co
            k = clamp01(1 - (p.z - cut) / 0.05)
            if k > 0 and arm_weight(obj, v) < 0.2:
                d = Vector((p.x - c[0], p.y - c[1], 0))
                if d.length > 1e-4:
                    v.co = inv @ (p + d.normalized() * 0.007 * k)


def step_retex(ctx, key, rgb, pattern='plain'):
    """Replaces a CC0 garment's print (stripes, logos) with plain cloth, keeping its folds: the original brightness,
    blurred well past the print's scale, shades the new fabric; the normal map stays."""
    obj = ctx.baked[key]
    size = ctx.cells[key][2]
    diffuse, nmap = material_images(obj.data.materials[0] if obj.data.materials else None)
    a = image_pixels(diffuse, size)
    luma = blur(a[..., :3] @ np.array([0.299, 0.587, 0.114], np.float32), size // 160)
    mean = luma[a[..., 3] > 0.5].mean()
    shade = np.clip(luma / mean, 0.55, 1.25)
    out, n = fabric(size, rgb, zlib.crc32(key.encode()), pattern)
    out[..., :3] *= shade[..., None]
    # Alpha below 1 means shine in the game: the CC0 alpha only cuts the garment out.
    out[..., 3] *= a[..., 3] >= 0.5
    if nmap:
        # The garment's own folds with the new cloth's weave on top.
        fold = image_pixels(nmap, size)
        fold[..., :2] += n[..., :2] - 0.5
        n = fold
    ctx.textures[key] = (out, n)


def step_undershirt(ctx, src, key):
    """Splits the white shirt off a re-cut jacket: the V at the open front and the cuffs past the wrists."""
    obj = ctx.baked[src]
    c = centre(ctx.body, ctx.shoulder - 0.15)
    neck, belt = ctx.shoulder + 0.05, ctx.hip + 0.05
    hands = [ctx.jw('hand_l'), ctx.jw('hand_r')]

    def white(p, _f=None, _dl=None):
        front = p.y < c[1] - 0.03
        v = front and belt < p.z < neck and abs(p.x - c[0]) < 0.012 + 0.07 * clamp01((p.z - belt) / (neck - belt))
        return v or min((p - h).length for h in hands) < 0.08

    shirt = obj.copy()
    shirt.data = obj.data.copy()
    bpy.context.scene.collection.objects.link(shirt)
    delete_faces(shirt, lambda p, f, dl: not white(p))
    delete_faces(obj, lambda p, f, dl: white(p))
    ctx.add(key, shirt, 7, (0.9, 0.9, 0.88), size=256)


def step_hide_legs(ctx, lo, hi):
    """Deletes the skin of the legs (and hips) under a long garment: it would only poke through when walking."""
    z_lo, z_hi = ctx.z(lo), ctx.z(hi)
    body = ctx.baked['body']
    leg = {i for i, g in enumerate(body.vertex_groups) if g.name.startswith(('thigh', 'calf'))}

    def doomed(c, f, dl):
        if not z_lo < c.z < z_hi - 0.02:
            return False
        w = sum(v[dl].get(i, 0.0) for v in f.verts for i in leg) / len(f.verts)
        return w > 0.3 or c.z < ctx.hip - 0.05
    delete_faces(body, doomed)


def step_skirt(ctx, key, part, rgb, top, bottom, flare, over, pattern='plain', follow=True):
    """A garment hanging from the waist (skirt, dress, coat skirt, tunic): rings round the body that never narrow
    below the hip (cloth hangs), flaring to the hem. Its top ring sits inside the top garment's hem, so the two
    overlap instead of meeting in a hard line. Weighted pelvis -> `hem`; with `follow`, the lower part also takes up
    to 40 % of the nearer shin, so the player's hem moves with the stepping leg instead of the feet passing through."""
    z_top, z_bot, z_hip = ctx.z(top), ctx.z(bottom), ctx.hip - 0.06
    c_top, c_hip = centre(ctx.body, z_top), centre(ctx.body, z_hip)
    over_pts = points(ctx.baked[over], arms=False)
    rings, hang = [], None
    nr = 18
    for k in range(nr):
        z = z_top + (z_bot - z_top) * k / (nr - 1)
        h = clamp01((z_top - z) / (z_top - z_hip))
        c = c_top + (c_hip - c_top) * h
        body_r = radial(ctx.body, z, c)
        r = body_r + 0.012 + 0.02 * h
        if k <= 2:
            r = np.maximum(body_r + 0.004, np.minimum(r, radial(over_pts, z, c) - 0.005))
        if z < z_hip:
            hang = r if hang is None else np.maximum(r, hang)
            # More room front and back (where the legs step) than at the sides.
            r = hang + flare * (0.45 + 0.55 * np.abs(np.sin(ANGLES))) * ((z_hip - z) / (z_hip - z_bot)) ** 1.3
        rings.append(ring(c, r, z))
    rings = smooth_rings(rings, c)
    obj = loft(key, rings)
    side_l = 'calf_l', 'calf_r'

    def wfn(p):
        w = clamp01((z_top - p.z) / 0.25)
        if not follow or p.z > ctx.knee:
            return {'pelvis': 1 - w, 'hem': w}
        t = clamp01((ctx.knee - p.z) / (ctx.knee - z_bot))
        leg = 0.4 * t * clamp01(abs(p.x - c_hip[0]) / 0.09)
        return {'hem': 1 - leg, side_l[0] if (p.x - c_hip[0]) * ctx.left > 0 else side_l[1]: leg}
    weigh(obj, wfn)
    ctx.add(key, obj, part, rgb, pattern)


def leg_axis(ctx, side):
    """(x, y) of a leg's centre line at height z, through hip, knee and ankle joints."""
    s = 'l' if side == ctx.left else 'r'
    js = [ctx.jw(f'thigh_{s}'), ctx.jw(f'calf_{s}'), ctx.jw(f'foot_{s}')]
    zs = [j.z for j in reversed(js)]

    def at(z):
        return np.array([np.interp(z, zs, [j.x for j in reversed(js)]),
                         np.interp(z, zs, [j.y for j in reversed(js)])], np.float32)
    return at, s


def leg_tubes(ctx, z_top, rmin):
    """Two trouser legs from z_top to the ankle round the leg axes, at least `rmin(z)` wide; thigh -> calf weights."""
    objs = []
    z_bot = ctx.ankle - 0.01
    for side in (1.0, -1.0):
        axis, s = leg_axis(ctx, side)
        pts = ctx.body[(np.sign(ctx.body[:, 0]) == side) | (np.abs(ctx.body[:, 0]) > 0.5)]
        rings = []
        nr = 14
        for k in range(nr):
            z = z_top + (z_bot - z_top) * k / (nr - 1)
            c = axis(z)
            near = pts[np.hypot(pts[:, 0] - c[0], pts[:, 1] - c[1]) < 0.14]
            r = np.maximum(radial(near, z, c) + 0.015, rmin(z)) if len(near) else np.full(SEG, rmin(z), np.float32)
            rings.append(ring(c, r, z))
        o = loft(f'leg_{s}', rings)

        def wfn(p, s=s):
            if p.z > ctx.hip - 0.02:
                w = clamp01((p.z - (ctx.hip - 0.02)) / 0.1)
                return {'pelvis': w, f'thigh_{s}': 1 - w}
            k = clamp01((ctx.knee + 0.05 - p.z) / 0.1)
            return {f'thigh_{s}': 1 - k, f'calf_{s}': k}
        weigh(o, wfn)
        objs.append(o)
    return objs


def step_trousers(ctx, key, part, rgb, top, pattern='plain'):
    """Loose straight trousers (under a tunic or coat)."""
    profile = ([ctx.ankle - 0.01, ctx.knee, ctx.hip], [0.064, 0.076, 0.095])
    objs = leg_tubes(ctx, ctx.z(top), lambda z: np.interp(z, *profile))
    ctx.add(key, join(objs, key), part, rgb, pattern)


def fold_wave(freq, phase, angles=ANGLES):
    """An irregular fold profile round a ring (sum of sines), between about -1 and 1."""
    return (np.sin(angles * freq + phase) + 0.5 * np.sin(angles * (freq * 0.6) + 2.1 * phase + 1.3)
            + 0.3 * np.sin(angles * (freq * 1.7) + 0.7)) / 1.8


def step_shal(ctx, key, part, rgb, pattern):
    """Shal / rank (sharwal), as in the side and back photos: light cloth hanging straight down from the sash, wide
    over hips and thighs (it never narrows below the hip, it falls), with a deep crotch just above the knee. Fine
    gathers under the sash merge into fewer, deeper vertical folds lower down; below the crotch two wide legs carry
    the folds on and narrow only near the ankle, where the cloth pools a little over a gathered cuff."""
    z_top, z_c = ctx.hip + 0.12, ctx.knee + 0.03
    c = centre(ctx.body, ctx.hip - 0.05)
    nr = 16
    ts = [k / (nr - 1) for k in range(nr)]
    zs = [z_top + (z_c - z_top) * t for t in ts]
    base, hang = [], None
    for z in zs:
        # Fullness front and back; little at the sides, where the hands hang outside the cloth.
        r = radial(ctx.body, z, c) + (0.028 if z > ctx.hip else 0.04) * (0.35 + 0.65 * np.abs(np.sin(ANGLES)))
        if z < ctx.hip:
            hang = r if hang is None else np.maximum(r, hang)
            r = hang
        base.append(ring(c, r, z))
    base = smooth_rings(base, c, 4)
    gathers, folds = fold_wave(18, 0.4), fold_wave(9, 1.7)
    rings = []
    for t, z, rg in zip(ts, zs, base):
        r = np.hypot(rg[:, 0] - c[0], rg[:, 1] - c[1])
        mix_t = min(1.0, t / 0.45)
        r = r + 0.008 * (1 - mix_t) * gathers + (0.004 + 0.02 * mix_t) * folds
        # Only the last part pinches front and back, so the crotch sits deep.
        pinch = max(0.0, (t - 0.62) / 0.38) ** 1.8
        rings.append(ring(c, r * (1 - 0.88 * pinch * np.abs(np.sin(ANGLES)) ** 3), z))
    full = loft(key + '_full', rings)

    def wfn(p):
        t = clamp01((z_top - p.z) / (z_top - z_c))
        dx = p.x - c[0]
        w = 0.7 * t ** 1.5 * clamp01(abs(dx) / 0.1)
        return {'pelvis': 1 - w, ('thigh_l' if dx * ctx.left > 0 else 'thigh_r'): w}
    weigh(full, wfn)

    last = rings[-1]
    # Wide, straight legs; cloth pools just above the gathered cuff.
    profile = ([ctx.ankle - 0.01, ctx.ankle + 0.035, ctx.ankle + 0.09, (ctx.ankle + ctx.knee) / 2, ctx.knee],
               [0.06, 0.072, 0.112, 0.118, 0.125])
    legs = []
    for side in (1.0, -1.0):
        axis, s = leg_axis(ctx, side)
        lc = axis(z_c)
        # The leg starts on exactly this side's lobe of the last full ring (its own vertices, welded below), so the
        # cloth runs on without a break; its rings keep those angles round the leg axis.
        lobe = last[(last[:, 0] - c[0]) * side > -0.004]
        ang = np.arctan2(lobe[:, 1] - lc[1], lobe[:, 0] - lc[0])
        order = np.argsort(ang)
        lobe, ang = lobe[order], ang[order]
        r0 = np.hypot(lobe[:, 0] - lc[0], lobe[:, 1] - lc[1])
        leg_folds, cuff_folds = fold_wave(7, 2.5 + side, ang), fold_wave(15, 0.9, ang)
        leg_rings = [lobe]
        nl = 16
        for k in range(1, nl):
            u = k / (nl - 1)
            z = z_c + (ctx.ankle - 0.01 - z_c) * u
            b = min(1.0, u / 0.4)
            b = b * b * (3 - 2 * b)
            cuff = clamp01((ctx.ankle + 0.06 - z) / 0.06)
            r = (1 - b) * r0 + b * (np.interp(z, *profile) + (0.014 * (1 - cuff)) * leg_folds
                                    + 0.01 * cuff * cuff_folds)
            ac = axis(z)
            leg_rings.append(np.stack([ac[0] + r * np.cos(ang), ac[1] + r * np.sin(ang), np.full(len(ang), z)], 1))
        o = loft(f'leg_{s}', leg_rings)
        weigh(o, lambda p, s=s: {f'thigh_{s}': 1 - clamp01((ctx.knee + 0.05 - p.z) / 0.1),
                                 f'calf_{s}': clamp01((ctx.knee + 0.05 - p.z) / 0.1)})
        legs.append(o)
    obj = join([full, *legs], key)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bm.to_mesh(obj.data)
    bm.free()
    ctx.add(key, obj, part, rgb, pattern)


def step_sash(ctx, key, part, rgb, over):
    """Pishtên: a deep band of several turns round the waist, over the jacket's hem and the trousers' top."""
    z0, z1 = ctx.hip + 0.24, ctx.hip + 0.02
    pts = np.concatenate([points(ctx.baked[k], arms=False) for k in over])
    c = centre(ctx.body, ctx.hip + 0.1)
    rings = []
    nr = 13
    for k in range(nr):
        t = k / (nr - 1)
        z = z0 + (z1 - z0) * t
        rings.append(ring(c, radial(pts, z, c, band=0.03) + 0.014, z))
    # One cloth following the waist (smoothed), with a slight lift where each turn overlaps the one below.
    rings = smooth_rings(rings, c, 3)
    band = loft(key + '_band', rings)
    # The tucked-in end hangs at the front, a little to the left.
    a = -math.pi / 2 + 0.5 * ctx.left
    rg = rings[len(rings) // 2]
    s_i = int(round(a / (2 * math.pi / SEG))) % SEG
    top = Vector(rg[s_i].tolist()) + Vector((0, 0, -0.02))
    out = Vector((math.cos(a), math.sin(a), 0))
    end = ribbon(key + '_end', top + out * 0.006, Vector((0, 0, -1)) + out * 0.12, out.cross(Vector((0, 0, 1))),
                 0.09, 0.17)
    obj = join([band, end], key)
    weigh(obj, lambda p: {'spine_01': clamp01((p.z - ctx.hip - 0.02) / 0.22), 'pelvis':
                          1 - clamp01((p.z - ctx.hip - 0.02) / 0.22)})
    ctx.add(key, obj, part, rgb, 'wrap', 256)


def step_belt(ctx, key, part, rgb, over):
    """Coin belt: a narrow band at the waist over the dress and the kawa's hem."""
    z0, z1 = ctx.hip + 0.15, ctx.hip + 0.09
    pts = np.concatenate([points(ctx.baked[k], arms=False) for k in over])
    c = centre(ctx.body, ctx.hip + 0.12)
    rings = [ring(c, radial(pts, z0 + (z1 - z0) * t, c, band=0.02) + 0.01, z0 + (z1 - z0) * t)
             for t in (0, 0.33, 0.66, 1)]
    obj = loft(key, rings)
    weigh(obj, lambda p: {'pelvis': 0.5, 'spine_01': 0.5})
    ctx.add(key, obj, part, rgb, 'coins', 256)


def step_jamana(ctx, key, part, rgb):
    """Jamana: a checked cloth wrapped round the head in diagonal turns, low on the forehead and lower at the back,
    over a soft crown, with the loose end hanging behind one ear."""
    head = ctx.body_all[ctx.body_all[:, 2] > ctx.eye - 0.06]
    z0, z1 = ctx.eye + 0.018, ctx.head_top + 0.045
    c = centre(head, ctx.eye + 0.06)
    rings, last = [], None
    nr = 11
    back = np.clip(np.sin(ANGLES), 0, 1)  # +Y is the back of the head here
    for k in range(nr):
        t = k / (nr - 1)
        z = z0 + (z1 - z0) * t
        r_head = radial(head, min(z, ctx.head_top - 0.015), c)
        if r_head.max() <= 0:
            r_head = last
        last = r_head
        crown = 1.0 if t < 0.5 else math.sqrt(max(0.0, 1 - ((t - 0.5) / 0.5) ** 2)) * 0.85 + 0.15
        # Diagonal turns: a ridge that climbs once round the head per turn.
        wrap = 0.011 * np.sin(2 * np.pi * (t * 2.2 + ANGLES / (2 * np.pi)))
        r = (r_head + 0.026 + wrap * (1 - t)) * crown
        rings.append(ring(c, r, z - 0.045 * (1 - t) * back))
    rings.reverse()
    wrapped = loft(key + '_wrap', rings, cap_top=True)
    a = math.pi / 2 + 0.9 * ctx.left  # behind one ear
    rg = rings[-2]
    s_i = int(round(a / (2 * math.pi / SEG))) % SEG
    out = Vector((math.cos(a), math.sin(a), 0))
    end = ribbon(key + '_end', Vector(rg[s_i].tolist()) + out * 0.01, Vector((0, 0, -1)) + out * 0.25,
                 out.cross(Vector((0, 0, 1))), 0.1, 0.26)
    obj = join([wrapped, end], key)
    weigh(obj, lambda p: {'head': clamp01((p.z - ctx.shoulder) / 0.12), 'spine_03':
                          1 - clamp01((p.z - ctx.shoulder) / 0.12)})
    ctx.add(key, obj, part, rgb, 'check', 256)


def step_scarf(ctx, key, part, rgb, drape):
    """Headscarf, worn soft rather than skull-tight: a loose shell over the head and the hair gathered at the back
    (face left open and framed, closed under the chin), and a cloth that falls from the widest part of the head
    straight down to the shoulders (no pinch at the neck), over the shoulder tops and onto the chest and back in soft
    folds, one end hanging longer over the front of the left shoulder."""
    body = ctx.baked['body']
    face_c = Vector((0, 0, ctx.eye - 0.035))
    cut = ctx.eye - 0.16
    bm = bmesh.new()
    bm.from_mesh(body.data)
    bm.transform(body.matrix_world)
    gone = [f for f in bm.faces if (lambda c: c.z < cut or (
        c.y < ctx.eye_y + 0.045 and (c.x / 0.068) ** 2 + ((c.z - face_c.z) / 0.1) ** 2 < 1.0))(
        f.calc_center_median())]
    bmesh.ops.delete(bm, geom=gone, context='FACES')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    # The face opening, cut by faces, is stair-stepped: relax it along itself into a smooth oval.
    edge = [v for v in bm.verts if v.is_boundary and v.co.z > cut + 0.02]
    for _ in range(16):
        moved = {}
        for v in edge:
            nb = [e.other_vert(v) for e in v.link_edges if e.is_boundary]
            if len(nb) == 2:
                moved[v] = v.co * 0.5 + (nb[0].co + nb[1].co) * 0.25
        for v, co in moved.items():
            v.co = co
    # Smoothed hard (ears, brow and skull bumps go) before and after the lift, so the cloth rounds over the head.
    for _ in range(10):
        bmesh.ops.smooth_vert(bm, verts=[v for v in bm.verts if not v.is_boundary], factor=0.5,
                              use_axis_x=True, use_axis_y=True, use_axis_z=True)
    bm.normal_update()
    back_y = float(ctx.body_all[np.abs(ctx.body_all[:, 2] - ctx.eye) < 0.02][:, 1].max())
    bun = Vector((0, back_y - 0.02, ctx.eye + 0.02))
    for v in bm.verts:
        # Loose over the crown and sides, close at the face edge (pinned round the face).
        rim = clamp01(((v.co.x / 0.068) ** 2 + ((v.co.z - face_c.z) / 0.1) ** 2 - 1.0) / 0.8)
        lift = (0.038 if v.co.z > ctx.eye else 0.026) * (0.45 + 0.55 * rim) if v.co.y < ctx.eye_y + 0.06 else (
            0.038 if v.co.z > ctx.eye else 0.03)
        lift += 0.05 * math.exp(-((v.co - bun).length / 0.065) ** 2)
        v.co += v.normal * lift
    for _ in range(3):
        bmesh.ops.smooth_vert(bm, verts=[v for v in bm.verts if not v.is_boundary], factor=0.5,
                              use_axis_x=True, use_axis_y=True, use_axis_z=True)
    if bm.verts.layers.deform.active:
        bm.verts.layers.deform.remove(bm.verts.layers.deform.active)
    me = bpy.data.meshes.new(key + '_shell')
    bm.to_mesh(me)
    bm.free()
    me.shade_smooth()
    shell = bpy.data.objects.new(key + '_shell', me)
    bpy.context.scene.collection.objects.link(shell)
    uv = me.uv_layers.new(name='UVMap')
    for loop in me.loops:
        co = me.vertices[loop.vertex_index].co
        uv.data[loop.index].uv = ((math.atan2(co.y, co.x) / (2 * math.pi)) % 1.0, clamp01((co.z - cut) * 3))
    weigh(shell, lambda p: {'head': clamp01((p.z - cut) / 0.08), 'spine_03': 1 - clamp01((p.z - cut) / 0.08)})

    # The fall: each column starts under the chin at the front and higher round the sides and back (outside the
    # shell), so behind the head the cloth drops from the bun instead of hugging the nape. Its radius never shrinks
    # going down (cloth hangs), with folds that deepen towards the hem.
    c = centre(ctx.body, ctx.shoulder - 0.05)
    front = np.clip(-np.sin(ANGLES), 0, 1)  # -Y is the front
    z_start = ctx.eye - 0.125 + 0.1 * (1 - front) ** 1.5
    end_a = -math.pi / 2 + 0.55 * ctx.left  # front of the left shoulder
    long_end = np.exp(-(((ANGLES - end_a + math.pi) % (2 * math.pi) - math.pi) / 0.5) ** 2)
    hem = (ctx.shoulder - 0.025 - (drape + 0.03) * np.abs(np.sin(ANGLES)) ** 0.5 - 0.09 * long_end
           + 0.015 * fold_wave(5, 0.6))
    near = np.concatenate([ctx.body_all, points(shell)])
    cache = {}

    def r_at(z):
        key_z = round(float(z), 2)
        if key_z not in cache:
            cache[key_z] = radial(near, key_z, c, band=0.012)
        return cache[key_z]
    folds = fold_wave(11, 0.8)
    head = radial(ctx.body_all, float(z_start.max()), c)
    rings, hang = [], None
    nr = 14
    for k in range(nr):
        t = k / (nr - 1)
        zs = z_start + (hem - z_start) * t
        r = np.array([r_at(zs[s])[s] for s in range(SEG)], np.float32) + 0.018 + 0.012 * t
        # The top edge tucks under the shell; the cloth hangs straight from the bun past the nape, and only below the
        # shoulders settles back towards the body.
        settle = np.where(zs > ctx.shoulder + 0.03, 0.995, 0.93)
        hang = np.minimum(r, head + 0.012) if hang is None else np.maximum(r, hang * settle)
        rings.append(ring(c, hang + 0.025 * t ** 0.8 * folds, zs))
    fall = loft(key + '_fall', smooth_rings(rings, c, 2))

    def wfn(p):
        w = clamp01((p.z - ctx.shoulder - 0.03) / 0.1)
        return {'head': 0.8 * w, 'spine_03': 1 - 0.8 * w}
    weigh(fall, wfn)
    ctx.add(key, join([shell, fall], key), part, rgb)


def step_vest(ctx, key, src, part, rgb):
    """Kawa: a short velvet jacket over the dress, from a copy of the top garment's body (no sleeves), open at the
    front and lifted a little off it."""
    obj = ctx.baked[src].copy()
    obj.data = ctx.baked[src].data.copy()
    bpy.context.scene.collection.objects.link(obj)
    c = centre(ctx.body, ctx.shoulder - 0.15)
    arm = {i for i, g in enumerate(obj.vertex_groups) if LIMB.get(mpfb_to_game(g.name)) in (3, 4)}

    def doomed(p, f, dl):
        armw = max(sum(w for i, w in v[dl].items() if i in arm) for v in f.verts)
        opening = p.y < c[1] and abs(p.x - c[0]) < 0.03 + 0.05 * clamp01((p.z - ctx.hip) / 0.35)
        return armw > 0.15 or opening or p.z > ctx.shoulder + 0.06
    delete_faces(obj, doomed)
    # Cutting by face leaves stair-stepped edges: relax the boundary along itself, then lift off the dress.
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    edge = [v for v in bm.verts if v.is_boundary]
    for _ in range(12):
        moved = {}
        for v in edge:
            nb = [e.other_vert(v) for e in v.link_edges if e.is_boundary]
            if len(nb) == 2:
                moved[v] = v.co * 0.5 + (nb[0].co + nb[1].co) * 0.25
        for v, co in moved.items():
            v.co = co
    bm.normal_update()
    for v in bm.verts:
        v.co += v.normal * 0.007
    rim = {f.index for f in bm.faces if any(v.is_boundary for v in f.verts)}
    bm.to_mesh(obj.data)
    bm.free()
    # The faces along the edges become a gold braid trim.
    trim = obj.copy()
    trim.data = obj.data.copy()
    bpy.context.scene.collection.objects.link(trim)
    keep_rim = [f.index not in rim for f in trim.data.polygons]
    bm = bmesh.new()
    bm.from_mesh(trim.data)
    bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if keep_rim[f.index]], context='FACES')
    bm.to_mesh(trim.data)
    bm.free()
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.index in rim], context='FACES')
    bm.to_mesh(obj.data)
    bm.free()
    ctx.add(key, obj, part, rgb, 'plain')
    ctx.add(key + '_trim', trim, 7, COINS, 'trim', 256)


def step_sleeves(ctx, key, part, rgb):
    """The kras's long sleeves: they open wide from mid-forearm and hang, the back of each sleeve falling into a long
    pointed end behind the hand, with soft folds round the opening."""
    objs = []
    back = Vector((0, 1, 0))
    for s in ('l', 'r'):
        e, w = ctx.jw(f'lowerarm_{s}'), ctx.jw(f'hand_{s}')
        d = (w - e).normalized()
        start, end = e + (w - e) * 0.35, w + d * 0.08
        u = (Vector((1, 0, 0)) - d * d.x).normalized()
        v = (-d).cross(u)
        rings = []
        nk = 10
        for k in range(nk):
            t = k / (nk - 1)
            p = start + (end - start) * t
            r = 0.046 + 0.075 * t ** 1.3
            pts = []
            for a in ANGLES:
                dirn = u * math.cos(a) + v * math.sin(a)
                q = p + dirn * r * (1 + 0.1 * t * math.sin(6 * a + 1.0))
                # Cloth sags: the lower and the back side hang further, into a pointed end.
                q.z -= 0.24 * t ** 2.2 * (0.5 + 0.5 * dirn.dot(back)) + 0.04 * t * max(0.0, -dirn.z)
                pts.append(q)
            rings.append(np.array(pts, np.float32))
        o = loft(f'sleeve_{s}', rings)
        wz = w.z
        weigh(o, lambda p, s=s, wz=wz: {f'lowerarm_{s}': clamp01((p.z - wz + 0.04) / 0.08),
                                         f'hand_{s}': 1 - clamp01((p.z - wz + 0.04) / 0.08)})
        objs.append(o)
    ctx.add(key, join(objs, key), part, rgb, 'kras', 256)


def step_beard(ctx, key, kind):
    """Moustache or beard: the face's own skin copied over the upper lip, or over the chin, jaw and cheeks to the
    sideburns and under the chin, lifted a few mm off it (the copy keeps the head weights), with a short-hair
    texture levelled like the CC0 hair so the person's hair colour tints it."""
    body = ctx.baked['body']
    obj = body.copy()
    obj.data = body.data.copy()
    bpy.context.scene.collection.objects.link(obj)
    obj.data.transform(obj.matrix_world)
    obj.matrix_world = Matrix.Identity(4)
    eye, front = ctx.eye, ctx.eye_y

    def keep(c):
        d, ax = c.y - front, abs(c.x)
        if kind == 'moustache':
            return ax < 0.03 - 0.25 * max(0.0, eye - 0.05 - c.z) and eye - 0.068 < c.z < eye - 0.047 and d < 0.03
        # Below the lower lip at the middle, rising along the jaw to the sideburns; under the chin to the throat.
        top = eye - 0.085 + 0.045 * clamp01((ax - 0.02) / 0.045)
        bottom = eye - 0.14 if d < 0.05 else eye - 0.115
        return bottom < c.z < top and d < 0.085

    delete_faces(obj, lambda c, f, dl: not keep(c))
    lift = 0.0025 if kind == 'moustache' else 0.004
    for v in obj.data.vertices:
        v.co += v.normal * lift
    obj.name = key
    ctx.baked[key] = obj
    ctx.parts[key] = 1
    size = 256
    x, y = ctx.free[size].pop()
    ctx.cells[key] = (x, y, size)
    rng = np.random.default_rng(zlib.crc32(key.encode()))
    # Short strands: streaky noise along v (blurred across u only), on a slightly darker base.
    streak = blur(rng.normal(0, 1, (size, size)).astype(np.float32), 1)
    streak = np.repeat(streak[::4], 4, axis=0)[:size]
    albedo = np.ones((size, size, 4), np.float32)
    albedo[..., :3] = np.clip((0.2 + 0.07 * streak)[..., None] * np.array([1.2, 0.95, 0.8], np.float32), 0.03, 1)
    ctx.textures[key] = (albedo, None)


STEPS = {'beard': step_beard, 'cut': step_cut, 'retex': step_retex, 'undershirt': step_undershirt, 'hide_legs': step_hide_legs,
         'skirt': step_skirt, 'trousers': step_trousers, 'shal': step_shal, 'sash': step_sash, 'belt': step_belt,
         'jamana': step_jamana, 'scarf': step_scarf, 'vest': step_vest, 'sleeves': step_sleeves}


def game_data(obj):
    """Per vertex from the (decimated) MPFB weights: two strongest game bones, crowd limb, colour slot."""
    me = obj.data
    names = [g.name for g in obj.vertex_groups]
    skin = me.attributes.new('game_skin', 'FLOAT_COLOR', 'POINT')
    rigattr = me.attributes.new('game_rig', 'FLOAT_VECTOR', 'POINT')
    for v in me.vertices:
        acc = {}
        part, part_w, tag = 7, 0.0, 0
        for g in v.groups:
            name = names[g.group]
            if name.startswith('var_'):
                tag = int(name[4:])
                continue
            if name.startswith('part_'):
                if g.weight > part_w:
                    part, part_w = int(name[5:]), g.weight
                continue
            bone = mpfb_to_game(name)
            if bone and g.weight > 0:
                acc[bone] = acc.get(bone, 0.0) + g.weight
        top = sorted(acc.items(), key=lambda kv: -kv[1])[:2] or [('pelvis', 1.0)]
        if len(top) == 1:
            top.append(('spine', 0.0))
        total = top[0][1] + top[1][1]
        skin.data[v.index].color = (GAME_BONES.index(top[0][0]), GAME_BONES.index(top[1][0]),
                                    top[0][1] / total, top[1][1] / total)
        rigattr.data[v.index].vector = (LIMB.get(top[0][0], 0), part, tag)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    human = HumanService.create_human(macro_detail_dict=SPEC['macro'])
    HumanService.add_builtin_rig(human, 'game_engine')
    HumanService.set_character_skin(os.path.join(DATA, SPEC['skin'][0]), human, skin_type='MAKESKIN')
    for path, kind, key, _cell in SPEC['assets']:
        HumanService.add_mhclo_asset(os.path.join(DATA, path), human, asset_type=kind, subdiv_levels=0,
                                     material_type='MAKESKIN')
    rig = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    pose_arms_down(rig)

    dg = bpy.context.evaluated_depsgraph_get()
    sources = {'body': human}
    for o in bpy.data.objects:
        if o.type == 'MESH' and o is not human:
            for path, _kind, key, _cell in SPEC['assets']:
                if os.path.splitext(os.path.basename(path))[0] in o.name:
                    sources[key] = o
    baked = {key: realize(o, dg) for key, o in sources.items()}
    ctx = Ctx(rig, baked)
    ctx.cells = {key: cell for _p, _k, key, cell in SPEC['assets']}
    ctx.cells['body'] = (0, 1024, 1024)
    for key in ALT_HAIR:
        if key in ctx.cells:
            ctx.cells[key] = (*ctx.free[256].pop(), 256)
    ctx.parts = dict(SPEC['parts'])
    for name, params in SPEC['steps']:
        STEPS[name](ctx, **params)

    jw = ctx.jw
    hip_z = ctx.hip
    joints_bl = {
        'pelvis': Vector((0, jw('pelvis').y, hip_z)),
        'spine': jw('spine_01'), 'chest': jw('spine_03'), 'head': jw('neck_01'),
        'hem': Vector((0, jw('pelvis').y, hip_z + 0.03)),
        'upperArmL': jw('upperarm_l'), 'forearmL': jw('lowerarm_l'), 'handL': jw('hand_l'),
        'upperArmR': jw('upperarm_r'), 'forearmR': jw('lowerarm_r'), 'handR': jw('hand_r'),
        'thighL': jw('thigh_l'), 'shinL': jw('calf_l'), 'footL': jw('foot_l'),
        'thighR': jw('thigh_r'), 'shinR': jw('calf_r'), 'footR': jw('foot_r'),
    }
    for o in list(bpy.data.objects):
        if o not in baked.values():
            bpy.data.objects.remove(o)

    # Atlas: every source material's texture scaled into its cell; UVs follow.
    albedo = np.zeros((ATLAS, ATLAS, 4), np.float32)
    normal = np.zeros((ATLAS, ATLAS, 4), np.float32)
    normal[..., :] = (0.5, 0.5, 1.0, 1.0)
    tint = np.array(SPEC['skin'][1], np.float32)
    for key, obj in baked.items():
        x, y, size = ctx.cells[key]
        if key in ctx.textures:
            a, n = ctx.textures[key]
        else:
            diffuse, nmap = material_images(obj.data.materials[0] if obj.data.materials else None)
            a = image_pixels(diffuse, size) if diffuse else np.ones((size, size, 4), np.float32)
            n = image_pixels(nmap, size) if nmap else None
            if key not in HAIR_KEYS | {'brows', 'lashes'}:
                a[..., 3] = a[..., 3] >= 0.5  # only hand-built shiny cloth keeps a partial alpha (shine)
            if key == 'body':
                a[..., :3] *= tint
        if key in HAIR_KEYS:
            seen = a[..., 3] >= 0.5
            luma = float((a[..., :3] @ np.array([0.299, 0.587, 0.114], np.float32))[seen].mean())
            a[..., :3] = np.clip(a[..., :3] * (HAIR_LUMA / max(luma, 1e-3)), 0, 1)
        # Blender rows are bottom-up: cell (x, y) from the top-left is rows [ATLAS-y-size, ATLAS-y).
        r0 = ATLAS - y - size
        albedo[r0:r0 + size, x:x + size] = a
        if n is not None:
            normal[r0:r0 + size, x:x + size] = n
        me = obj.data
        uv = me.uv_layers.active
        # Half a texel in from the cell's edges, so filtering never bleeds a neighbour's colour in.
        lo, hi = 0.5 / size, 1 - 0.5 / size
        for d in uv.data:
            u, v = d.uv
            u, v = u % 1.0 if u > 1.0 else u, v % 1.0 if v > 1.0 else v
            u, v = min(hi, max(lo, u)), min(hi, max(lo, v))
            d.uv = ((x + u * size) / ATLAS, (ATLAS - y - size + v * size) / ATLAS)
        for i in range(len(me.materials)):
            me.materials[i] = None
        obj['part_key'] = key

    # Colour slots ride along as vertex groups (`part_<slot>`): they survive joining and decimation, while
    # per-vertex attributes would be averaged by the decimator into meaningless ids.
    split = SPEC.get('split_part')
    belt_z = hip_z + 0.06
    for key, obj in baked.items():
        groups = {}
        for v in obj.data.vertices:
            part = ctx.parts.get(key, 7)
            if split and key == split[0]:
                part = split[1] if (obj.matrix_world @ v.co).z > belt_z else split[2]
            if part not in groups:
                groups[part] = obj.vertex_groups.new(name=f'part_{part}')
            groups[part].add([v.index], 1.0, 'REPLACE')
        if key in VARIANT_TAG:
            obj.vertex_groups.new(name=f'var_{VARIANT_TAG[key]}').add([v.index for v in obj.data.vertices], 1.0,
                                                                      'REPLACE')

    # Final transform: hip at 0.92 m, pelvis over the origin, face +Y in Blender (= -Z in three).
    scale = GAME_HIP / hip_z
    origin = Vector((0, joints_bl['pelvis'].y, 0))
    place = Matrix.Rotation(math.pi, 4, 'Z') @ Matrix.Scale(scale, 4) @ Matrix.Translation(-origin)
    for obj in baked.values():
        obj.data.transform(place @ obj.matrix_world)
        obj.matrix_world = Matrix.Identity(4)
    joints = {k: list(place @ p) for k, p in joints_bl.items()}
    joints_three = {k: [p[0], p[2], -p[1]] for k, p in joints.items()}
    joints_three['root'] = [0.0, 0.0, 0.0]

    # LODs from the joined pieces.
    def joined(drop, name):
        objs = []
        for key, obj in baked.items():
            if key in drop:
                continue
            c = obj.copy()
            c.data = obj.data.copy()
            bpy.context.scene.collection.objects.link(c)
            objs.append(c)
        return join(objs, name)

    def tri_count(o):
        return sum(len(p.vertices) - 2 for p in o.data.polygons)

    extras = {key for key in baked if VARIANT_TAG.get(key, 0) > 1}
    lods = {'lod0': joined(extras, 'lod0')}
    for name, target in LOD_TRIS.items():
        o = joined(LOD_DROP[name], name)
        mod = o.modifiers.new('dec', 'DECIMATE')
        # The budget is for one person as seen (base pieces); the other styles come on top at the same ratio.
        mod.ratio = min(1.0, target / sum(tri_count(baked[k]) for k in baked if k not in LOD_DROP[name] | extras))
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.modifier_apply(modifier='dec')
        lods[name] = o
    for o in lods.values():
        game_data(o)

    os.makedirs(OUT, exist_ok=True)
    header = {'id': CHAR_ID, 'joints': joints_three, 'height': 0.0, 'lods': []}
    blobs = []
    for name, o in lods.items():
        me = o.data
        me.calc_loop_triangles()
        uv = me.uv_layers.active.data
        cn = me.corner_normals
        skin = me.attributes['game_skin'].data
        rg = me.attributes['game_rig'].data
        corners = [li for tri in me.loop_triangles for li in tri.loops]
        n = len(corners)
        pos = np.empty((n, 3), np.float32)
        nrm = np.empty((n, 3), np.float32)
        tex = np.empty((n, 2), np.float32)
        sk = np.empty((n, 4), np.uint8)
        rr = np.empty((n, 3), np.uint8)
        for i, li in enumerate(corners):
            vi = me.loops[li].vertex_index
            co = me.vertices[vi].co
            pos[i] = (co.x, co.z, -co.y)
            nv = cn[li].vector
            nrm[i] = (nv.x, nv.z, -nv.y)
            u, v = uv[li].uv
            tex[i] = (u, 1.0 - v)
            a, b, wa, wb = skin[vi].color
            wa8 = int(round(wa * 255))
            sk[i] = (int(a), int(b), wa8, 255 - wa8)
            limb, part, tag = rg[vi].vector
            rr[i] = (int(round(limb)), int(round(part)), int(round(tag)))
        header['height'] = max(header['height'], float(pos[:, 1].max()))
        header['lods'].append({'name': name, 'corners': n, 'triangles': n // 3})
        blobs += [pos.tobytes(), nrm.tobytes(), tex.tobytes(), sk.tobytes(), rr.tobytes()]
        print(f'{CHAR_ID} {name}: {n // 3} triangles')
    with open(os.path.join(OUT, f'{CHAR_ID}.bin'), 'wb') as f:
        for b in blobs:
            f.write(b)
    with open(os.path.join(OUT, f'{CHAR_ID}.json'), 'w') as f:
        json.dump(header, f, indent=1)
    # The normal map only serves the player's close view: half resolution is plenty (a quarter of the download).
    half = normal.reshape(ATLAS // 2, 2, ATLAS // 2, 2, 4).mean(axis=(1, 3))
    for kind, arr in (('albedo', albedo), ('normal', half)):
        size = arr.shape[0]
        img = bpy.data.images.new(f'{CHAR_ID}_{kind}', size, size, alpha=True, float_buffer=False)
        if kind == 'normal':
            img.colorspace_settings.name = 'Non-Color'
        img.pixels.foreach_set(arr.ravel())
        img.filepath_raw = os.path.join(OUT, f'{CHAR_ID}_{kind}.png')
        img.file_format = 'PNG'
        img.save()
    if PREVIEW:
        shots = {'': lods['lod0']}
        # One look per extra style: hair 2 with a moustache, hair 3 with the full beard (beard models).
        for label, show in (('v2', {'hair2', 'moustache'}), ('v3', {'hair3', 'moustache', 'beard'})):
            if show & baked.keys():
                own = {'hair'} if f'hair{label[1]}' in baked else set()
                shots[label] = joined((extras - show) | own, label)
        preview(shots, albedo, half)


def preview(shots, albedo, normal):
    """Front / side / back renders of LOD0 with the atlas, for a quick look before the game: matte cloth, shine where
    the alpha says so (as `content/realisticHumans` reads it), the normal map."""
    mat = bpy.data.materials.new('atlas')
    mat.use_nodes = True
    nt = mat.node_tree
    texs = []
    for kind, arr in (('albedo', albedo), ('normal', normal)):
        img = bpy.data.images.new(f'atlas_{kind}', arr.shape[1], arr.shape[0], alpha=True)
        img.pixels.foreach_set(arr.ravel())
        if kind == 'normal':
            img.colorspace_settings.name = 'Non-Color'
        tex = nt.nodes.new('ShaderNodeTexImage')
        tex.image = img
        texs.append(tex)
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    nt.links.new(texs[0].outputs['Color'], bsdf.inputs['Base Color'])
    cut = nt.nodes.new('ShaderNodeMath')
    cut.operation = 'GREATER_THAN'
    cut.inputs[1].default_value = 0.5
    nt.links.new(texs[0].outputs['Alpha'], cut.inputs[0])
    nt.links.new(cut.outputs[0], bsdf.inputs['Alpha'])
    rough = nt.nodes.new('ShaderNodeMapRange')
    rough.inputs['From Min'].default_value, rough.inputs['From Max'].default_value = SHINE_ALPHA, 1.0
    rough.inputs['To Min'].default_value, rough.inputs['To Max'].default_value = 0.45, 0.95
    nt.links.new(texs[0].outputs['Alpha'], rough.inputs['Value'])
    nt.links.new(rough.outputs['Result'], bsdf.inputs['Roughness'])
    nmap = nt.nodes.new('ShaderNodeNormalMap')
    nt.links.new(texs[1].outputs['Color'], nmap.inputs['Color'])
    nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])
    for obj in shots.values():
        obj.data.materials.clear()
        obj.data.materials.append(mat)
    for o in list(bpy.data.objects):
        if o not in shots.values():
            bpy.data.objects.remove(o)
    scene = bpy.context.scene
    try:
        scene.render.engine = 'BLENDER_EEVEE_NEXT'
    except TypeError:
        scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x, scene.render.resolution_y = 600, 900
    world = bpy.data.worlds.new('w')
    world.color = (0.6, 0.6, 0.62)
    scene.world = world
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 5.0
    sun.rotation_euler = (math.radians(50), 0, math.radians(30))
    scene.collection.objects.link(sun)
    fill = bpy.data.objects.new('fill', bpy.data.lights.new('fill', 'SUN'))
    fill.data.energy = 3.0
    fill.rotation_euler = (math.radians(70), 0, math.radians(180))
    scene.collection.objects.link(fill)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = 2.0
    scene.collection.objects.link(cam)
    scene.camera = cam
    # Exported coordinates are three's (y up); the object here is still Blender z-up facing +Y.
    for variant, obj in shots.items():
        for o in shots.values():
            o.hide_render = o is not obj
        # Variants: a head-and-shoulders close-up, front and three-quarter.
        views = (('front', 0), ('side', 90), ('back', 180)) if not variant else (('front', 0), ('three', 40))
        cam.data.ortho_scale = 2.0 if not variant else 0.6
        for label, ang in views:
            a = math.radians(ang)
            cam.location = (4 * math.sin(a), 4 * math.cos(a), 0.9 if not variant else 1.55)
            cam.rotation_euler = (math.radians(90), 0, math.pi - a)
            scene.render.filepath = os.path.join(OUT, f'{CHAR_ID}_preview_{variant or label}'
                                                 f'{"_" + label if variant else ""}.png')
            bpy.ops.render.render(write_still=True)


main()
