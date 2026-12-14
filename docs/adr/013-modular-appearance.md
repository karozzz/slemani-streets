# ADR-013: Modular NPC appearance (body + outfit set + palette + accessory)

Status: Accepted (2026-10-02)

## Context

Thousands of NPCs must look visually distinct with limited assets. A shared rig (skeleton + base body mesh) is skinned by different outfit meshes and material palettes. One base body + 10 outfit sets + 5 palettes per outfit + 3 accessories = tens of thousands of visual combinations from a small number of meshes.

Outfit sets include traditional Kurdish dress (rank u choxa, kras) as first-class variants, not afterthoughts.

## Decision

One humanoid rig shared by all NPCs. Each NPC: (body mesh + height/build/skin tone) + (outfit set from content) + (palette override) + (accessories). Appearance is built at NPC spawn time by AppearanceBuilder.ts, which skins the base body and outfit parts to the rig and applies material palettes.

## Consequences

- Massive visual variety from a small asset footprint.
- Kurdish dress is equal to modern casual; both are in the same outfit system.
- Material palettes (swaps colours on textures) are cheaper than separate textures for each combination.
- NPC respawning is fast; appearance is deterministic (seeded by chunk + time slot).
- Art pipeline: one base body model (rigged), one outfit set per type (modular meshes, each weighted to the rig), material palettes (swaps in shaders or texture atlases).
