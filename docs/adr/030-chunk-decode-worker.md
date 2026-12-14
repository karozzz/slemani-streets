# ADR-030: Chunk decode in a Web Worker

Status: Accepted (2026-10-11).

## Context

A CPU profile of boot plus one teleport (dev build) showed the per-chunk work of the streamed city on the main
thread: `buildTerrainGeometry` 638 ms inclusive (`shadeTerrain` 341 ms, `computeVertexNormals` and attribute
getters about 200 ms), `mergePropInstances` via `ChunkManager.buildProps` 80 ms, plus `decodeTerrainTile`,
`decodeProps` and `decodeNav`. `ChunkManager` stages builds under a per-frame budget but always runs at least one
stage per frame, so stage 0 (terrain geometry, about 10 ms) was a frame hitch for every chunk streamed in while
driving.

## Decision

- A module worker (`engine/streaming/chunkWorker.ts`) fetches a chunk's files itself (`fetchBinary`;
  `DecompressionStream` works in workers), decodes them and builds render-ready arrays: the terrain tile, terrain
  position / normal / index arrays, merged prop arrays and the decoded `NavData` (plain data, structured-cloneable).
  Results are posted back with a transfer list, so nothing is copied.
- The pure core is `decodeChunkPayload` in `chunkDecode.ts`. Terrain arrays come from `terrainGridArrays`
  (`engine/render/terrainGrid.ts`, no three.js import so the worker stays small). Normals are accumulated straight
  from the grid with the same area-weighted formula as `computeVertexNormals`; a unit test pins them within 1e-4.
  `buildTerrainGeometry` (far terrain) reuses the same arrays.
- The glTF bytes are fetched in the worker and transferred back raw. `GLTFLoader.parseAsync` stays on the main
  thread (it creates three.js objects); Meshopt decoding already runs in its own workers.
- Terrain shading stays on the main thread because the shade callback belongs to the game layer (engine must not
  import game code). It is the remaining cost of stage 0 and a candidate for a later change (shade function
  described as data).
- `ChunkDecoder` is a pool of one or two workers (`min(2, max(1, floor(cores / 4)))`) with promise-based
  `decode`. A failed decode (fetch or parse error reported by the worker) becomes a rejection, so `ChunkManager`'s
  retry, backoff and greybox fallback work unchanged. A worker that crashes, fails to load or sends an unreadable
  reply leaves the pool and its jobs move to the other worker or run inline (no failed chunks for a missing
  worker). Where `Worker` is undefined (vitest) or creation throws, or once no worker is left, it runs the same
  `runChunkJob` inline. Job URLs are made absolute first (a worker resolves relative URLs against its script). `ChunkManagerOptions.decoder` lets tests inject it.
- The prop library (`PropSource[]`) is sent to each worker once with an `init` message.
- Vite bundles the worker from `new URL('./chunkWorker.ts', import.meta.url)`; nothing comes from a CDN.

## Consequences

- Main-thread per-chunk work drops to: build `BufferGeometry` from transferred arrays, shade, bounding sphere,
  create meshes. Decode, normals and prop merging no longer cost frame time.
- Prop sources are copied into each worker once (a few hundred KB).
- Worker startup adds a small delay before the first chunk; the loading screen already waits on chunks.
- Failures inside the worker lose the stack of the original error (only its message crosses).
