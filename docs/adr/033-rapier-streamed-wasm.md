# ADR-033: Rapier with a streamed `.wasm` instead of the base64 "compat" build

Status: Accepted (2026-10-11, lead approval in the perf sweep).

## Context

Physics used `@dimforge/rapier3d-compat`, which inlines its WASM as base64 inside a 4.3 MB JS chunk
(1.67 MB gz). The whole string had to download, parse and be base64-decoded before `RAPIER.init()` could compile it;
base64 also compresses worse than the binary.

## Decision

- Use `@dimforge/rapier3d` 0.21.0 (same version, Apache-2.0), which imports a real `rapier_wasm3d_bg.wasm`.
- Bundle it with `vite-plugin-wasm` 3.6.0 (MIT; exact pins). Vite emits the `.wasm` as a hashed asset under
  `/assets/` (cached immutable by `vercel.json`) and instantiates it with `instantiateStreaming` when the server
  sends `application/wasm`, falling back to `instantiate(arrayBuffer)` otherwise. No CDN.
- `Physics.create()` loads Rapier with a dynamic `import()`, so the WASM is fetched while the renderer starts;
  every other module imports Rapier types only (`import type * as RAPIER`). There is no `init()` any more.
- Vitest (node) runs the same package through Vite: `test.server.deps.inline` + an alias to its `rapier.js`
  (the package only declares `module`); the plugin inlines the WASM there.
- `performance.measure('physics-init')` records the load for probes.

## Consequences

- Physics download 1.67 → 1.24 MB gz (WASM 1.19 MB gz + 52 kB gz JS bindings); total boot JS+WASM 2.22 → 1.82 MB
  transferred. Time to HUD (prod build, gzip server, SwiftShader, 640×360, `tier=low`): 20 Mbps 5.7 → 5.2 s,
  8 Mbps 7.0 → 6.7 s, unthrottled ~4.0–4.3 s either way (noise). `physics-init` 71–81 ms (after the 4.3 MB chunk
  was already parsed) → 77–100 ms including the WASM fetch and compile.
- The host must keep serving `.wasm` compressed (Vercel does; `vite preview` does not, which is why preview shows
  3 MB on the wire).
- A Rapier upgrade must keep both packages' layouts in mind: the alias points at `rapier.js` in the package root.
