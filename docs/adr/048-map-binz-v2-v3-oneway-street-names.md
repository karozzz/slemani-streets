# ADR-048 — map.binz v2/v3: one-way flags and a street-name string table

**Status:** Accepted (2026-11-15, `overnight/improve`)

## Context

The minimap, world map and car GPS read `public/city/map.binz` (`MapFormat.ts`, baked by `13-map.ts`). The GPS routed
against one-way streets, and the HUD could not say which street the player was on.

## Decision

- **v2** adds `oneway` (i8) per road, carried from nav v3 (ADR-047). The GPS only routes a car along allowed
  directions, falling back to ignoring one-ways when nothing else reaches the goal.
- **v3** adds `name` (u16) per road, a 1-based index into a name table (0 = unnamed), plus `nameCount` in the header.
  Each table entry is four strings: ckb, en, ar, number (u16 length + UTF-8). The baker dedupes entries; names come
  from Overture `names` through `04-normalize.ts`, picked by tag language. 21,354 of 57,298 roads are named; +39 KB.
- Road record grows 8 -> 9 -> 11 bytes; v1/v2 files still decode (two-way, unnamed), so a stale cached file never
  breaks the map.
- The HUD shows the street under the minimap in the UI language, falling back to another language, then "Street N"
  for numbered streets.

## Consequences

- Needs `npm run city:map` and a worker/city deploy to go live.
- The table costs no per-road string repetition; adding a language means a fifth field and a version bump.
- Open (G): numbered streets read "Street 13"; the owner may prefer blank.
