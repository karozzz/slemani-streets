# ADR-032: The front door — title, guest-first accounts, character studio, intro

Status: Accepted (2026-10-11). Amends ADR-027 (sign-in is now optional; guests always play).

## Context

G: everything before and at the start of play must feel like a polished commercial game while staying original.
Before this, the first screen was a small sign-in card (forced when `/api` had accounts), then a sidebar creator,
then chapter 1 started without ceremony.

## Decision

- **One session state machine** in `GameStore.session`: `checking → title → (create → intro) → playing`, and
  `playing → title` (Quit to title). The Game owns the transitions (`gameCommands.continueGame / newGame /
cancelCreator / skipIntro / quitToTitle`); React only renders the state (ADR-003/009). Front-door page navigation
  (settings, credits, account, sign-in, legal) is interface state in `ui/onboarding/frontStore.ts`.
- **Cinematic camera** (`game/cinematic/FrontDoorDirector.ts`, pure shot math in `shots.ts`, tunables in
  `content/frontDoor.ts`): the title is a slow orbit over wherever the player is (Sara Square on a fresh start), so
  streaming never moves away from the player; the studio frames the real player model (body ↔ face zoom, drag to
  turn, character shifted away from the side panel, mirrored for RTL); the intro is an establishing shot followed
  by a glide that ends exactly on the live third-person camera; Continue uses the same glide. The director only
  returns poses — Game applies them after its own camera update, so gameplay cameras are untouched.
- **While not playing**, the city lives (traffic, walkers) but missions, combat and player input are frozen; play
  time only counts while playing.
- **Guest first**: the game always starts as a guest (local profile). Signing in is offered, never required.
  `resolveSession` probes `/api/auth/config` (timeout, offline-aware): no `/api` → no sign-in UI at all;
  reachable but failing → guest with a gentle notice. The sign-in button checks reachability before leaving the
  page so a dead `/api` never strands the player on an error page. Redirect results come back as `?auth=…` and
  become one notice, then the URL is cleaned.
- **First sign-in with guest progress** (`state/guestImport.ts`): `offer` when the account is empty, `conflict`
  when both have progress. One save is kept whole — saves are never mixed. The decision is remembered per account
  against a fingerprint of the guest save; the guest save in the browser is never deleted by the choice.
- **Delete account**: `DELETE /api/account` (session + CSRF header) deletes characters, progress and the user row,
  clears the cookie. Guests can erase this browser's profile. Both need a confirm step.
- **Play time and last saved** ride on progress (`playSeconds`, optional for old saves; `progress.updated_at` on
  the server, `savedAt` locally) so Continue can show chapter, play time and last saved.
- **Names** are checked against a normalised blocklist (`content/names.ts`, shared with the server, which rejects
  them with 400 `name_blocked`).
- **Legal pages**: Privacy Policy and Terms are translated in-app pages and static routes (`/privacy`, `/terms`,
  Vite multi-page inputs + Vercel rewrites) for Google's OAuth verification.
- **Design system**: `--fd-*` tokens (limestone, mountain green, sunset, night blue; flag colours only as small
  accents), `fd-` components in `styles/onboarding.css`, procedural UI sounds on the `ui` bus (`UiSfx`), keyboard
  and gamepad navigation (gamepad mapped to key events), reduced motion respected.
- **Probes** (`?probe`) skip the title and intro so existing e2e flows are unchanged; `?probe&front` turns the
  front door on for its own e2e.

## Consequences

- ADR-027's "the player must sign in when accounts are enabled" no longer holds; the login screen is gone.
- A new character always starts a new game (progress resets when the studio is confirmed, not before).
- Two new nullable columns (`users.picture`, `progress.play_seconds`): `npm run db:migrate` must be run again.
