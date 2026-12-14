# ADR-050 — Tier-gated street clutter and knock-over debris

**Status:** Accepted (2026-11-15, `overnight/improve`)

## Context

Lived-in streets (roof kit, wall ACs, awnings, shutters, power poles, bins, carts, chairs, potted trees) cost draws and
colliders. Cars should knock the light props over, but a knocked bin must not pin against its neighbours, and rays
(ground, camera, sight, wheels) must not snap onto bins or debris.

## Decision

- **Tier gating** (`content/streetDressing.ts` `tiers`): `clutterRadius` (m from the focus to the chunk square; 0 =
  never) and `lightProps` per tier: High 2000 m, Medium 60 m, Low off. Chunks already built are back-filled one per
  idle frame when the tier steps up.
- **Collision groups** (`Physics.ts`, memberships << 16 | filter): car barriers = group 2, standing light props =
  group 3, debris = group 4. Debris ignores standing props, so a tumbling bin never pins against the next.
- **Query filters**: `SCENERY_QUERY` (ground, camera, sight rays) skips barriers, light props and debris;
  `WHEEL_QUERY` skips only debris, so wheels never climb a knocked bin but standing props stay solid.
- **Knock**: above `knock.minKmh` (15) a car turns a prop into pooled debris (`LightPropDebris`, max 12, 8 s lifetime);
  the prop's static collider is dropped when it joins the pool. Traffic within 60 m can knock props too. The check
  scans only props near the car and allocates nothing per step.

## Consequences

- The group bits are a small shared contract: a new body type needs a bit and a filter decision.
- Lamp posts and trees use separate static cylinders (`propColliders.ts`) and are not knockable.
- Not seen in a browser; sparks and cross-chunk pole spacing are left.
