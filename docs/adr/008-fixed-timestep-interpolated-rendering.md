# ADR-008: Fixed 60 Hz simulation, interpolated rendering

Status: Accepted (2026-10-02)

## Context

Physics engines and deterministic gameplay logic require a fixed timestep. Variable framerates (30 fps on old phones, 120 fps on high-end devices) lead to inconsistent physics and divergent simulation. Rendering frame rate can vary independently without affecting gameplay feel.

## Decision

Simulation: fixed 60 Hz (16.667 ms per tick). Physics step, ECS updates, and AI logic run at exactly 60 Hz regardless of render frame rate. Rendering: interpolate between simulation frames; render at whatever FPS the device can deliver (30, 60, 120). All positions, rotations, and animations store both current and previous frame state for lerp.

## Consequences

- Identical feel across 30 fps (old phones), 60 fps (target), and 120 fps (high-end) devices.
- Physics is stable; no jitter or accumulated errors from variable timesteps.
- Architecture is multiplayer-ready (deterministic simulation + client-side prediction).
- Must store prev/current state for all interpolated properties; rendering overhead is minimal.
- Input is sampled at render time and queued to the simulation; no input lag (input latency = render latency + ≤1 simulation frame).
