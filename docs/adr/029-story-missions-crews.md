# ADR-029: Story mode, fight steps and fictional crews

Status: Accepted (2026-10-07). Implements the demo story (GDD §6.9) as "Return to Slemani" (docs/STORY.md).

## Context

G: "You start the game, choose the clothes, spawn at Sara and the game tells you to go do a mission. The game is
about crime and shooting… a really good story mode related to Kurdistan." The job runner (`systems/Missions`) only
knew talk / goto / car steps, there were no hostile NPCs besides the police, animals were immune, and saves only
hold finished mission ids.

## Decision

- **Story as data**: chapters are ordinary missions with `chapter` (and `autoStart`) in `content/missions.ts`; the
  story position is derived — the lowest unfinished chapter whose requirements are met. No new save fields, so
  the `/api` progress table is unchanged; a pure `migrateProgress` renames old ids (`welcome_home` →
  `ch1_homecoming`) on every load (idempotent, keeps unknown ids).
- **Runner stays pure**: new steps `eliminate` (crew appear within `MISSION_REACH.crewTrigger` m — inside the room
  for interior targets — done when none stand; re-requested if none could be placed) and `escape` (raise heat on
  entry, done at heat 0); `car` can spawn a particular car. Side effects leave the runner as events (`spawnCrew`,
  `clearCrew`, `setHeat`, `spawnCar`) that `Game` applies; the world adapter reports heat and crew alive.
- **Failure and retry**: being knocked out or running out of time fails the mission; the runner keeps a retry
  offer from the latest `checkpoint` step for 45 s (F / button), the player is put at its `retryAt` street spot (in a
  car for driving legs) or at the giver. No softlocks: a story chapter stays the "next" chapter after a failure.
- **Crews** (`systems/Crews`): like the police — Rapier character capsules drawn from GPU-animated instance batches
  (crew and boss looks, fictional colours) — but anchored to spawn spots on sidewalks / inside the room: they hold,
  sidestep, push forward within a leash, shoot when alerted (sight, gunfire, being hit), never fire into a no-weapon
  zone, freeze (never despawn) when the player is far. Red blips through a mutable `liveBlips` object (no React
  per frame).
- **Bullets ignore character capsules** in the world ray (`combat/Combat.worldRay`): people, police and crew are
  resolved by their analytic capsule hit tests. Before this the police capsule stopped the bullet first, so shots
  rarely registered on officers.
- **Animals** are shootable (`ANIMAL_BALANCE`); they fall on their side through a roll packed into the pitch
  channel (`encodeRoll`, values > 5 rad) — no new vertex attribute (ADR-024's buffer limit). Children stay immune.

## Consequences

- Story pacing, places and all text live in content + locales; G reviews names and Sorani/Arabic drafts.
- Mission fights are placed by hand; `tests/unit/missions.test.ts` keeps them away from the Great Mosque, Amna
  Suraka, the bazaar core and the Newroz fire. Other mosques are not runtime no-weapon zones yet (STATE.md).
