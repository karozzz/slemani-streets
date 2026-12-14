# ADR-047 — Nav v3: one-way, roundabout and signal data baked into the lane graph

**Status:** Accepted (2026-11-15, `overnight/improve`)

## Context

Traffic drove every lane edge both ways and crossed junctions on a first-come lock. Erbil has one-way streets,
141 roundabouts and 154 signalised junctions that cars ignored. Overture keeps no roundabout tag, and OSM endpoints are
not reachable at runtime, so the data must be baked.

## Decision

- **Bake in the pipeline** (`04-normalize.ts` reads Overture `access_restrictions` into `oneway` -1/0/1;
  `10-nav.ts` writes it): per-edge `flags` (`EdgeFlag.forwardOnly | backwardOnly | roundabout`) and a per-chunk
  list of signalised junction node ids (stored in the chunk holding the node; a signal within 30 m belongs to the
  nearest junction, because OSM puts them on the approaches).
- **Format** `NAV_VERSION` 3 (`src/engine/nav/NavData.ts`): header gains `signalCount`, each edge a `flags` byte
  (was padding), signals appended. Older versions still decode as two-way, no signals.
- **Roundabouts are shape-detected**: faces of the planar lane graph (next half-edge clockwise at each far node) whose
  roundness 4πA/P² exceeds 0.9 and whose perimeter is 30-1000 m are rings; their edges get the flag, and rings
  without one-way data circulate counter-clockwise (traffic keeps right). Faces over 64 half-edges stop early.
- **Runtime**: `TrafficSystem` only enters an edge along its allowed direction, and
  runs a shared `signalLamp` plan at flagged junctions (`SIGNAL_HEADS` draws the heads); tunables in
  `content/traffic.ts`.
- Result of the bake: 154 signalised junctions, 141 roundabouts, 11,492 one-way edges.

## Consequences

- Needs a city re-bake (`npm run city`, 8 GB heap) and a deploy of `public/city`; a failed neighbour nav file is
  non-fatal (the chunk keeps its own data).
- Shape detection can miss squarish rings and flag round blocks under 0.9 only if a ring-shaped face exists; tune
  `ROUND`. One-way coverage is only as good as Overture's tags.
- Alternative rejected: fetching OSM `junction=roundabout` (no network path, ADR-021).
