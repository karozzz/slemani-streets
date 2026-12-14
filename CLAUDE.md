# Project SHAR: Slemani Streets

**TL;DR:** Browser-based 3D open-world action game set in a faithful, stylized recreation of Sulaymaniyah (Slemani), Kurdistan. Walk, drive, shoot in a dense ~3×3 km downtown slice with real street layout, mountains on the skyline, crowds in Kurdish and modern dress, a heat/police system, a handful of missions, and enough culture that a player from Slemani says "that's home." Deployed on Vercel as a PWA.

**Stack:** Vite + TypeScript (strict) + vanilla three.js r186 (WebGPURenderer w/ automatic WebGL2 fallback, TSL materials) + Rapier (@dimforge/rapier3d-compat) for vehicles, character controller and colliders + three-mesh-bvh for raycasts + miniplex ECS + React (UI overlay only) + zustand/vanilla + i18next.

---

## Session protocol

Read `docs/STATE.md` at the start of every session. It names the current milestone, what's done / next / blocked, bugs, performance numbers, pending G reviews. This keeps context cheap and state synchronized.

After each vertical slice or milestone:
- Run `npm run typecheck && npm run lint && npm test && npm run e2e`.
- Update `docs/STATE.md` with: what got done, what's blocked, FPS numbers (desktop High / mobile Medium), bundle size, city data streamed, pending culture review checklist. Keep it ≤ 150 lines total.
- Archive old notes to `docs/history/` every few milestones.

Architecture and physics feel live in Opus's hands; normal feature implementation slices go to `implementer` (Sonnet); mechanical work (i18n keys, content entries, assets.json, docs, lint fixes) go to `chore` (Haiku); screenshot/FPS runs to `verifier` (Haiku). Escalate only after two failed attempts on the same slice.

---

## Do

- Read `docs/STATE.md` at session start; update it at the end (done / next / bugs / perf numbers / pending G reviews). Keep it short.
- Route work by model (§3): Opus designs & judges; `implementer` (Sonnet) builds slices; `chore` (Haiku) does mechanical edits; `verifier` (Haiku) runs probes. Escalate after two failed attempts.
- Small vertical slices. After each: `npm run typecheck && npm run lint && npm test && npm run e2e`.
- After visual changes, take Playwright screenshots (desktop 1920×1080 and mobile landscape 915×412) **at named landmark photo spots** and look at them before saying it's done.
- Keep systems pure where possible; unit-test math: projection, road widths/offsets, lane graph connectivity, signal timing, vehicle helpers, ballistics, damage, heat transitions, outfit distribution, economy, save migrations.
- Every tunable number in `src/content/` or `balance.ts`, zod-validated. Every user-visible string is a translation key — **including world signs and barks**.
- Run `tools/city` validation after any pipeline change; never hand-edit baked files.
- Handle loading & errors: progress screen with chunk counts, failed-asset fallback to greybox, renderer-unsupported screen, context-loss recovery, corrupted-save recovery (backup slot), chunk-load retry.
- Keep `docs/CREDITS.md` updated with every third-party asset + license the moment it's added.
- Write an ADR for every non-trivial architectural decision.
- Profile before optimizing (stats-gl, `renderer.info`, chunk debug overlay).
- Follow §11 culture rules; ask G to review culture-facing work.

## Don't

- Don't use Rockstar/GTA names, logos, fonts, UI layouts, star icons, wording, radio stations, characters, vehicles or music. Original IP only.
- Don't depict real political parties, security forces, militias, living people, or real business logos. Don't make mosques, shrines or Amna Suraka combat spaces. Never use Halabja/Anfal as gameplay.
- Don't damage children or the Kurdistan flag; no gore; no sexual content.
- Don't call Overpass/OSM/DEM services from the browser; don't commit raw `data/`.
- Don't put game state in React state or re-render React every frame.
- Don't add multiplayer or monetization. Accounts are the one exception (G, 2026-10-03, ADR-027; ADR-038): Google login + Cloudflare D1 through the `/api` Vercel functions only — no other backend services, and the game must keep working with a local profile when `/api` isn't configured.
- Don't use `any`, `// TODO`, placeholder functions, or commented-out code.
- Don't ship uncompressed GLBs/PNGs. Don't exceed §13 budgets without flagging it.
- Don't rewrite working systems during a feature milestone — log refactors in `STATE.md`.
- Don't use CDN/importmap — everything bundled by Vite.
- Don't commit API keys; don't call 3D generators from the browser.
- Don't load huge generated files into the context window (§3).
- Don't copy code from repos without a license file (e.g. donmutti/gta) — reference ideas only.

