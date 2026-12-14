# ADR-037: Hand-made landmark models, procedural ones as the fallback

Status: Accepted (2026-10-11).

## Context

The owner modelled the Grand Millennium tower in Blender from reference photos (curved sail glazing, white frame,
saucer restaurant crown, flared entrance atrium). The procedural model of ADR-028 was a reconstruction without
photos and has a different silhouette. Runtime landmark models are built synchronously from spec numbers; there was
no way to show a mesh authored elsewhere.

## Decision

A landmark override may name an **asset** (`asset: { url, heading }` in `src/content/landmarkModels.ts`):

- **Format**: one `.glbz` under `public/models` holding a `model` mesh for the existing `LandmarkMaterial` (vertex
  colour + `_SURFACE` = roughness, glass, emissive; no textures, still one draw call) and a `collider` mesh. Origin on
  the ground at the footprint centre, +y up, front along +z; `heading` turns the front to a compass bearing.
- **Pipeline** (offline, like the city bake): `tools/landmarks/export_grand_millennium.py` runs in Blender and dumps
  the chosen objects to `data/landmarks/` (gitignored); `npm run landmark` welds, meshopt-compresses and gzips the
  dump with the same gltf-transform setup as the chunks. The exporter keeps what fits the game's plot (tower, crown,
  podium drum, entrance atrium), simplifies mullion tubes, drops bevels, adds a plinth down to -4 m for sloping
  terrain, and refuses objects named as signs, emblems or logos (no real business names or logos in the game).
- **Runtime** (`game/world/LandmarkAsset.ts`, `LandmarkOverrides.adopt`): the procedural model is still built at
  startup; the asset loads beside it and replaces the mesh geometry, its placement matrix and the collider. The mesh
  stays hidden until the load settles, so the procedural tower never flashes. If the load fails, the procedural model
  is shown: it is the greybox fallback CLAUDE.md asks for. Hiding the baked geometry (ADR-028) is unchanged.

## Consequences

- Grand Millennium: 73.8k triangles in one draw call (the procedural model was ~20k), 135 kB gzipped, fetched once
  at startup. Above ADR-028's 10-25k guideline; accepted for the city's one skyline icon. A coarser far mesh in the
  same file is the next step if a phone profile shows it matters.
- The Blender file lives outside the repo; the committed `.glbz` is the source of truth for the game. Re-exporting
  needs Blender and that file.
- Entrance heading (139°, the footprint's long axis towards the south-east) is UNVERIFIED and is one number to turn.
- Night: lit strips are constant emissive vertices; the day/night window uniforms of ADR-034 do not drive this mesh.
