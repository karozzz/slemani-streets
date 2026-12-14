# ADR-006: Rapier physics engine

Status: Accepted (2026-10-02)

## Context

This game needs car suspension (raycast vehicle), character movement on stairs/slopes/curbs (kinematic character controller), and static city colliders (terrain, buildings, curbs). The previous project (Blackwater) used cannon-es, which is now stale (last update 2022). Three.js does not ship physics built-in.

Rapier is an active, maintained Rust physics engine compiled to WASM. It provides:

- `DynamicRayCastVehicleController` (world.createVehicleController) for cars with suspension and drift.
- `KinematicCharacterController` for player movement on uneven terrain.
- Broad-phase culling and narrow-phase collision detection.
- The `-compat` variant inlines WASM into the bundle, painless with Vite (no separate .wasm file to fetch).

## Decision

Use `@dimforge/rapier3d-compat` for all physics. Raycast vehicle for cars; kinematic character controller for the player; static/dynamic rigid bodies for interactive props and debris.

## Consequences

- Lightweight, WASM-based physics is faster than pure JS alternatives and keeps the bundle small.
- Suspension tuning and vehicle handling are Rapier-specific parameters, not Godot VehicleBody3D; study Godot's `3d/truck_town` demo for reference tuning.
- Kinematic character controller requires manual step-up, slope-sliding, and jump implementation (no automagic like Godot).
- Raycasts and queries go through Rapier's collision world — must keep colliders in sync with three.js meshes (handled by managers).
