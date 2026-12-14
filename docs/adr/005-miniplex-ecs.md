# ADR-005: miniplex ECS

Status: Accepted (2026-10-02)

## Context

An open-world game has many independent entities (player, NPCs, vehicles, projectiles, pickups) with overlapping behaviors (movement, physics, collision, damage, animation). A monolithic update function becomes unmaintainable. An Entity Component System (ECS) decouples these concerns into independent systems that query entities by component type.

Miniplex is a tiny, TypeScript-friendly ECS library (~5 KB) with query-based system registration, no boilerplate, and no magic macros. It scales from a few systems to hundreds of dynamic entities without performance overhead.

## Decision

Use miniplex as the core ECS. Systems operate on queries (e.g., `world.query(Position, Velocity).forEach(...)`). Components are pure data (no methods). Systems run in order during the game loop; order is explicit in Game.ts.

## Consequences

- Clean separation of concerns: movement system doesn't know about physics; physics doesn't know about rendering.
- Reusable systems across slices: player character, NPCs, and vehicles all use the same motor/animation/input systems.
- Queries are lightweight; performance scales with entity count, not system count.
- Debugging requires reading system order in Game.ts; adding new systems is straightforward and low-risk.
