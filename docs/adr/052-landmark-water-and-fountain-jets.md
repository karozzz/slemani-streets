# ADR-052: Living water and fountain jets on hand-made landmarks

Status: Accepted (2026-11-18)

## Context

Pools, lakes and fountains in the Blender landmarks (Shar Park, Sami Abdulrahman Park, Jalil Khayat, Majidi Mall, Divan)
were exported as flat, still faces in the shared landmark mesh, with jets as static emissive columns. They read as blue
paint, and the parks were silent.

## Decision

- The game finds water and jets at load time from the exporter's per-vertex `_surface` bytes (no exporter or asset
  change): `Water` = roughness byte 20, no glass/emit; `Jet` = roughness byte 77 and emit in `WATER.detect.jetEmit`.
- `splitWater` lifts the water faces of a full model into their own mesh with an animated TSL material (two crossing wave
  trains, sky-gradient fresnel, shoreline foam strip). `findJets` clusters jet vertices into columns; `createJetGeometry`
  adds one sprite mesh per landmark (spray on a ballistic arc, lamp-lit mist at night).
- Both meshes are owned by `LandmarkOverrides` and follow the full model's visibility; LODs keep the still water.
- Per-tier cost in `WATER.tiers` (src/content/water.ts): High animated + 40 sprites/jet + mist, Medium animated + 16, Low
  still water and no sprites.
- A fountain water bed joins the ambience (`AUDIO_TUNING.fountain`), driven by the distance to the nearest jet.

## Consequences

- One extra draw for each landmark with water, one more for its jets; counted in `tools/perf/frameBudget.ts`.
- Re-exported models keep working as long as the build scripts keep the `Water` / `Jet` material values.
