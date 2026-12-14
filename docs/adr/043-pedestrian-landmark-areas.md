# ADR-043 — Pedestrian landmark areas

**Status:** accepted (2026-11-13)

## Context

The Erbil Citadel's top is a car-free heritage precinct, but the bake drew its 124 alleys as city streets: asphalt,
kerbs, sidewalks, traffic (37 of 45 cars on top), compound-wall dressing, and walkers beside the asphalt instead of
down the alleys. Landmark overrides could drop baked buildings, props, grass and crowd walks, not streets or lanes.

## Decision

A landmark `areas[]` entry may be `pedestrian` (src/content/landmarkModels.ts). Inside it, at runtime, with no re-bake:

- `LandmarkOverrides.chunkReady` drops the baked `roads`, `junctions`, `junction_marks` and `sidewalks` triangles
  (all three vertices inside, any height) before the sidewalk colliders are built;
- `pedestrianNav` (src/engine/nav) runs on each chunk's nav data before `NavWorld.add`: lane edges whose half-length
  point is inside become footway walks on their centrelines, sidewalk walks are cut out, and the area's `walkLinks`
  (hand-placed walks, e.g. a gate passage) are added. Traffic, junction overlays and street dressing read the lane
  graph, so they leave the area by themselves;
- `carBarriers` are car-only walls (Rapier collision group 2). Every query people, rays, bullets and the camera make
  passes `PASS_CAR_BARRIERS` (src/engine/physics/Physics.ts), so only dynamic bodies — cars — meet them.
  `noDressing` areas are rasterised into the dressing's roof grid, so compound walls keep out as they do from buildings.

## Consequences

- The landmark model must pave the lanes itself: the bare terrain shows wherever it does not.
- New physics queries must pass `PASS_CAR_BARRIERS`, or they will hit the invisible walls.
- The minimap still draws the baked streets (it reads map.binz).
