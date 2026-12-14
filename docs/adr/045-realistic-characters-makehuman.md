# ADR-045: Realistic characters from MakeHuman CC0 assets, on the game's own skeleton

Status: Proposed (2026-11-14) — prototype behind `?chars=real`, default off, waiting for the owner's look.

## Context

The owner wants the player and crowd "way better": real-looking people of Erbil, front, side and back. Today every
person is a procedural low-poly mesh with flat colour slots (ADR-013/014/023); the player is the same mesh skinned to
an 18-bone skeleton driven by a procedural animator (`footAnimator`), and hundreds of crowd people are instanced with
rigid limb swing in the crowd shader. Any new people must be licensable, rigged, small enough for a browser and keep
both paths (player skinning, instanced crowd) working.

Routes weighed:

- **MakeHuman via MPFB2 (Blender)** — parametric bodies (age, sex, weight, proportions, mixed ancestry sliders), CC0
  base mesh, targets, skins and the CC0 system clothes / hair / eyes; MPFB fits clothes to the body and ships
  game-engine skeletons with weights. Faces are slider averages, not anyone real. MPFB itself is GPL-3.0 but runs
  only offline; its output is CC0. Weak spot: few clothes, none Kurdish — those are modelled by hand.
- **Quaternius / Kenney CC0 characters** — licence-clean and light, but stylised low-poly; not "realistic".
- **Mixamo** — characters and animations are free to use in games, but Adobe's terms forbid redistributing the raw
  files and need an Adobe account; our animation is procedural anyway, so nothing here needs it.
- **AI 3D generators** — licences vary per service and output, meshes come unrigged, with baked lighting and fused
  clothes; faces may resemble real people. Not reproducible offline.

## Decision

- **Build** (`tools/characters/build_character.py`, headless Blender + MPFB2 in an isolated `BLENDER_USER_RESOURCES`):
  MakeHuman body from macro sliders, CC0 clothes, hair, eyebrows, eyelashes, low-poly eyes; hand-built garments where
  MakeHuman has none (ankle-length skirt, headscarf; next: shal u shapik, kras). The `game_engine` skeleton is posed
  with the arms hanging (the game's rest pose), everything is baked, scaled so the hip is at `JOINTS.hip` (0.92 m)
  and turned to face −Z. MPFB's weights are mapped onto the game's 18 bones (two strongest per vertex), giving
  `_SKIN`; the dominant bone gives the crowd limb and a vertex group the colour slot (`_RIG`). Done after decimation,
  because decimating would average ids.
- **One atlas per character**: 2048² albedo (+ alpha for hair cards, brows, lashes) and normal map, every source
  texture scaled into a cell. KTX2 via `basisu`: albedo ETC1S sRGB, normal UASTC. Cloth is matte (roughness 0.96);
  an opaque texel's alpha below 1 marks shine (sequins, embroidery, gold braid, coins), read as a soft metallic sheen.
  The normal map serves only the player's close view, so it loads when the player first wears that model.
- **Three LODs in one `.glbz`** (meshopt + gzip, `npm run character -- <id>`): `lod0` for the player (20–40k tris),
  `lod1` ≈ 5.2k for the near crowd, `lod2` ≈ 1.1k for the far crowd; rest joints in the scene extras.
- **Runtime** (`game/factories/realisticHumans.ts`): the player gets a `SkinnedMesh` with the game's own bones placed
  at the model's joints, so `footAnimator` / `applyFootPose` drive it unchanged (no retargeting). The crowd uses the
  same `CrowdMaterial` shader (limb swing, poses, instancing, one draw call per LOD) with the atlas as colour; tops
  and bottoms take the instance's colour slot over the texture's shading, so one model gives a varied crowd.
- Behind `?chars=real` (default off) until the owner approves; content in `content/realisticHumans.ts`.

## Consequences

- Same animation for both looks; no new runtime dependency (KTX2Loader and the Basis transcoder ship with three).
- Per model: ~0.2–0.3 MB geometry + ~1 MB textures; 2 materials more per model in the crowd (near + far batches).
- Rigid crowd limbs: knees don't bend in the crowd (as before); long skirts need a lower leg pivot (handoff).
- Every new outfit is a Blender build, not a colour slot: the creator's free outfit colours become a tint over
  textured cloth, and hair styles become MakeHuman hair proxies.
