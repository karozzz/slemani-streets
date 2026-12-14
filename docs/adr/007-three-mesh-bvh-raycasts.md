# ADR-007: three-mesh-bvh for raycasts

Status: Accepted (2026-10-02)

## Context

Many queries need fast raycasting against static geometry: bullet hitscan (vs. static buildings), camera collision (don't clip into walls), line-of-sight (NPC sightlines, police spotting), footstep surface detection (play different footstep sounds on asphalt vs. dirt). Rapier's ray queries work well for dynamic bodies (cars, NPC capsules), but static geometry (terrain, buildings, clutter) is large and requires spatial indexing for speed.

three-mesh-bvh builds a Bounding Volume Hierarchy (BVH) for a three.js mesh or BufferGeometry, enabling fast ray-triangle intersections without physics simulation.

## Decision

Build BVH instances for merged chunk meshes and terrain heightfields. Use three-mesh-bvh for hitscan and camera collision; use Rapier rays for dynamic body queries. Both systems coexist; queries route to the appropriate backend.

## Consequences

- Ultra-fast hitscan and line-of-sight checks even with high triangle counts.
- BVH building is one-time, at chunk load; updates are fast and lazy (rebuild on large prop placement).
- Must keep three.js meshes and Rapier colliders loosely synchronized — typically exact match, but gameplay code never directly edits either (use managers).
- Query results include barycentric coordinates; easy to interpolate normals and detect surface type from material.
