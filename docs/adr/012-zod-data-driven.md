# ADR-012: Data-driven content with zod-validated TS modules

Status: Accepted (2026-10-02)

## Context

Cars, weapons, outfits, NPC archetypes, heat levels, missions, and shop prices are all tuning data. Hardcoding these numbers into systems makes them hard to change and prone to bugs. Instead, all tuning lives in src/content/ as TypeScript objects with Zod schemas.

## Decision

All content is pure data in TypeScript modules (vehicles.ts, weapons.ts, outfits.ts, etc.). Each module has a Zod schema that validates the data structure. Bad data fails at boot in dev and in CI. Systems import content and index it by id; no magic strings.

## Consequences

- Designers (or Haiku via data specs) can tweak game feel without touching gameplay code.
- CI validation catches typos and schema violations before deploy.
- Serialization to/from JSON is straightforward; save files store only entity ids and property deltas.
- Content modules are pure data; no logic. Logic (how damage is calculated, how heat decays) stays in systems.
- Translation keys are stored in content; actual strings live in locales/*.json.
