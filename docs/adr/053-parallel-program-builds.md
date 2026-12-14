# ADR-053: Start view warmed with parallel program builds, no waits for models

Status: Accepted (2026-11-18)

## Context

The owner: "It takes forever to load… only what you see is loaded first, then other places load while you go." With
every file cached, a boot still took 7–10 s on an M4: the 7 start blocks were in at ~0.8 s, then

- `PostFX.compileAsync` built the start programs (1.2 s, or 4–6 s in the driver's slow mode),
- the loading screen waited for the landmarks' full models in view and the player's model (8 s cap each),
- the first real frame built ~16 more programs one by one, blocking (0.3 s, or 3–4 s in slow mode): shadow-depth
  passes, the shadow-receiving variants of the scene materials (`compileAsync` builds them without shadows, so those
  programs were thrown away) and the post quads,
- after the HUD, new chunks, LOD tiles and the realistic cast built 5–18 more, blocking (hitches up to 1.35 s).

three r186 already skips an object whose program is still building when the render call passes a build list
(`Pipelines.getForRender(renderObject, promises)`, KHR_parallel_shader_compile on WebGL2, async pipelines on WebGPU).

## Decision

- `buildProgramsInParallel(renderer)` (`src/engine/render/PostFX.ts`) wraps the private `_pipelines.getForRender` once:
  a render object's first program is started on the driver's threads and counted (`started`, `building`); an object
  that already has a program (its material changed) rebuilds in place, so nothing on screen blinks out.
- Behind the loading screen, once the start ring is in, `Game.warmFrame` draws real frames (scene, shadows, post) and
  play starts on the first frame that started no new build after all have finished, with the surface textures in and
  the player's model in (or `playerModelWaitMs`). `PRECOMPILE_TIMEOUT_MS` still caps it.
- Landmark full models no longer hold the loading screen, and none downloads before play starts (`allowInView` and
  `lodAtSpawn` are gone): the start link carries only the blocks, textures and player; the full models swap in when
  they arrive (out of view, or after `landmarkSwapWaitMs`). First visit at 10 Mbps (brotli, like Vercel) 7.0–7.5 →
  6.6 s.
- The studio card leaves as soon as the game is ready instead of playing out its length.
- `atCallDepth`, `PostFX.compileAsync` and its in-flight render branch are gone.
- A returning player (a character, no sign-in notice) skips the title and the Continue glide (owner, 2026-11-18): play
  starts where they stopped. Continue's fast travel starts while loading, so the first ring that loads is the saved
  spot, not the spawn, and the warm-up holds the loading screen until that travel lands. The title stays for a new
  player (New game, sign in) and for a sign-in notice; Quit to title still reaches it.

## Consequences

- Cached boot, local preview, M4: ready 1.3–4.3 s (was 2.4–9.6 s). Hitches after the HUD 100–280 ms (main-thread
  shader generation and chunk work), down from up to 1.35 s.
- A new kind of object that streams in during play appears a few frames after its data instead of freezing the frame.
- Relies on two three internals (`_pipelines`, `Pipelines.get(renderObject).pipeline`); a missing one logs a warning and
  programs build in place as before. Re-check on a three upgrade (`tests/unit/postfx.test.ts` covers the wrapper).
