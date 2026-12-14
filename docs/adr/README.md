# Architecture Decision Records (ADRs)

All major technical decisions for Project SHAR are documented here. Status: all Accepted as of 2026-10-02.

| ADR                                                   | Decision                                                                                                           | Status     |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------- |
| [001](./001-three-not-godot.md)                       | three.js, not Godot, for a web-first open world                                                                    | Accepted   |
| [002](./002-vanilla-three-not-r3f.md)                 | Vanilla three.js, not React Three Fiber, for the world                                                             | Accepted   |
| [003](./003-react-ui-overlay-only.md)                 | React for UI overlay only                                                                                          | Accepted   |
| [004](./004-webgpu-with-webgl2-fallback.md)           | WebGPURenderer with automatic WebGL2 fallback, TSL materials                                                       | Accepted   |
| [005](./005-miniplex-ecs.md)                          | miniplex ECS                                                                                                       | Accepted   |
| [006](./006-rapier-physics.md)                        | Rapier physics engine                                                                                              | Accepted   |
| [007](./007-three-mesh-bvh-raycasts.md)               | three-mesh-bvh for raycasts                                                                                        | Accepted   |
| [008](./008-fixed-timestep-interpolated-rendering.md) | Fixed 60 Hz simulation, interpolated rendering                                                                     | Accepted   |
| [009](./009-zustand-vanilla-bridge.md)                | zustand/vanilla bridge store                                                                                       | Accepted   |
| [010](./010-offline-baked-city.md)                    | City baked offline from OSM + DEM into streamed chunks                                                             | Accepted   |
| [011](./011-chunk-streaming-lod-rings.md)             | Chunk streaming on a 250 m grid with 3 LOD rings                                                                   | Accepted   |
| [012](./012-zod-data-driven.md)                       | Data-driven content with zod-validated TS modules                                                                  | Accepted   |
| [013](./013-modular-appearance.md)                    | Modular NPC appearance (body + outfit set + palette + accessory)                                                   | Accepted   |
| [014](./014-crowd-lod-vat.md)                         | Crowd LOD: skinned meshes near, VAT instanced mid/far                                                              | Accepted   |
| [015](./015-traffic-lane-graph.md)                    | Traffic on a lane graph derived from OSM, signals as pure function of time                                         | Accepted   |
| [016](./016-indexeddb-saves.md)                       | IndexedDB saves via idb-keyval, versioned + migrations, backup slot                                                | Accepted   |
| [017](./017-gltf-compressed.md)                       | glTF/GLB only, compressed (Meshopt + KTX2)                                                                         | Accepted   |
| [018](./018-runtime-signage.md)                       | World signage rendered from text at runtime (canvas → texture atlas)                                               | Accepted   |
| [019](./019-single-player-multiplayer-ready.md)       | Single-player first, multiplayer-ready architecture                                                                | Accepted   |
| [020](./020-sorani-default-language.md)               | Sorani (ckb) is the default language, then en, ar                                                                  | Accepted   |
| [021](./021-overture-as-osm-source.md)                | Overture Maps as OSM source in cloud builds                                                                        | Accepted   |
| 022                                                   | [Whole city, gzip, per-chunk nav, LOD tiles](022-whole-city-streaming.md)                                          |
| 023                                                   | [GPU-animated instanced crowds, animals and traffic](023-gpu-animated-crowds.md)                                   |
| 024                                                   | [WebGL2 default backend, WebGPU opt-in](024-webgl2-default-backend.md)                                             |
| 025                                                   | [Smooth frames: merged props, dynamic resolution, pause-on-map](025-smooth-frames.md)                              |
| 026                                                   | [On foot, weapons, heat and fictional police](026-on-foot-combat.md)                                               |
| 027                                                   | [Accounts: Google login, Postgres, local fallback](027-accounts-google-postgres.md)                                |
| 028                                                   | [Runtime landmark models over the baked city](028-runtime-landmark-models.md)                                      |
| 029                                                   | [Story mode, fight steps and fictional crews](029-story-missions-crews.md)                                         |
| 030                                                   | [Chunk decode in a Web Worker](030-chunk-decode-worker.md)                                                         |
| 031                                                   | [Post-processing output stage: MSAA on High, FXAA elsewhere, colour grade](031-postfx-output-stage.md)             |
| 032                                                   | [The front door: title, guest-first accounts, character studio, intro](032-front-door.md)                          |
| 033                                                   | [Rapier with a streamed `.wasm` instead of the base64 compat build](033-rapier-streamed-wasm.md)                   |
| 034                                                   | [Day and night cycle driven by shared uniforms](034-day-night-cycle.md)                                            |
| 035                                                   | [Pre-generated Sorani voice clips, browser speech as fallback](035-pregenerated-sorani-voice.md)                   |
| 036                                                   | [Open-world feature layer: stats, milestones, collectibles, side activities](036-feature-layer.md)                 |
| 037                                                   | [Hand-made landmark models, procedural ones as the fallback](037-hand-made-landmark-models.md)                     |
| 038                                                   | [Account database moves from Postgres to Cloudflare D1](038-cloudflare-d1-database.md)                             |
| 039                                                   | [Accounts API and city data on a Cloudflare Worker, site stays on Vercel](039-cloudflare-worker-api-and-city.md)   |
| 040                                                   | [Textured landmarks from photogrammetry scans](040-textured-scanned-landmarks.md)                                  | Superseded |
| 041                                                   | [Hand-modelled landmarks: distance LOD and prop clearing](041-hand-modelled-landmarks-lod-prop-clearing.md)        |
| 042                                                   | [Feature seams: modules, panels, overlays and strings found by folder](042-feature-seams.md)                       |
| 043                                                   | [Police cars live in the traffic simulation](043-police-cars.md)                                                   |
| 047                                                   | [Nav v3: one-way, roundabout and signal data baked into the lane graph](./047-nav-v3-oneway-roundabout-signals.md) | Accepted   |
| 048                                                   | [map.binz v2/v3: one-way flags and a street-name string table](./048-map-binz-v2-v3-oneway-street-names.md)        | Accepted   |
| 049                                                   | [Settings v2/v3: quality knobs and key bindings with a migration](./049-settings-v2-v3-migrations.md)              | Accepted   |
| 050                                                   | [Tier-gated street clutter and knock-over debris](./050-tier-gated-clutter-and-knock-debris.md)                    | Accepted   |
| 051                                                   | [Tree species by road context and per-cell tree LOD](./051-tree-species-and-per-cell-lod.md)                       | Accepted   |
| 052                                                   | [Living water and fountain jets on hand-made landmarks](./052-landmark-water-and-fountain-jets.md)                 | Accepted   |
| 053                                                   | [Start view warmed with parallel program builds, no waits for models](./053-parallel-program-builds.md)            | Accepted   |
