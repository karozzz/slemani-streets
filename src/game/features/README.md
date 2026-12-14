# Feature modules (seams S0, ADR-036)

A feature is a set of new files. Nothing shared is edited: `Game.ts`, `GameStore.ts`, `FeatureHub.ts`,
`featureStore.ts`, `host.ts`, `Hud.tsx`, `App.tsx`, `content/features.ts` and `public/locales/*/common.json` belong
to the lead; ask for a line there in your sweep note (≤ 10 lines).

## Files of a feature `<id>` (lower camel case, one id everywhere)

| File                                           | Found by                   | What                                                                                                                       |
| ---------------------------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `src/game/features/modules/<id>.ts`            | `moduleRegistry.ts` (glob) | default export: a factory `() => FeatureModule` with `id: '<id>'`                                                          |
| `src/game/features/<id>*.ts`                   | imports                    | pure logic, unit-tested (no three.js, no DOM)                                                                              |
| `src/content/<id>.ts`                          | imports                    | every number, zod-validated; strings are keys                                                                              |
| `src/ui/features/<id>/panel.tsx`               | `ui/features/registry.ts`  | default export: the panel, opened by `host.openPanel('<id>')`; wrap it in `PanelFrame`                                     |
| `src/ui/features/<id>/slot.tsx`                | same                       | default export: a small HUD piece, always mounted under the heat meter; render `null` when idle                            |
| `src/ui/features/<id>/overlay.ts`              | `ui/map/overlays.ts`       | named export `overlay: MapOverlay`, drawn on the radar and the full map                                                    |
| `src/ui/features/<id>/strings/<ns>.<lng>.json` | `ui/i18n/index.ts`         | `<ns>` is `features`, `barks` or `missions`; `<lng>` is `ckb`, `en`, `ar`; same keys in all three; keys start with `<id>.` |
| `src/ui/features/<id>/<id>.css`                | imports                    | its own CSS: logical properties, 48 px targets, one column ≤ 480 px, `prefers-reduced-motion`                              |
| `tests/unit/<id>.test.ts`                      | vitest                     | the test that fails if the logic breaks                                                                                    |

## Lifecycle (`module.ts`)

`bind(host)` once the world exists → `step(dt, world)` every fixed step (never while paused) → `render(dt, x, z)`
every frame → `flush()` just before a save → `sync()` when the save is replaced (sign-in, new game) → `dispose()`.
Optional hooks: `place` / `usePlace` (B, D-pad down, the invite button), `prompt` / `interact` (F, Y, the touch action
button; `beforeCar` decides the slot), `onAction` (`'list'`: J, D-pad left), `onPhoto`, `onRecord` (every stat
change, the place to award across features), `startPoint` (Continue), `camera` (borrow the camera), `blips` (map and
radar icons, shape + colour). Hooks run in module id order; for places, prompts, actions, start points and the camera
the first module that answers wins.

## What a module may touch (`host.ts`)

Only its `ModuleHost`: the game's calls (`cash`, `spend`, `addXp`, `level`, `hour`, `setHour`, `heat`,
`clearHeatIfUnseen`, `player`, `car`, `weapons`, `sound`, `saveNow`, `zones`, `quietAt`, `setWaypoint`,
`fastTravel`, `openPanel`, `closePanel`, `notify`, plus the older `toWorld`, `pavement`, `heal`, `addCash` …) and its
own save entries. UI state a module publishes lives in its own small store or live object exported from its module
file (see `modules/searchCircle.ts`), never in `gameStore`.

## Save data

- **Stats**: the ids are already in `content/features.ts` (S0 added every id the backlog names; 52 of 64). `record`
  adds, `setStat` writes outright (baselines, bits, best times). A stat row naming a `module` hides while that module
  is absent; `shown: false` keeps bookkeeping off the stats page.
- **Found one-offs**: `markFound('<kind>:<id>')`, ≤ 40 characters; milestones can count a kind (`found: 'photo'`).
- **Slice**: declare `save: { schema, initial }` and use `host.slice()` / `host.setSlice(v)`. Saves are untrusted:
  every read-back is checked against the schema, a bad slice falls back to `initial` (logged) and the rest of the save
  is kept. All slices together are capped at `SLICES_MAX_CHARS`; `setSlice` throws past it.

## Rules every module keeps

Nothing starts, spawns or pays where `host.quietAt(x, z)` is true unless the spec says the place is made for it. No
per-frame allocation in `step` / `render`. Every string is a key in your bundle; ckb and ar are drafts for G.
