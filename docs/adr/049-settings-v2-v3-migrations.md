# ADR-049 — Settings v2/v3: quality knobs and key bindings, with a migration

**Status:** Accepted (2026-11-15, `overnight/improve`)

## Context

Settings are one zod-validated object in localStorage (`shar.settings`, `src/game/state/Settings.ts`). Overnight work
added quality overrides and rebindable keys, and the performance overlay moved behind a Debug toggle. Old saves must
keep working and not silently lose a setting the player had on.

## Decision

- **Each key is parsed on its own** (invalid or missing keys fall back to the default), so a new key never discards a
  whole save.
- **`SETTINGS_VERSION` + `migrateSettings`** run before parsing, only for a changed _meaning_ (not for added keys):
  - v1 -> v2: `showStats === true` turns `debug` on (the overlay now lives behind it).
  - v2 -> v3: `keys` starts empty (default layout).
- **v2 quality knobs** (Settings -> Display): `resolution` auto/100/85/70 %, `shadows` auto/on/off, `crowd`
  low/medium/full, `drawDistance` near/normal/far, `debug`. `auto` keeps the tier and FPS probe in charge (the
  starting tier also reads the GPU string and screen size).
- **v3 key bindings**: `keys` maps action -> key code; `sanitizeOverrides` drops unknown actions. Fixed keys (map,
  pause, phone, photo, fly, Tab, 1-4) are not rebindable; the UI warns on conflicts and reserved keys.

## Consequences

- Migrations are forward-only; a newer save read by an older client is parsed key by key and loses unknown keys.
- Every new meaning-changing setting needs a version bump and a test; added keys need only a default.
