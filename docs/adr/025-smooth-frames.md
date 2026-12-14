# ADR-025: Smooth frames — merged props, dynamic resolution, pause-on-map

Status: Accepted (2026-10-03).

## Context

Players reported the game as "laggy". Profiling in the cloud container (SwiftShader, so CPU-side only) found:

1. **Shader compiles while streaming.** Each chunk drew its props (trees, lamps, water tanks) as one
   `InstancedMesh` per prop type. three r186 bakes small instance counts into the shader (a uniform array
   `mat4 buffer[count]`), so every chunk with a new count compiled new programs: 187 programs at startup and
   23 more in 25 s of flying. Each one blocks the main thread on `getProgramParameter` (tens to hundreds of ms
   on real GPUs, worst on Windows/ANGLE).
2. A one-shot 3 s FPS probe set the tier once; nothing reacted to later slowdowns. High tier used DPR 2 + MSAA.
3. `ChunkManager.wanted()` scanned all 4,087 chunk entries several times per frame; meshopt decoding ran on the
   main thread.

## Decision

- Props are baked into **one static mesh per chunk** (`engine/streaming/mergeProps.ts`) with the buildings
  material: one shader for all chunks, and one draw call instead of one per prop type.
- **Dynamic resolution** (`ResolutionGovernor`): render scale drops in steps below 50 FPS (down to 0.6 of the
  tier's pixel ratio), recovers slowly at ≥ 57 FPS, and asks for the next lower tier when the minimum scale still
  can't hold 50 FPS. Replaces the one-shot probe; off when `?tier=` is forced.
- Tier pixel-ratio caps 2 / 1.5 / 1 → 1.5 / 1.25 / 1; full-detail chunk radius 900 / 600 → 750 / 550 m (LOD tiles
  cover the rest).
- `wanted()` walks the grid window around the focus; MeshoptDecoder uses web workers.
- The simulation and rendering **pause while the full map is open**; fast travel streams the destination behind a
  dark cover and builds nearby building colliders at once.
- The city map (`map.binz`) is baked from the baked chunks by `tools/city/13-map.ts` and painted in a worker.
  The worker returns raw pixels: a GPU-backed `ImageBitmap` made in a worker went blank after the worker exited.

## Consequences

- Programs: 187 → 12 at startup, 23 → 0 while streaming. Draw calls at Sara Square (High): 386 → 200;
  shadow casters 429 → 99.
- Props are no longer individually instanced; a future per-prop LOD/culling would need its own batching.
- Real-GPU FPS still has to be measured on the live site.
