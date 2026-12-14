# ADR-002: Vanilla three.js, not React Three Fiber, for the world

Status: Accepted (2026-10-02)

## Context

The game loop runs on a fixed timestep (60 Hz simulation, interpolated rendering). React is component-oriented and best suited for UI trees; R3F (React Three Fiber) wraps three.js in React patterns, making it easy to organize scenes as components but harder to control the render loop, manage pools, stream chunks, and implement fixed timesteps. The gameplay world needs direct access to the scene graph, camera, renderer, and precise frame timing.

## Decision

Use vanilla three.js with a custom Game composition root (Game.ts). React is reserved for UI overlay (menus, HUD, phone, settings). The game loop lives outside React; React reads state via store subscriptions (zustand) at ≤10 Hz. UI never owns simulation state.

## Consequences

- Full control of the render loop, frame timing, and chunk streaming without React re-render overhead.
- Must manage three.js object lifecycle (create, update, dispose) manually; no declarative JSX for 3D objects.
- Scene graph updates and component systems are pure TypeScript, not React components — steeper learning curve but tighter performance control.
- Easy to parallelize work: UI agents update React components; gameplay agents update ECS systems independently.
