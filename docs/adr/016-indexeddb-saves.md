# ADR-016: IndexedDB saves via idb-keyval, versioned + migrations, backup slot

Status: Accepted (2026-10-02)

## Context

Players expect to save and load their progress. IndexedDB is browser persistent storage (unlike localStorage, which has a small limit). idb-keyval is a tiny wrapper that makes IndexedDB as simple as a key-value store. Versions allow save data to evolve as the game code evolves; migrations handle schema changes (e.g., new fields, renamed properties).

## Decision

SaveStore.ts uses idb-keyval to persist snapshots of GameStore. Each save has a version number. On load, migrations.ts runs any needed transforms. A backup slot preserves the previous save in case of corruption.

## Consequences

- Saves survive page reloads and browser restarts.
- Migrations allow ship without wiping saves; old saves load and upgrade automatically.
- Slot-based save/load (manual save, auto-save backup, per-mission checkpoint) via separate keyval keys.
- Save corruption is rare but possible (e.g., interrupted write); the backup slot can restore the previous state.
- Disabled save/load in incognito mode (idb-keyval will fail gracefully).
