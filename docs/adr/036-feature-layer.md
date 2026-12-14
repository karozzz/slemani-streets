# ADR-036: Open-world feature layer — stats, milestones, collectibles and side activities

Status: Accepted (2026-10-11).

## Context

The owner wants the genre's open-world features (stats, achievements, pickups, collectibles, photo mode, phone,
side jobs …; `docs/FEATURE_GAP.md`). They touch the player, the save, the HUD and the pause menu, which other
sessions own (`Game.ts`, `GameStore`, HUD). Each feature must ship as its own slice without rewriting those.

## Decision

- **One coordinator, `game/features/FeatureHub.ts`**, owned by `Game` (`game.features`). `Game` calls it from three
  additive hooks: `stepFeatures(dt)` once per fixed step while playing (fills one reused `FeatureWorld` object —
  mode, position, car speed, heat, knocked out, fast travel), `onMissionComplete(chapter, cash)`, and `flush()`
  before every save. New features become members of the hub, not new fields on `Game`.
- **Pure logic in small classes** (`FeatureLedger`, `TravelMeter`, `EscapeWatch`, later pickups/jobs/races …) with
  unit tests; tunables and content in `src/content/*.ts`, zod-validated.
- **Persistence in `Progress.extras`** (`FeatureSaveSchema`: `stats` record, `milestones` ids, `found`
  `<kind>:<id>` keys). Optional, so older saves load; unknown ids are kept so a newer build's data survives an
  older client. `salvageProgress` drops a damaged block whole (never cash or story); the server stores it in a
  nullable `progress.extras jsonb` column and keeps the stored block when a save omits it (like `play_seconds`).
  Distance is written at most once a minute (like play time); unlocks and finds are written at once.
- **Save replaced elsewhere** (sign-in, new game, import): `PlayerProgress.load` replaces the extras object; the hub
  compares identity and starts over from the new object, so it never writes stale data back. No extra hook needed.
- **UI state in a separate store**, `game/features/featureStore.ts` (zustand vanilla, ADR-009), written ≤ 2 Hz and
  only on change, so feature screens never re-render the HUD. Feature UI lives in `src/ui/features/**`.
- **Strings in their own i18n namespace** `features` (`public/locales/*/features.json`), loaded with `common`;
  optional — a failed fetch leaves the keys showing instead of failing the language. Keeps the shared
  `common.json` (edited by every session) almost untouched.

## Consequences

- Every feature is one folder in `game/features` + one in `ui/features` + content + a namespace section.
- The hub runs only while playing (front door excluded), so the title flyover never counts distance.
- Online accounts need `npm run db:migrate` once (adds the column; idempotent).

## Photo mode (slice)

`Loop.hold()` freezes fixed steps and the interpolation factor while frames keep drawing; `PhotoSession` gives the orbit pose to the camera only for the draw call, so leaving restores the view exactly. UI commands go through `featureCommands` (like `gameCommands`); `featureStore.photoMode` hides the HUD. Tunables: `content/photoMode.ts`.

## Street events (slice)

`StreetEventDirector` (pure, seeded) schedules one ambient encounter at a time: the first after 60 s of eligible roaming, then a 120 to 200 s cooldown; eligible = on foot, outdoors, no mission, no heat, not knocked out, not fast travelling, 300 m clear of the Great Mosque and Amna Suraka. `StreetEvents` draws the (at most two) people, the wallet and the marker and applies results through `FeatureHost` (`heal`, `addCash`) and `gameCommands.setWaypoint`; the waypoint is cleared only while it is still the object the feature set. The pure module is not named `streetEvents.ts` because that collides with `StreetEvents.ts` on case-insensitive file systems.

## Side jobs (slice)

`JobDirector` (pure, seeded) runs one repeatable job at a time, started from the phone Jobs app. Taxi: a fare (woman student, man in a suit, elder; never a child) waits 80 to 220 m away; stopped within 8 m for 1 s boards; the destination is a map place 500 to 2500 m away that is not a mosque or memorial (else a pavement point, "around the corner"); stopped within 15 m for 1 s pays base + per-km, tip up to 50 % when faster than the expected time. Delivery: three kulicha drops 250 to 900 m apart, timer = leg / pace + grace, late still pays the base. Far targets are raw points that snap to pavement once streamed in (pavement is only known for loaded chunks). A mission, heat, a knock-out or fast travel end a job; a job and a street event never overlap (`jobActive` on the world blocks events, an errand in progress blocks a job). `Jobs` draws the fare and the marker and applies results through `FeatureHost.addCash`; numbers in `content/jobs.ts`.
