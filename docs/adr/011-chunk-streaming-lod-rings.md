# ADR-011: Chunk streaming on a 250 m grid with 3 LOD rings

Status: Accepted (2026-10-02)

## Context

Slice A (Downtown) is 3.2 × 3.6 km; a full bake would be dozens of MB. Streaming chunks reduces initial load and keeps memory/draw calls low. A grid structure makes it easy to calculate which chunks to load based on player position.

LOD (Level of Detail) reduces triangle count at distance. Three rings (LOD0: ≤300 m, LOD1: 300–900 m, LOD2: >900 m) keep distant geometry simple while keeping nearby details.

## Decision

Chunk grid of 250 m × 250 m. Three LOD levels per chunk: LOD0 (full detail), LOD1 (simplified), LOD2 (skyline impostors). Player position determines which chunks to stream in; chunks outside the ring are disposed. Chunk streaming happens in a worker thread; main thread uploads GPU resources in small per-frame budgets.

## Consequences

- Memory usage stays within mobile budgets (40–120 MB depending on quality tier).
- Draw calls per frame stay under budget even in dense areas (bazaar, parks).
- Expanding to Slice B/C is straightforward: extend the grid, bake new chunks, no code changes.
- Seams between chunks must be flush (no cracks); normalized data ensures this.
- Prefetch chunks along camera velocity direction to avoid pop-in during fast driving.
