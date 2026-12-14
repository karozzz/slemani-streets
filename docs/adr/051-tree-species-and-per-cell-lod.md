# ADR-051 — Tree species by road context and per-cell tree LOD

**Status:** Accepted (2026-11-15, `overnight/improve`)

## Context

The baked city has one generic "some tree" instance type (13,814 trees). Erbil reads wrong with green blobs: palms
line the boulevards, mulberry and olive the streets, pines and cypress the parks. Dense parks also cost up to 219k
tree triangles.

## Decision

- **No re-bake.** Species are picked at chunk decode (`treeSpecies.ts`) from the nearest road: within a trunk, primary
  or secondary road's half width + `boulevardReach` (9 m) = boulevard, within any road's half width + `streetReach`
  (7 m) = street, else park. Weighted per setting in `content/trees.ts` (`date_palm`, `fan_palm`, `mulberry`,
  `olive`, `eucalyptus`, `aleppo_pine`, `cypress`); raised medians use their own weights. Roads in neighbour chunks count; a failed neighbour nav file falls back to the rest.
- **Species are procedural** (108-520 tris), with leaf/frond sway in the buildings material.
- **LOD per 4x4 cell** (`TREE_LOD`: `farFrom` 140 m, `cells` 4): each chunk's trees split into cells that switch
  between the full model and a <=40-triangle far silhouette (30 tris) by distance, instead of per chunk.
  Park focus 219k -> 149k tree tris, centre 44k -> 31k.

## Consequences

- Up to 16 tree draws per chunk instead of 1.
- Species weights are guesses until G compares with photos; FPS on a phone is unmeasured (`tools/perf/treeTris.ts`
  counts triangles only).
