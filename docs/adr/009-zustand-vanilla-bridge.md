# ADR-009: zustand/vanilla bridge store

Status: Accepted (2026-10-02)

## Context

UI (React) needs to display game state (health, ammo, heat level, cash, objective, vehicle speed). Game simulation updates at 60 Hz; React re-renders at ~60 fps (or less on mobile). Syncing every 60 Hz update to React would be wasteful (too many renders). Game state must be decoupled from React.

Zustand is a lightweight state management library. A vanilla store instance can be read from anywhere (game code, React); React subscribes via hooks and re-renders only when subscribed values change.

## Decision

Central GameStore in zustand (vanilla version, no React dependency). Game systems write snapshots (hp, armor, ammo, heat, cash, mission state, vehicle speed) at ≤10 Hz (throttled). React components subscribe to individual fields via custom hooks and re-render independently when their subscribed value changes.

## Consequences

- Decoupled simulation and UI: game runs at 60 Hz, UI updates at ≤10 Hz.
- React never blocks the game loop.
- Easy to add debug overlays and dev tools that read the store directly.
- Save/load serializes the store snapshot; migrations handle version bumps.
- Input and camera are not in the store (game-owned); only displayable state lives in zustand.
