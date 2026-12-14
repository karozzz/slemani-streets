# ADR-015: Traffic on a lane graph derived from OSM, signals as pure function of time

Status: Accepted (2026-10-02)

## Context

Traffic should feel alive and follow roads naturally. A lane graph (directed edges representing driving lanes) allows cars to plan routes via A* and follow road topology. Traffic signals can cause jams or smooth flow. The key insight from prior work (donmutti/gta) is that signal phase should be a pure function of time + junction id, not stored state — this ensures determinism and avoids sync bugs.

## Decision

Pipeline generates a lane graph from OSM ways (split at junctions, edges tagged with lane count, direction, speed limit). Traffic system queries the graph for car routes; traffic signals are timed as `phase = f(time, junctionId)`, so the same junction always has the same green/red at any given time.

## Consequences

- Deterministic traffic: same traffic pattern every playthrough (good for replays, testing, culture accuracy).
- No stored signal state; signals don't desync with replayed gameplay.
- Lane graph is testable: 12-validate.ts checks connectivity; A* routing can be unit-tested.
- Car routes can be overridden for scripted sequences (mission chases, convoys).
- Scaling: adding Slices B/C extends the graph; no code changes.
