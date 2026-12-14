# ADR-014: Crowd LOD: skinned meshes near, vertex-animation-texture (VAT) instanced mid/far

Status: Accepted (2026-10-02)

## Context

Hundreds of visible NPCs are required for a lively city. Full skinned meshes for all of them would be prohibitive (thousands of bones per frame). Vertex animation textures (VAT) are a pre-recorded animation format: bones → vertex positions encoded in a texture, sampled by a simple shader per frame. VAT NPCs are instanced (many identical animations, one draw call).

## Decision

LOD by distance:

- 0–25 m: full skinned mesh with IK (High tier only).
- 25–80 m: skinned, reduced bones/mesh, animation updates at 15 Hz.
- 80–200 m: VAT instanced, walk/idle/sit loops per outfit.
- > 200 m: none (or a few dots in plazas).

VatCrowd.ts manages instanced VAT meshes; AnimationLibrary retargets clips to the shared rig; AnimGraph handles state machine blending.

## Consequences

- Hundreds of visible pedestrians on mobile without melting the budget.
- Offline VAT baking from animation clips (separate tool: bake-vat.ts).
- VAT is more memory-efficient than bone matrices but limited to pre-recorded animations (can't do procedural motion).
- Near peds look great; far peds are stylized and simple, keeping the art style consistent.
