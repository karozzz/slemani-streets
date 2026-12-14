# ADR-010: City baked offline from OSM + DEM into streamed chunks

Status: Accepted (2026-10-02)

## Context

Open-world cities have millions of polygons and thousands of data points. Baking the city offline from authoritative sources (OpenStreetMap, elevation data) produces a deterministic, cacheable output that the browser streams. The alternative (runtime Overpass queries or procedural generation) adds latency, non-determinism, and complexity.

The tools/city pipeline fetches OSM + DEM, normalizes it, and bakes chunk files (meshes, colliders, navigation meshes, road graph). The browser loads chunks on demand as the player moves.

**Coordinate system:** Equirectangular local tangent approximation around origin Sara Square (35.5569 N, 45.4431 E):

```
x = (lon − lon0) · cos(lat0) · R · π/180
z = −(lat − lat0) · R · π/180
R = 6378137 m
```

Round-trip unit-tested. All gameplay coordinates in this local space (metres).

**Baked output:** Committed to `public/city/` (Git LFS if > 50 MB). Includes manifest.json, terrain tiles, chunk meshes (LOD), colliders, road graph, navigation meshes, POI/landmark registry.

## Decision

Offline pipeline with deterministic baking. OpenStreetMap (ODbL) as the primary datasource for layout, with Copernicus DEM for elevation. Output committed to the repo or built in CI. No runtime OSM queries from the browser.

## Consequences

- Deterministic: same input always produces the same output; developers can reason about what's in each chunk.
- Cacheable: chunks are immutable once baked; CDN-friendly with long cache headers.
- Testable: 12-validate.ts checks budgets, landmark positions, and graph connectivity before output is committed.
- Trade-off: updating the city requires re-running the pipeline; can't dynamically fetch new OSM data from the browser.
- Scaling: building multiple slices (Downtown, West, East) requires running the pipeline multiple times with different bboxes; chunk streaming handles seams.
