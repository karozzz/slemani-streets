# ADR-022: Whole city, gzip city files, per-chunk nav, LOD tiles

Status: Accepted (2026-10-02)

## Context

G asked for the whole of Sulaymaniyah instead of the Downtown slice (handoff §7.2 planned slices A → B → C).
The city bbox (35.495–35.630 N, 45.335–45.515 E, ≈ 16 × 15 km) is ~17× Slice A: 4,087 chunks, 44k road
segments, 80k mapped + 79k infill buildings. Int16 decimetre coordinates (used by nav data) only reach ±3.2 km
from Sara Square, and per-chunk GLB JSON overhead plus uncompressed binaries would put the city well above 150 MB.

## Decision

- `tools/city/00-config.ts`: `BUILD_AREA = CITY`; the same pipeline bakes everything.
- All city binaries are gzip-compressed by the baker (`.binz`, `.glbz`) and inflated in the browser with
  `DecompressionStream` (`engine/streaming/fetchBinary.ts`). Meshopt + gzip is the intended glTF combination.
- Nav data is written **per chunk** (`nav/{key}.binz`), edges split to ≤ 120 m with synthetic nodes, coordinates
  relative to the chunk origin; `engine/nav/NavWorld` stitches loaded chunks into a live graph by global node id.
- **LOD tiles** (1 km = 4 × 4 chunks): building boxes + street strips with the same facade attribute, drawn to
  5 / 3.5 / 2 km by tier. A per-object 16-bit mask hides the chunks that are loaded at full detail (vertex collapse
  in the shader), so there is no double geometry and one draw call per tile.
- Props (tanks, lamps, trees) are compact per-chunk instance files + one shared `props.glbz`.
- Validation budget: whole city ≤ 120 MB gzipped (currently ≈ 84 MB incl. LOD tiles).

## Consequences

- The baked output is committed (≈ 16k small files, ≈ 84 MB). Git LFS is not needed yet (no file > 1 MB).
- The browser only downloads what is near the player (≈ 2–6 MB for a typical spawn ring).
- Infill buildings (procedural, where map data has gaps) make up half of all buildings outside the core; they never
  overlap mapped buildings, roads, sidewalks, parks or water. Better OSM coverage directly improves the city.
