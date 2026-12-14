# ADR-027: Accounts — Google login, Postgres, local fallback

Status: Accepted (2026-10-03). Amends CLAUDE.md "no accounts / backend" at G's request.
Amended by ADR-032: sign-in is optional — guests always play.

## Context

G wants players to log in with Google, create a character (name, clothes, skin, hair), and keep money, XP/levels
and finished jobs across devices. G will provide the database: their own Postgres.

## Decision

- **Server**: Vercel Node functions in `api/` with shared code in `server/` — OAuth 2.0 authorization-code flow with
  PKCE (no third-party script in the page), id-token verification against Google's JWKS (`jose`), a signed
  httpOnly session cookie (30 days), Postgres via `pg`. Endpoints: `/api/auth/config|google|callback|logout`,
  `/api/me`, `PUT /api/character`, `PUT /api/progress`. CSRF: JSON + `x-requested-with: shar` on writes.
  Schema in `db/schema.sql`, applied with `npm run db:migrate`.
- **Shared data**: `src/content/character.ts` (zod `CharacterSchema`, `ProgressSchema`, limits) is used by both the
  client and the server; it has no local imports so the server can load it directly.
- **Client** (`game/state/Account.ts`): `/api/auth/config` decides. Enabled → the player must sign in (login screen →
  Google → back with a session) → `/api/me` → creator if no character → play. Not enabled (local dev, e2e, a
  deployment without the env vars, or no `/api` at all) → a **local profile** in localStorage, same flow.
- Progress saves every 10 s when changed, right after a job is paid, and on page hide (`fetch` keepalive).
- Text-to-speech for dialogue uses the browser's voices (G's choice): Sorani → Kurdish → Persian → Arabic. Superseded for clips by ADR-035 (pre-generated Sorani clips; browser voices remain the fallback).

## Consequences

- Until G sets `DATABASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET` in Vercel and runs the
  migration, everyone plays with a local profile (no login screen).
- Progress is client-reported (single-player); the server only validates ranges. Not anti-cheat.
- No multiplayer, no payments.
