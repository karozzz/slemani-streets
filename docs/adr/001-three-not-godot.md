# ADR-001: three.js, not Godot, for a web-first open world

Status: Accepted (2026-10-02)

## Context

This is an open-world browser game targeting desktop and mobile. Godot 4.7.2 (Aug 2026) is excellent and MIT-licensed, with built-in VehicleBody3D, CharacterBody3D, navigation and an editor. However, Godot's web export only targets WebGL 2 via the Compatibility renderer — no Forward+/Mobile renderer, no WebGPU, a multi-MB WASM runtime, and extra Safari/iOS risk. The editor-centric iteration loop (no Vite HMR, heavy export step) is harder for an agent to iterate on quickly.

three.js gives pure TypeScript that an agent can edit-run-screenshot in seconds. It offers WebGPU with WebGL2 fallback, small payloads, full control over OSM chunk streaming and render order, and it's the stack the previous project (Blackwater) proved. Godot serves as a reference for raw assets and algorithms only (demo projects like `3d/truck_town` for vehicle tuning, `3d/platformer` for character feel).

## Decision

Use **vanilla three.js r186** (WebGPURenderer with automatic WebGL2 fallback, TSL materials) as the rendering and game loop foundation. Godot resources (code is reference-only; raw glTF models, textures, and algorithms transfer). The official Godot demo projects and Asset Store provide greybox props and animation reference — study their vehicle and character tuning but do not copy GDScript or scenes. All gameplay, physics, and rendering in TypeScript.

## Consequences

- Tight iteration cycles for the agent; small bundle and fast mobile load times; full control over OSM streaming and performance budgets.
- Lose Godot's built-in editor for rapid prototyping of scenes and physics parameters — tune everything in code or debug overlay (lil-gui).
- Three.js has no VehicleBody3D built-in; use Rapier's raycast vehicle controller instead, tuned for arcade feel over realism.
- Extra work to replicate Godot's CharacterBody3D behavior — implement a custom KinematicCharacterController on top of Rapier.
- No GDScript / C# automation; all tuning is TypeScript + content files (zod-validated).
