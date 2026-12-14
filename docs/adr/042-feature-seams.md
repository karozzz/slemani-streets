# ADR-042 — Feature seams: modules, panels, overlays and strings found by folder

**Status:** accepted (2026-11-13)

## Context

The gameplay backlog (`docs/GAMEPLAY_BACKLOG.md` §6) runs eight lanes in parallel. Every one of its 25 specs wanted a
line in `Game.ts`, `FeatureHub.ts`, the stores, `Hud.tsx`, `App.tsx`, `content/features.ts` and the locale files,
so the lanes would have edited the same files all the time. ADR-036's feature layer was hand-wired: each feature was
a field of the hub and a line in `Game`.

## Decision

- **Discovery by folder** with Vite's `import.meta.glob`: `src/game/features/modules/<id>.ts` (a `FeatureModule`
  factory), `src/ui/features/<id>/{panel.tsx,slot.tsx,overlay.ts}` and `src/ui/features/<id>/strings/<ns>.<lng>.json`
  (lazy: only the language in use is fetched; `features`, `barks`, `missions`). Conventions:
  `src/game/features/README.md`. Existing features are not rewritten.
- **One door per module**: `ModuleHost` = the game's calls (`GameHost`, implemented once in `Game`) plus the module's
  stats, found keys and an optional save slice. Narrow views (`FeatureCar`, `FeatureArsenal`, `FeatureSound`) are
  `Pick`s defined in the owning lane's folder, so a lane widens them without touching `host.ts` or `Game.ts`.
- **Game asks the hub** for the F prompt (two slots: before and after the car), B / D-pad down places, J / D-pad
  left, saved photos, the Continue start point, the camera and map blips. The pad sends the feature keys, so one
  keyboard listener serves both.
- **Save slices** are checked against each module's zod schema on every read-back; a bad slice falls back to its
  initial value and the rest of the save is kept. All slices together are capped (`SLICES_MAX_CHARS`) and `setSlice`
  refuses past it, so one module can never make the whole extras block fail validation.
- **Stats** for every spec are declared at once; a row names its module and hides while the module is absent.

## Consequences

After S0 only the lead edits the shared files; a lane asks for a wiring line in its sweep note. Hook order is module
id order, and the first answer wins for exclusive hooks (place, prompt, action, start point, camera): two modules
offering a place at the same spot is a content bug to settle in review, not at run time.
