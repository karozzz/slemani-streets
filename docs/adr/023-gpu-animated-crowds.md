# ADR-023: GPU-animated instanced crowds, animals and traffic

Status: Accepted (2026-10-02) — implements the intent of ADR-013/014 without skinned meshes for now.

## Context

G asked for a city "full of life": NPCs in Kurdish and modern clothes, traffic, cats and dogs. Skinned meshes with
an animation library (Quaternius UAL) are not available (asset hosts are blocked in the build environment), and
hundreds of skinned characters would blow the mobile budget anyway.

## Decision

- Characters, animals and traffic vehicles are procedural low-poly meshes (`src/game/factories/`) with per-vertex
  `part` (colour slot) and `rig` (limb id + pivot) attributes.
- Each kind is one `InstancedBufferGeometry` (`engine/render/InstanceBatch`) with per-instance transform, gait
  (scale, phase, amplitude, pitch) and 8 packed colours; the TSL crowd material swings limbs about their pivots,
  bobs the body, wags tails, then applies scale/pitch/yaw/position — one draw call per outfit/animal/vehicle model.
  (three's instancing node runs before `positionNode`, so instancing is done manually in the shader.)
- Behaviour on the CPU: `WalkerCrowd` (walk paths, hopping between nearby path ends = street crossings, idle groups,
  dodging approaching cars), `TrafficSystem` (lane graph, right-hand lanes, car following, stopping for people and
  the player, honking, kinematic Rapier bodies so the player can crash into traffic).
- Outfit palettes and district mixes are data (`content/pedestrians.ts`, `content/traffic.ts`) for G to tune.

## Consequences

- No skeletal animation: gestures, sitting, tea drinking etc. need either more procedural limb states or the
  skinned near-LOD planned in ADR-014 once licensed animation assets can be downloaded.
- Children and animals are never harmed: walkers always dodge; there is no pedestrian damage model.