---

## Must (culture rules)

- Represent Slemani warmly and accurately: hospitality (NPCs offer tea), humour, poets, teahouses, Newroz, mountains.
- Kurdistan flag: correct design — red / white / green horizontal stripes with a **golden 21-ray sun** centred; used respectfully (on masts, buildings, balconies, Newroz). Never shot at, burned, destroyed, mocked, or used as a damageable prop (flag meshes have no damage response; bullets pass through cloth).
- Mosques, shrines (Great Mosque, Kak Ahmad shrine), and **Amna Suraka** = **no-weapon / no-heat zones**. Amna Suraka is a memorial to victims of the Ba'ath regime: no missions, no combat, an in-world info plaque (keys, translated), respectful ambience.
- Women NPCs are dignified, active characters (shopkeepers, students, professionals, families). No sexualized content anywhere.
- Children never take damage and are never targets; vehicles brake hard for them; they flee and despawn.
- Credits screen: OpenStreetMap contributors (ODbL), Copernicus DEM attribution, Kenney, Quaternius, Poly Haven, ambientCG, all CC-BY authors.

## Must not (culture rules)

- No real political parties, logos, leaders, militias, tribes or families; **no real Peshmerga, Asayish or KRG police** as enemies or depicted forces — use clearly fictional city police and fictional crews.
- No real living people (no celebrity cameos, no real singers' voices/likeness).
- **Halabja (1988 chemical attack) and the Anfal campaign are never gameplay** — not mentioned as mission material. (Context for the team: these are national tragedies; Halabja is ~1.5 h from Slemani.)
- No desecration of the Qur'an, mosques, shrines, graves; no religious recitation mixed into music.
- No ethnic/sectarian jokes or slurs in barks (Kurdish, Arab, Turkmen, Christian, Yazidi, Kakai or any group). Insults stay mild and about driving.
- No real business names/logos (malls/hotels appear as landmarks with generic or neutral in-game names where needed — e.g. "Millennium-style tower" gets a neutral name key; G decides names).
- No Rockstar/GTA names, UI, fonts, star icon row, "WASTED"/"BUSTED" wording, radio names, characters or music.
- Alcohol/bars: Slemani has them; keep them as background signage at most, not featured.

---

## Model routing

| Work | Model | How |
|---|---|---|
| Architecture, ADRs, milestone planning, physics/vehicle feel, shaders/TSL, streaming & perf design, hard bugs, final review of a milestone | **Opus** (lead session) | default model of the main session |
| Normal feature implementation inside an agreed design (a system, a screen, a factory, a pipeline step), writing tests | **Sonnet** | `implementer` subagent |
| Mechanical work: i18n key extraction & JSON scaffolding, content-file entries from a spec, renaming, lint/format fixes, `assets.json` / `docs/assets.md` updates, writing Playwright scripts from a template, summarizing logs, searching the repo | **Haiku** | `chore` subagent |
| Screenshot/FPS verification runs and reporting numbers | **Haiku** | `verifier` subagent (reports, never fixes) |
| Research (OSM tag questions, license checks) | **Sonnet** | `researcher` subagent |

---

## Commands

```bash
npm run dev              # dev server + HMR
npm run build            # production bundle
npm run typecheck        # strict TypeScript check
npm run lint             # ESLint + Prettier
npm test                 # vitest (unit tests)
npm run e2e              # Playwright (desktop + mobile)
npm run probe:fps        # FPS probe on target devices
npm run city             # run tools/city pipeline
npm run city:validate    # validate baked city data
```

---

## Context hygiene

Never read into context:
- `public/city/**` — baked city output is generated/committed separately; use `tools/city` validation reports instead.
- `data/**` — raw input files (PBF, DEM, MS footprints) — gitignored and dev-only; never load into context.
- `node_modules/` — use `npm list <pkg>` or package.json instead.
- `dist/` — built output; refer to `npm run build` logs instead.

---

## Cloud build environment

In the cloud build environment, OSM endpoints (Overpass, Geofabrik, download.geofabrik.de, api.openstreetmap.org, extract.bbbike.org) are blocked by network policy. The pipeline fetches OSM-derived data from **Overture Maps** (AWS open data, `overturemaps-us-west-2` bucket) via HTTP range requests (hyparquet), which is reachable. See ADR-021 for details. Copernicus DEM is also available via AWS open data (`copernicus-dem-30m` bucket, `--no-sign-request`).
