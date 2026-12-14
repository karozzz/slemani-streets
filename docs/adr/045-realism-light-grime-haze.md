# ADR-045 — Realism light, grime and haze (Citadel test)

**Status:** test patch (2026-11-14, branch `test/realism-citadel`, on top of ADR-044; not merged)

## Decision

- **Light (step 2), per tier in content:** GTAO from three's addon (`GTAONode`, depth + a view-normal MRT target,
  half resolution, edge-aware `DenoiseNode`), multiplied into the lit colour before the grade — High 16 samples,
  Medium 8, Low off. Sun shadows cascade with `CSMShadowNode` (High 22 / 90 / 350 m at 2048, Medium 30 / 250 m at
  1024, Low unchanged). A light node keeps the first shadow node it was built with, so a cascade change swaps in a
  fresh `DirectionalLight` (materials rebuild their lighting once, as on any tier change). Sky image light 0.5 / 0.3.
- **Grime (step 3):** world-space, no UVs: `GroundField` ray-casts the static colliders top-down on a 128² × 1.5 m
  window around the player (2048 rays a frame while it refills, re-centred every 48 m), keeps the floor level around
  each cell (min) and "a wall stands within 3 m" (max − own). The surface-detail material darkens and roughens the
  foot of walls (1.4 m band) and the floor beside them, broken up by world noise. Works on any collider, so it is
  not Citadel-specific; it rides on the textured material (High + Medium).
- **Haze and grade:** haze density moved to `content/lighting` (`hazeDensity`, was a constant in Game.ts) and raised
  ~6× so the city goes buff a kilometre or two out; sky horizon buff `[0.78, 0.74, 0.65]`, zenith a dustier blue;
  day grade a touch less saturated, warm highlights, lifted shadows (refs sheet-1 05/09, inside sheet-2).

## Consequences

- WebGPU on headless Chrome reports "vertex buffer count (9) exceeds 8" for the crowd and shadow pipelines — on
  `release/erbil-1` too, not caused by this patch, but worth fixing before WebGPU is trusted on phones.
- Measured cost and screenshots: see docs/sweep/REALISM-HANDOFF.md.
