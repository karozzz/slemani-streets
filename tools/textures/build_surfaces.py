"""Builds the world-projected surface texture arrays (ADR-044) from ambientCG 1K-JPG sets (CC0, docs/CREDITS.md):
`python3 tools/textures/build_surfaces.py <dir with one unzipped <AssetId>/ folder per set>` (needs pillow + numpy
and `basisu` 2.x on the PATH) -> public/textures/surfaces_albedo.ktx2 and surfaces_normal.ktx2, one array layer per
texture class in the order of src/content/surfaceTextures.ts (class 1 = layer 0).

albedo: RGB = the photo as a *detail* map (mean linear luminance 0.5, chroma kept at CHROMA), so the game multiplies
it into each mesh's own vertex colour and every house keeps its shade; A = roughness. ETC1S, sRGB.
normal: OpenGL tangent normal X in RGB, Y in A (ETC1S, linear). No AO map: the photos already carry their cavities, and
UASTC normals + AO cost 2.3 MB against 0.67 MB for this.
height: the set's displacement map (ADR-046, parallax), stretched to 0..1 between its 0.5 and 99.5 percentiles so the
per-layer `relief` depth in metres means joint-to-top. ETC1S, linear, at HEIGHT_SIZE: the march samples it with
bilinear filtering, and a smoother height steps less than a sharp one. Sets in JOINTED get a height rebuilt around their
joints (see `jointed`).
Also prints each set's repeat period (autocorrelation), the number the tile sizes in surfaceTextures.ts are set from.
"""
import os
import subprocess
import sys
import tempfile

import numpy as np
from PIL import Image, ImageFilter

SETS = ('Bricks053', 'Ground109', 'Plaster003', 'Bricks043', 'PavingStones111', 'Asphalt031', 'Concrete034', 'Wood060',
        'Grass001')
CHROMA = 0.35
# 512 px over 1-2.5 m tiles is 2-5 mm a texel: sharper than the screen ever samples it, a quarter of the 1K bytes.
SIZE = 512
HEIGHT_SIZE = 256
# PavingStones111's displacement is mostly a tilt across each stone with hairline joints: marched, the setts read as
# overlapping shingles. These sets keep only a little of that face shape on flat tops with wide, rounded joints.
JOINTED = ('PavingStones111',)
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'public', 'textures')


def load(folder, asset, kind, mode, size=SIZE):
    path = os.path.join(folder, asset, f'{asset}_1K-JPG_{kind}.jpg')
    if not os.path.exists(path):
        return None
    img = Image.open(path).convert(mode)
    if img.size != (size, size):
        img = img.resize((size, size), Image.LANCZOS)
    return np.asarray(img, np.float32) / 255


def jointed(folder, asset):
    """Height from the joints: a morphological closing fills the joints, its difference to the height finds them
    (above a noise floor), they are widened and rounded, and the stone faces keep 40 % of their high-passed relief."""
    img = Image.open(os.path.join(folder, asset, f'{asset}_1K-JPG_Displacement.jpg')).convert('L')
    h = np.asarray(img, np.float32) / 255
    closed = np.asarray(img.filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.MinFilter(9)), np.float32) / 255
    joint = np.clip((closed - h - 0.03) / 0.05, 0, 1)
    top = Image.fromarray(np.round((1 - joint) * 255).astype(np.uint8))
    top = np.asarray(top.filter(ImageFilter.MinFilter(5)).filter(ImageFilter.GaussianBlur(3)), np.float32) / 255
    face = h - np.asarray(img.filter(ImageFilter.GaussianBlur(20)), np.float32) / 255
    out = Image.fromarray(np.round(np.clip(0.1 + 0.8 * top + 0.4 * face, 0, 1) * 255).astype(np.uint8))
    return np.asarray(out.resize((HEIGHT_SIZE, HEIGHT_SIZE), Image.LANCZOS), np.float32) / 255


def to_linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def period(lum, axis):
    """Strongest repeat (px) of the luminance pattern along an axis, 4..SIZE/2: brick and sett courses."""
    profile = lum.mean(axis=1 - axis)
    profile = profile - profile.mean()
    ac = np.correlate(profile, profile, 'full')[len(profile) - 1:]
    lo, hi = 4, SIZE // 2
    return lo + int(np.argmax(ac[lo:hi]))


def main(folder):
    tmp = tempfile.mkdtemp()  # left for inspection; the OS clears it
    albedo_files, normal_files, height_files = [], [], []
    for i, asset in enumerate(SETS):
        lin = to_linear(load(folder, asset, 'Color', 'RGB'))
        lum = lin @ np.array([0.2126, 0.7152, 0.0722], np.float32)
        detail = lum[..., None] + (lin - lum[..., None]) * CHROMA
        detail *= 0.5 / lum.mean()
        rough = load(folder, asset, 'Roughness', 'L')
        rgba = np.dstack([to_srgb(detail), rough])
        a = os.path.join(tmp, f'a{i}.png')
        Image.fromarray(np.round(rgba * 255).astype(np.uint8), 'RGBA').save(a)
        albedo_files.append(a)
        nrm = load(folder, asset, 'NormalGL', 'RGB')
        n = os.path.join(tmp, f'n{i}.png')
        Image.fromarray(np.round(np.dstack([nrm[..., 0], nrm[..., 1], np.zeros_like(rough)]) * 255).astype(np.uint8), 'RGB').save(n)
        normal_files.append(n)
        disp = jointed(folder, asset) if asset in JOINTED else load(folder, asset, 'Displacement', 'L', HEIGHT_SIZE)
        lo, hi = np.percentile(disp, (0.5, 99.5))
        h = os.path.join(tmp, f'h{i}.png')
        Image.fromarray(np.round(np.clip((disp - lo) / (hi - lo), 0, 1) * 255).astype(np.uint8), 'L').save(h)
        height_files.append(h)
        height_mean = np.clip((disp - lo) / (hi - lo), 0, 1).mean()
        print(f'{i + 1} {asset}: repeat x {period(lum, 1)} px, y {period(lum, 0)} px of {SIZE}; '
              f'mean luminance {lum.mean():.3f}, roughness {rough.mean():.2f}, height mean {height_mean:.2f} (heightMean)')
    os.makedirs(OUT, exist_ok=True)
    common = ['basisu', '-ktx2', '-mipmap', '-tex_type', '2darray']
    subprocess.run(common + ['-srgb', '-q', '128', '-comp_level', '2', *albedo_files,
                             '-output_file', os.path.join(OUT, 'surfaces_albedo.ktx2')], check=True,
                   stdout=subprocess.DEVNULL)
    subprocess.run(common + ['-linear', '-normal_map', '-separate_rg_to_color_alpha', '-q', '160', *normal_files,
                             '-output_file', os.path.join(OUT, 'surfaces_normal.ktx2')], check=True,
                   stdout=subprocess.DEVNULL)
    subprocess.run(common + ['-linear', '-q', '255', '-comp_level', '2', *height_files,
                             '-output_file', os.path.join(OUT, 'surfaces_height.ktx2')], check=True,
                   stdout=subprocess.DEVNULL)
    for name in ('surfaces_albedo.ktx2', 'surfaces_normal.ktx2', 'surfaces_height.ktx2'):
        print(name, os.path.getsize(os.path.join(OUT, name)), 'bytes')


if __name__ == '__main__':
    main(sys.argv[1])
