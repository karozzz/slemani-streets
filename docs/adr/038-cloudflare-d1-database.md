# ADR-038: Account database moves from Postgres to Cloudflare D1

Status: Accepted (2026-11-09). Amends ADR-027 (database only; sign-in, sessions and the local fallback are unchanged).

## Context

G wants the account data on their Cloudflare account. Cloudflare's database is D1 (SQLite), not Postgres, and the
`/api` functions must stay on Vercel (ADR-027).

## Decision

- `server/pool.ts` `createD1` sends each statement to the D1 HTTP API (`/accounts/{id}/d1/database/{id}/query`) with
  an API token that only has D1 Edit. No driver dependency; `pg` and `pg-mem` are removed.
- `db/schema.sql` is SQLite: text ids (`lower(hex(randomblob(16)))`), JSON stored as text, ISO 8601 UTC timestamps.
  Queries use `?1`-style params. D1 enforces foreign keys, so account deletion still cascades in one statement.
- Env: `CLOUDFLARE_ACCOUNT_ID`, `D1_DATABASE_ID`, `CLOUDFLARE_API_TOKEN` replace `DATABASE_URL`.
- Tests run the same schema and queries on `node:sqlite` in memory (the engine D1 uses).

## Consequences

- Each query is an HTTPS round trip to Cloudflare (~50–150 ms); a request makes 1–3 queries. Fine for login and
  periodic saves. If it ever matters, move `/api` to a Worker with a native D1 binding.
- Existing user ids change format (uuid → 32 hex chars); there were no production users when this landed.
