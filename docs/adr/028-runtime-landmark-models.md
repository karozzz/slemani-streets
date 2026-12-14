# ADR-028: Runtime landmark models over the baked city

Status: Accepted (2026-10-07).

## Context

G (from Slemani): "the Grand Millennium Hotel is a really tall building with a distinctive structure; you made a
square tall box". The tower is baked by the offline pipeline (`tools/city/09-landmarks.ts`: a glass extrusion of its
map footprint plus a small drum) into the chunk building mesh and the 1 km LOD tiles. Fixing it in the pipeline means
re-running `npm run city`, which rewrites ~85 MB of baked files and needs the raw Overture/DEM data that only lives on
a dev machine; baked files must never be hand-edited (CLAUDE.md). Landmark icons also need far more detail than the
generic extruder gives (curved plans, frames, crowns, arcades), and will keep changing as G sends photos.

## Decision

Landmark icons get a **runtime model that replaces their baked geometry when it streams in**:

- **Content** (`src/content/landmarkModels.ts`, zod): per landmark the baked wall outline (local metres, measured from
  the loaded baked geometry with a probe), courtyards, a margin, the world-height range and the **baked facade style
  ids** to drop, the ground height, and whether it needs a collider. Model dimensions/colours are spec objects in the
  same file (e.g. `GRAND_MILLENNIUM`).
- **Hiding** (`game/world/LandmarkFootprint.ts`, pure + unit-tested): when a chunk (`ChunkManager.onChunkReady`) or
  a LOD tile (new `LodManager.onTileLoaded`) loads, each mesh drawn with the baked buildings material whose bounds
  touch the footprint gets a per-vertex mask — inside the outline (+ margin), in the height range, and of a listed
  facade style (`_facade.y`) — and its index buffer is rewritten without the triangles whose three vertices are
  masked. Once per load, on the CPU, before the first draw; nothing per frame. Requiring all three vertices and the
  style match keeps attached neighbours, roads and props of other styles untouched. LOD tiles bake each building
  as its minimum-area rectangle (corners outside an irregular outline), so tiles use that rectangle + `lodMargin`.
- **Colliders**: `BuildingColliders` builds chunk colliders from the (rewritten) index, so the dropped walls leave no
  invisible walls. The model adds its own static trimesh (`landmark_<id>`) for the walls a player/car can reach while
  any of its chunks is loaded.
- **Models** (`game/factories/create*Landmark.ts` on `game/world/LandmarkKit.ts`): procedural geometry built once at
  startup in a local frame fitted to the footprint (minimum-area rectangle), one merged mesh per landmark, one shared
  material (`LandmarkMaterial`: vertex colour + `_surface` roughness / fresnel glass / emissive), shadows on. The model
  is visible while any of its chunks or LOD tiles is in the scene (tile removal via three's `removed` event), so it
  replaces the LOD-tile version on the skyline and never stands alone beyond the LOD radius.
- Hooks are minimal: `City` constructs `LandmarkOverrides` and wires `chunkReady` / `chunkRemoved` / `tileLoaded`.

## Consequences

- Landmarks can be iterated from photos without re-baking the city; a later pipeline run should drop the baked
  version of overridden landmarks (or keep it — the runtime filter is idempotent).
- If the city is re-baked with different footprints, the content outlines must be re-measured (the unit test checks
  their size; a probe script dumps the outline of a given facade style).
- One extra shader program at startup (the landmark material); each model is ~10–25k triangles and one draw call.
- The map/minimap raster (`map.binz`) still shows the baked footprint, which is the same outline.
