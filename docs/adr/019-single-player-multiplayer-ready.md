# ADR-019: Single-player first, multiplayer-ready architecture

Status: Accepted (2026-10-02)

## Context

This demo is single-player only (no networking backend to build or maintain). However, the architecture should not prevent multiplayer in a future version. Fixed timestep simulation + deterministic input/physics means clients can predict and sync state with minimal code changes.

## Decision

Build single-player only. Do NOT add networking, accounts, backend APIs, or any multiplayer systems. However, design the simulation (loop, physics, ECS) to be deterministic and lockstep-ready. All entity state lives in the game world; no singletons (except UI store and settings).

## Consequences

- No networking code today; code is clean and focused on gameplay.
- Future multiplayer work (if it happens) starts from a solid deterministic foundation, not a refactor.
- Input is owned by the input system, not the network; easy to add client-side prediction.
- NPCs and vehicles are fully simulated locally (no server authority); cheating is possible (this is offline single-player, so it's fine).
