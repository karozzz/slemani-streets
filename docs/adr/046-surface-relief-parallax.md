# ADR-046 — Surface relief: parallax occlusion on the world-projected textures

**Status:** test patch (2026-11-14, branch `test/realism-citadel`, on top of ADR-044/045; not merged)

## Context

The owner wants the Citadel's surfaces to read three-dimensional ("a 3D texture, not just smooth"): recessed brick
joints, raised stones and setts, lumpy mud. ADR-044's albedo + normal maps shade bumps but never occlude: from 3-10 m
at an angle a brick wall still reads as a photo on a box.

## Decision

- **Height array:** the ambientCG sets' Displacement maps (same CC0 sets) as a third KTX2 array, 8 layers at 256²,
  ETC1S linear, stretched to 0..1 between their 0.5/99.5 percentiles (`build_surfaces.py`): 149 KB download,
  ~0.35 MB GPU. PavingStones111's displacement is a tilt across each stone (marched, setts read as shingles), so its
  height is rebuilt from its joints (closing - height, widened and rounded, 40 % of the face relief kept).
- **Per-layer depth** `relief` (m, `content/surfaceTextures.ts`): the mesh surface is the top of a slab that deep;
  joints and pits sit below it. Silhouettes stay the mesh's.
- **High (`full`): parallax occlusion in world space.** The view ray steps down the slab (`relief.steps` = 8 height
  taps from the projection the face looks along most; on the ground from whichever anti-tiling copy shows), linear
  refinement at the first crossing; the hit point then feeds all triplanar albedo/normal taps, so the three
  projections stay consistent. Then `shadowSteps` (4) taps towards the sun give a self-shadow, applied through
  `material.receivedShadowNode` so it dims only the sun, not the sky light.
- **Cavity:** the depth share of the visible point (the march's hit on High, 1 - height on Medium) also feeds
  `material.aoNode` (`relief.cavity` 0.6 at the bottom of a joint), so joints and pits read in the shade, where
  neither the sun's self-shadow nor the normal map show much. Costs no extra tap. Divided by its value at the
  layer's mean height (`heightMean`, printed by the build), so the average sky light is unchanged and walls
  100-250 m off, where joints are not resolved, do not just go darker.
- **Self-shadow evaluated once, in the colour pass** (a `toVar` the colour node references with a factor of exactly
  1; the shadow hook reads the variable). Referenced from `receivedShadowNode` alone, three emitted the whole march
  again inside each CSM cascade's branch, where it came out wrong and darkened the crown seen from Shar Park.
- The projections use the geometry normal (flipped on back faces: release/erbil-1 made the landmark material
  DoubleSide); outside the normal pass `normalWorld` is the material's own perturbed normal.
- **Normals:** orientation checked per axis and side (frames unit-tested; the bumps agree with the parallax and the
  self-shadow in raking light). Brick bump 1.3 -> 0.9: the parallax now carries the joints, and Bricks053's normal X
  has vertical streaks inside every brick that read as wood grain in grazing sun or sky light at 1.3.
- **Mud plaster:** a layer may look different on walls than on floors of the same class (`wall: { tint, detail }`,
  blended by verticality, faded with the detail). Mud walls: the model's `#7d7163` × (2.3, 2.4, 2.6) ≈ `#b7ab9a` and
  the earth photo at half contrast, so they read as the photos' pale, softly lumpy mud (inside i60-i63) instead of
  dark brown cork; mud lanes and yards keep the earth look. Two more uniform-array reads, no taps.
- **Medium (`lite`): offset parallax** with offset limiting, one height tap. **Low:** unchanged (vertex colours).
- **Never swims:** depth fades to 0 between 30 and 40 m and at grazing view angles (cos 0.08..0.3); all taps take
  their mip from the unshifted position's derivatives (`textureGrad`), so a parallax jump at a brick edge never
  picks a blurry mip.
- **Landmarks only.** Roads and the mound terrain keep plain detail (asphalt/earth relief is sub-centimetre and the
  terrain shader already samples on every terrain pixel).
- Branch-free projection picks: three compiles a `select` with non-trivial operands into if/else, and derivatives
  inside a divergent branch are undefined (it untextured Medium's walls). Projection frames are plain data
  (`boxAxes`), unit-tested for handedness.
- Fix on the way: the world-space detail normal went to view space through `transformNormalToView`, which also
  applies the mesh's model matrix — wrong for any landmark placed with a heading (the Citadel's is 180°, i.e. yaw 0,
  so it did not show there). Now camera-only.

## Consequences

- +12 height taps per landmark pixel on High (+1 on Medium): measured +1.1..2.6 ms High, ~+0.3 ms Medium (noise ±0.7),
  no draw calls, +149 KB download, +0.35 MB GPU (docs/sweep/REALISM-HANDOFF.md).
- Rolling out to other landmarks is free (same arrays, same material). Baked facades would need the same nodes in
  FacadeMaterial.
