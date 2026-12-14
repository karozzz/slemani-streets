# ADR-044 — World-projected PBR texture arrays, keyed by an exported texture class, tinted by vertex colour

**Status:** test patch (2026-11-14, branch `test/realism-citadel`, Citadel + Shar Park + road asphalt only; not merged)

## Context

Every surface is a flat vertex colour. The owner wants photographic surfaces. The landmark models have no UVs (Blender
scripts build them from boxes and extrusions), the baked city has none either, and unwrapping thousands of procedural
meshes is out of reach. Each landmark is one draw call with one shared material; the exporter bakes material colour ×
the per-face `Tint` (AO) into COLOR_0, so the mesh no longer knows which faces are brick and which are timber.

## Decision

- **Texture class per vertex.** `export_landmark.py` maps each Blender material to one of 8 classes (brick, mud,
  plaster, stone, sett, asphalt, concrete, timber; 0 = none) by name pattern or a `texture` custom property, and writes
  a u8 block; `pack.ts` stores it as `_CLASS`. No change to the Blender scripts.
- **Two KTX2 array textures, 8 layers, 512²**: albedo detail (RGB, sRGB) + roughness (A), ETC1S; tangent normal X
  (RGB) / Y (A), ETC1S. 0.58 MB + 0.67 MB download; ~5.6 MB GPU after transcoding with mips. One array = one
  sampler per map, so the landmark stays one material and one draw call whatever the class mix.
- **World-space box projection** (triplanar on High: 3 albedo + 3 normal taps; dominant axis on Medium: 1 + 1; off
  on Low) at a real-world tile size per class (`content/surfaceTextures.ts`, brick 24 cm). UDN normal blend.
- **Detail, not replacement.** The albedo layers are normalised to mean linear luminance 0.5 with chroma reduced to
  35 % (`tools/textures/build_surfaces.py`), and multiply the vertex colour: each house keeps its shade and the baked
  AO; the photo only adds bricks, joints and grain. Fades out by 220 m where mips average it to 1 anyway.
- Roads take the asphalt layer from above by wrapping RoadMaterial's existing colour / roughness nodes.
- Sources: ambientCG only (CC0), listed in docs/CREDITS.md. Encoder: `basisu` 2.x (build tool, not a runtime
  dependency); the transcoder is three's own, bundled by Vite.

## Consequences

- One extra material variant per tier for textured landmarks (compiled when the textures arrive, after start).
- The test models carry `_CLASS` copied onto the committed rev-5 geometry from a fresh export (nearest vertex with a
  matching normal; 4 % of the shell and 10 % of the inside matched nothing and stay untextured). The next real
  re-export writes the class natively.
- Rolling out: every landmark needs only a re-export (names already match the patterns; check the printed class
  histogram); the baked city needs `_CLASS` from the pipeline (facade style → class) or the facade shader sampling the
  same arrays.

## Why step 1 first barely showed (found 2026-11-14)

Debug views of the texture alone, the triplanar weights and the class per face showed the causes, none of them the
four first suspects (tone mapping, weak photos, sRGB: the arrays transcode to sRGB ETC2 RGBA as they should):

- **Wrap mode.** The arrays kept three's default clamp-to-edge; world UVs run to hundreds, so every surface showed its
  layer's edge texel — one flat colour. `RepeatWrapping` fixes it.
- **Interpolated class.** A triangle whose corners carry different classes ran the id through every layer in between
  (concentric bands). The layer is now a flat varying.
- Then tuning: `detail` > 1 extrapolates (more contrast than the 35 %-chroma photo), a slow world noise varies the
  brightness ±12 %, and High's ground blends a second copy turned 35° and scaled 0.83 through 7 m blobs (2 more taps).

## Landmark ground (2026-11-14, step 4)

The Citadel mound's top and flanks are the game's terrain, coloured by the landmark's `groundColor` area. Those
vertices now carry `weeds = -1` (`LANDMARK_GROUND`, in the float colour alpha), and on tiers with surface textures the
terrain material projects the earth layer (`SURFACE_TEXTURES.ground.layer`, Ground109) there: triplanar on High,
dominant axis on Medium, nothing on Low. The flanks also get 9 m light/dark patches and dry-scrub patches that do not
fade with distance (from the park the photo itself has averaged out), and the limestone strata no longer run through
the tell. The stone pitching under the Grand Gate is the model's own `StonePitch` skin (stone class). The terrain
shader samples the arrays everywhere (no branch around texture taps): +8 albedo/normal taps per terrain pixel on High,
+2 on Medium.

**Ground leftovers (2026-11-15).** A 9th layer, `grass` (ambientCG Grass001, 512 px), covers the terrain's vegetation
share (parks, lawns, verges) off the mound and the rock: the terrain's one surface tap set switches layer per pixel
(earth where bare or landmark ground dominates, grass where vegetation does), so it costs no extra taps and fades
with the rest by `fadeEnd`. Sidewalk kerbs take the concrete layer (faces in their own frame, tops from above); the
paver tops keep the drawn street-aligned pavers, since the sett photo on world axes crossed them on every street not
running north-south. Park footpaths keep their paver bump under the textured road material. Downloads: +188,716 bytes
(albedo +80,569, normal +91,410, height +16,737; 1,393,695 -> 1,582,411). Texture reads per fragment (array taps /
all), from the shader-build test: Medium 2/4 on facades, terrain, roads and sidewalks and 3/5 on landmarks; High
terrain 8/10, roads 4/6, landmarks 20/22; Low 0/1.
