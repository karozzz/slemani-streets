# ADR-026: On foot, weapons, heat and fictional police

Status: Accepted (2026-10-03). Implements parts of M1 (on foot) and M4/M5 (combat, heat) from the GDD.

## Context

G asked for: get out of the car, guns in hand, shooting people with death animations, and "more GTA-like"
functionality. The GDD (§6.2–6.5, §14) already specifies on-foot play, carjacking, hitscan weapons, knock-downs
without gore, a five-level heat system with original icons, fictional police and no-weapon zones.

## Decision

- **Player**: Rapier kinematic character controller (`engine/physics/CharacterBody`: capsule, auto-step 0.38 m,
  snap to ground, gravity ×1.7). Drawn with the crowd's GPU-animated ped shader (one-instance `InstanceBatch`), so
  no new shader. Third-person `OrbitCamera` with an over-the-shoulder aim mode; look is sampled every rendered frame.
- **Aim pose without a new vertex buffer**: a negative gait amplitude in `iParams.z` raises one or both arms
  (`encodeGait`); WebGPU's 8-buffer limit (ADR-024) rules out another instance attribute.
- **Weapons** (`content/combat.ts`, `combat/Arsenal`, `combat/Ballistics`): pistol, SMG, shotgun, rifle; hitscan
  from the camera through a spread cone (bloom, movement), head = top 14 %, damage falloff. Effects are fixed-size
  pools that are always in the scene (no mid-fight shader compiles). Procedural gunshot audio (crack/body/tail,
  distance filtering and delay).
- **People**: civilians have health; knocked out they fall backwards (pitch animation), lie for 25 s, then sink away
  and drop cash. **Children and animals are immune** (bullets pass through, they flee; children despawn) — CLAUDE.md
  §11. No blood or gore anywhere.
- **Heat** (`systems/Heat`): witnessed crimes add points; levels 1–5 shown as pomegranate-red chevrons (never stars);
  escape by staying unseen, faster outside the search circle.
- **Police** (`systems/Police`): fictional city police on foot (teal/charcoal uniform with orange stripes — unlike
  any real force), each a character capsule; they chase, stop and shoot with line of sight, and **never fire while
  the player is in a sacred or memorial zone**.
- **No-weapon zones**: landmarks flagged noWeapons/sacred/memorial with known coordinates (Great Mosque, Amna
  Suraka); weapons holstered there with a notice.
- **Knocked out** (original wording): fade, respawn ~140 m away on foot via the fast-travel flow, heat cleared,
  10 % cash lost.
- Keys: F/E get in or out (carjack sedans and taxis; the driver flees), G fly, M map; touch gets on-foot buttons.

## Consequences

- Only two no-weapon zones have coordinates; the 144 baked mosques need a zones list from the city pipeline.
- Police are on foot only; patrol cars, roadblocks and helicopters (GDD heat levels 2–5) are follow-ups.
- Carjacking only takes sedans and taxis (the one drivable class); more vehicle classes arrive with the art pass.
