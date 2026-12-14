# ADR-041 — Hand-modelled landmarks: distance LOD and prop clearing

**Status:** accepted (2026-11-13)

## Context

Erbil's landmarks are now modelled by hand in live Blender (`tools/landmarks/erbil/`), saved as `.blend` files
with a full mesh (Franso Hariri Stadium: 82k triangles), a low-detail mesh (17.7k) and a walkable collider. ADR-037
drew a landmark's one model out to the LOD-tile radius (2–5 km), which won't scale to ~18 detailed landmarks. The
baked trees and roof tanks inside a footprint stay in the chunk props and would stand on a pitch or a plaza.

## Decision

- **Export from a saved file**: `tools/landmarks/export_blend.py` runs `export_landmark.py` headless on `Export` +
  `Collider` → `<id>`, and on `ExportLOD` without a collider → `<id>_lod`. The dump format is unchanged; a LOD
  simply has zero collider triangles and `pack.ts` then writes no `collider` node.
- **Distance LOD**: `asset.lodUrl` + `asset.lodDistance` (default 350 m). `LandmarkOverrides.update(camera)` draws
  the full mesh within `lodDistance` of the footprint centre and the LOD beyond it; once full it stays full until
  the camera is past `lodDistance`, and it comes back at 90 % of it, so hovering at the edge never flickers. A plain
  swap: both share the landmark material, one draw call either way. The collider always comes from the full export.
  Without a LOD (or if it fails to load) the full model is drawn at every distance, as before.
- **Prop clearing**: `clearProps: true` hands the footprint + margin to the chunk decoder, which drops whole prop
  instances whose base stands inside it before they are merged (`clearPropRecords`). The triangle filter of ADR-028
  only drops props lying entirely inside the outline, which leaves cut crowns at the edge. Grass tufts are kept out of the same
  area (`LandmarkOverrides.isCleared`), since the bake's keep-out mask lost the hidden building footprints.

## Consequences

- The full stadium mesh (459 kB gz) is fetched at startup like every landmark; LODs add ~110 kB each.
- Prop clearing runs in the chunk worker (the polygon test moved to `src/engine/geo/polygon.ts` so the engine layer
  can use it); street lamps cleared this way also lose their night halo, which is wanted.
