# ADR-043 — Police cars live in the traffic simulation, linked to the police by a shared live object

**Status:** accepted (2026-11-13, lane B; the number may need a renumber when the lanes merge)

## Context

Backlog G14 wants patrol cars that chase on the lane graph, roadblocks with a gap, traffic that pulls over for a siren,
and officers getting out. The backlog placed them under `PoliceSystem` so `Combat` stays untouched. But the cars must
be seen by traffic (queue behind a block, yield to a siren) and must see traffic and people (brake for walkers), and
`PoliceSystem` (built by `Combat`, lane C) has no handle on `TrafficSystem` (built by `CityLife`, lane E). Both owners'
files are off limits to lane B.

## Decision

- Patrol cars are cars of `TrafficSystem` with a `chase` record (role tail / cut-off / block / leave): kinematic on the
  lane graph, the same lane maths, turns, crash test and pedestrian braking. A pursuer picks the next edge greedily
  toward the player's position 1 s (tail) or 4 s (cut-off) ahead, corners on grip alone, turns round when the aim is
  behind, ignores ordinary traffic (which pulls over for it), and stops before a quiet zone. Pure rules in
  `systems/policeCarMath.ts`, numbers in `content/policeCars.ts`.
- One police body batch and one lens batch (two lenses a car, flashed by scale) share the traffic material: no new
  shader, two draw calls.
- `features/policeCars.ts` exports `livePursuit`, written every step: `PoliceSystem` writes the heat level and reads
  "a car sees the player", the rammed flag and the door point where officers get out; `TrafficSystem` writes the cars;
  the `policeCars` module lends `host.quietAt`. Without it nothing is placed (fail closed).

## Consequences

No edit in `Combat`, `CityLife` or `Game`. The coupling is a module-level live object (like `livePose`), so only one
game per page; tests reset it. Known ceilings (marked `ponytail:`): no path search, and a pursuer can overlap ordinary
traffic on a narrow road for a moment.
