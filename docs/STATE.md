# STATE — Project SHAR (Slemani Streets)

_Last updated: 2026-11-19 · keep ≤ 150 lines; archive old notes to `docs/history/`._

## Where we are
M0 is done. Following G's direction ("real buildings with floors and textures", "every street drivable", "landmarks exact",
"GTA-like streets", "physics", "sounds") parts of **M2 (city v1)**, **M3 (driving)** and **M7 (audio)** were pulled forward.
Next: G reviews screenshots + Sorani strings, sends reference photos of the landmarks; then M1 (on foot) and the rest of M2/M3.

## 2026-11-19 — engine from Erbil Streets (owner: "transfer the characters and improvements")
Branch `port/erbil-engine`: a three-way merge of Seganations/erbil-streets (perf/instant-start c4d25ca1, its fork
point efbe8899 = this repo on 2026-11-10) into main. Slemani's city data (`public/city`), landmarks, story, map
places, shops, photo spots and texts stay; the engine and every place-free feature come from Erbil:
- **Characters**: realistic MakeHuman cast (ADR-045) for the player and part of the crowd; Slemani's Blender bodies,
  heads, cars, weapons and props stay as the procedural fallback and the rest of the crowd.
- **Look**: world-projected PBR surfaces (ADR-044), relief (ADR-046), grime/haze/grade (ADR-045), cascaded shadows on
  High, GTAO, night floodlight on the Great Mosque (to tune on sight), tree species (ADR-051), street clutter
  (ADR-050), traffic signals and plates, police cars (ADR-043). Slemani's rain and wet streets are kept on top.
  Slemani's own photo-detail textures and textured-scan path are gone (replaced; ADR-040 superseded).
- **Speed**: parallel shader builds and no model waits (ADR-053), straight into play for a returning player,
  versioned immutable `/models` and `/textures` (`assetUrl`, now also for the Blender parts), streaming fixes.
- **Off here until they get Slemani spots** (`src/content/cityModules.ts`): food stalls, homes, races, the teahouse /
  bazaar shop / museum rooms, the car workshop, the day list. Their tests skip while off. Landmark map markers and
  arrival views (Erbil `lm()` places) are not placed for Slemani either.
- Placed for Slemani: start = Sara Square, loading facts, six bread-round bakeries (guesses snapped to the pavement),
  Friday picnics / promenade / Newroz in Azadi and Public Park.
- **Perf**: `tests/unit/frameBudget.test.ts` locks today's values as ceilings: Medium 154 draws at Sara Square (budget
  150), Low up to 257k triangles (budget 200k), mostly LOD tiles and the hand-made landmarks, which have no LOD or low
  variants yet. Next: LOD/low variants for the Slemani landmarks (the Erbil tools' `_lod`/`_low` export).
- Landmark build tools: Slemani's `export_landmark.py` / `blender_kit.py` kept (AO/weathering, parts, rigs); `pack.ts`
  takes both dump layouts. Erbil's LOD export is not merged into them yet.

## 2026-11-08 — teleport any time + free roam (owner request)
- **Fast travel (map) is never blocked**: pick any place or point on the map → Fast travel, also mid-mission and while
  wanted. A running story mission carries on from the new spot; a side job (taxi/delivery) ends; heat stays.
  Fly mode keeps its old block (`flyBlockFor`, renamed from `travelBlockFor`; store field `flyBlock`).
- **Free roam** (`settings.storyMissions`, default on): the studio's confirm step has "Free roam" next to "Start the
  story"; the pause menu (Game tab) has a "Story missions" switch. Off = no chapter auto-starts, givers offer nothing,
  no story objective/markers; switching off mid-mission abandons it (no reward). Per-chapter Skip (PR #13) stays.
- Strings `settings.storyMissions*`, `studio.confirm.freeRoam*` (ckb/ar drafts — G please review).
- Deploy: this branch carries PR #13 (bug hunt, never merged, so it wasn't live) and merges to `main` for Vercel.
  No GitHub CI exists; Vercel status isn't reachable from the cloud session (*.vercel.app blocked).
- e2e locally: the repo's Playwright wants chromium 1194, the container has 1243 → run with an `executablePath`
  override (`/opt/pw-browsers/chromium`).

Older notes (2026-10-12 bug hunt): `docs/history/2026-11-19-state.md`.

## Latest batch (2026-10-11 evening) — shipped to main in PR #8
- **Day/night** (ADR-034): clock (16/32/48 min days), sun/moon for 35.56 N, stars, night grade, lit windows, late
  shops, lamp pools + halos (Medium/High), 4 real lights on High; player headlights follow `nightLightsOn()`.
- **Streets**: junction asphalt + zebra crosswalks + stop lines (runtime overlay, bakeable), corrected lane paint
  (`docs/street-audit.md`). **Features** (ADR-036): lifetime stats + 18 Slemani Milestones (`db:migrate` needed).
- **Voice** (ADR-035): pre-generated Sorani clip playback + browser fallback, voice bus/volume; model choice pending
  with the owner (MMS has no official ckb). **Perf** (ADR-033): Rapier streamed wasm (-400 kB), fast physics step.
- **Vehicles**: in-car view, headlights/brake/reverse/indicator lamps. **Onfoot**: camera lift over cars, weapon swap.
- 1,404 unit tests (95 files); boot/onfoot/photo-spot e2e green on the previous pass.

## Shipped 2026-10-11 night — PR #9
- "Made by Outlier Devs" studio intro (Karoz · karoz.codes and Rawa · rawadara.com, equal billing); in-game phone (T); street events ("Kindness on the street");
  teahouse dominoes; photo-mode fixes; shared pause (`Game.syncPause`). 1,479 unit tests; story+map e2e 6/6.
- Pending owner: Sorani voice model + hosts; Vercel redeploy if rate-limited; `npm run db:migrate`.
  23:37 UTC: every sweep session idle, all `claude/sweep-*` merged here; hourly integration routine disabled.

## 2026-10-11 late — Grand Millennium from the owner's Blender model (ADR-037)
- `public/models/grand_millennium.glbz` (73.8k tris, 135 kB, `npm run landmark`) replaces the procedural tower (kept as fallback).

## Done
- **Scaffold & docs** — Vite 8, TS 6 strict, ESLint layer rules, Vitest, Playwright; CLAUDE.md, agents, GDD/CITY/CULTURE/CREDITS, ADR 001–021.
- **City pipeline** (`npm run city`, ~30 s with cached data):
  - Data: Overture Maps (OSM-derived, ADR-021) + Copernicus GLO-30. Slice A = 35.539–35.575 N, 45.415–45.455 E, 272 chunks.
  - Terrain: DSM → bare-ground (opening + blur), 65×65/chunk, ground classes by scanline fill; far terrain 50 km.
  - Roads: width table, 8 m strips draped on terrain, `_ROAD` attribute → lane-marking shader; raised sidewalks + curbs
    (trimmed at junctions); 4,884 vehicle spawns in the right-hand lane.
  - Buildings: 24,658 real footprints + 3,779 procedural infill (frontage gaps only, never over real data); `_FACADE`
    attribute (base, style, seed, roof) → procedural facades: floors, window bays, arches, AC units, shopfronts with
    shutters and sign boards, stone/brick courses, parapets. 11 facade styles in `src/content/facades.ts`.
  - Landmarks (`09-landmarks.ts`, on real footprints): Great Mosque (brick, 2 domes, 2 minarets), 44 neighbourhood
    mosques (dome + minaret), Saray (arcade, arched windows), Sulaimani Museum, Amna Suraka (red brick, T-55 + MiG-21 in
    the courtyard — exterior only, memorial rules apply), stadium stands + floodlights, Kurdistan flag (21-ray sun) in
    Azadi Park, Family Mall.
  - Props: 7,344 street lamps, 13,814 trees, ~40k rooftop water tanks — compact per-chunk instance files + `props.glb`.
  - Validation: budgets, attribution, landmark table → `docs/city-validation.md`.
- **Runtime**: WebGPU w/ WebGL2 fallback, quality tiers + FPS probe, sun shadows (2048 High / 1024 Medium / off Low),
  chunk streaming, Rapier terrain + building-wall + sidewalk/curb colliders streamed around the car, slice boundary walls.
- **Driving**: Rapier raycast vehicle (torque curve, 5-speed auto, FWD, handbrake drift, drag, downforce, anti-flip),
  Saray Sedan 4.55 × 1.78 m (fits 3.0–3.5 m lanes); 0–100 ≈ 9 s, top 183 km/h, 100–0 ≈ 60 m (unit-tested). Chase / far /
  bonnet cameras with wall avoidance, keyboard + touch controls, speedometer, reset to nearest road, drive ↔ fly (F).
- **Audio** (procedural Web Audio, no files): engine synth from rpm/throttle/load, horn, tyre skid, road rumble,
  impacts, gear shifts; city ambience (traffic bed, distant horns, crowd near the bazaar, birds, wind). Mute button.
- **UI**: ckb (default) / en / ar with RTL, HUD, loading/error screens, attribution.

## Numbers (this cloud container renders on CPU via SwiftShader — FPS is NOT representative)
- City data unchanged (baked, ~85 MB gz streamed). Unit tests: 525 passing. e2e: see the last run below.
- Real-device FPS (desktop High / mobile Medium) still unmeasured — new facade/terrain shaders cost more per pixel.

## Known issues / next steps
- **WebGPU path unverified on a real GPU** (headless Chromium here has no GPU; all runs use the WebGL2 fallback).
- Landmark dimensions/colours are mostly GUESSES (no photos reachable from this environment) — see
  `docs/landmarks-brief.md` → "Implementation status". **G: send reference photos** of the landmarks, the taxi livery and
  curb paint; corrections go into `09-landmarks.ts` / `facades.ts`, never hand-edited baked data.
- OSM endpoints blocked here → no Overpass/osmium fetcher yet (ADR-021).
- No-weapon zones only where landmarks have coordinates (Great Mosque, Amna Suraka): bake all mosques/shrines as
  zones in the pipeline. Police on foot only (cars/roadblocks next). Carjack = sedans/taxis only.
- Junctions are overlapping ribbons (no junction polygons, no crossings/stop lines yet); bridges follow terrain.
- Story chapters 3–8 not yet played end to end in a browser (unit-tested only); no police cars / safe houses yet.
- Grand Millennium entrance heading (139°) unverified; street details (curb paint, pavers, fences) are reconstructions — need photos.
- Chunk decode staged on the main thread (worker next); far-terrain mesh 401² (~320k tris) could be coarser; no night lighting.
- Car is a procedural low-poly sedan; hero GLB cars come with the art pass (M9).
- **Live: https://gtasuli.vercel.app** (Vercel Git import from `main`, set up by G). Renderer defaults to
  WebGL2; WebGPU is opt-in via `?renderer=webgpu` until the crowd vertex-buffer and vertex-format issues are fixed (ADR-024). Not yet checked from the cloud session,
  whose network policy blocks *.vercel.app; real-GPU FPS on the live site is still unmeasured.
  `vercel.json` is ready for a Vercel **Git import** (framework vite, `npm ci`, `npm run build`, output `dist`).
  The baked city (~13.7k files, ~85 MB) is committed under `public/city`, so Vercel does not run the pipeline.
  Use the Git import, not `vercel deploy` from a laptop: CLI uploads are capped at 15,000 source files.

## Pending G reviews
- [ ] **Story** `docs/STORY.md`: names (Black Snakes, Tofan, Aunt Gulzar), all ckb/ar lines, Newroz in Azadi Park?,
  depot warehouse door ~100 m from a small mosque (fight is in the underground room).
- [ ] **Photos please**: Grand Millennium (plan, crown), curb paint, sidewalk pavers, median fences, compound walls.
- [ ] **Set up accounts**: D1 `gtasuli` created + migrated, Cloudflare/session env vars in Vercel (ADR-038). Left:
  Google OAuth client (redirect `https://gtasuli.vercel.app/api/auth/callback`) → Vercel, redeploy.
- [ ] Mission story + names (`mission.*`, `npc.*`, `interior.*`, `creator.*` in ckb/ar — drafts), giver outfits,
  door positions of the 5 interiors (`content/interiors.ts`, guessed headings).
- [ ] Combat wording (ckb/ar drafts): weapon names, "knocked out", heat, prompts — `public/locales/*/common.json`
  (`weapon.*`, `hud.*`, `prompt.*`, `touch.*`); police uniform colours (`POLICE_LOOK`); is shooting adults OK as
  shipped, or should a "reduced violence" setting be default (GDD §6.4)?
- [ ] Map place names (`place.*` keys in ckb/ar/en; neutral "Tower District" / "Amusement Park" instead of business
  names) and the new `map.*` strings; screenshots `docs/screenshots/latest/*-map.png`, `*-fast-travel.png`.
- [ ] Screenshots in `docs/screenshots/latest/` (driving, landmarks) — does it read as Slemani?
- [ ] Kurdish text review: draft strings in `docs/CULTURE.md` → "Kurdish text review".
- [ ] Landmark GUESS list in `docs/landmarks-brief.md` (dome colours, minaret heights, Saray layout, flag mast height).
- [ ] Amna Suraka position (validation CHECK row) and Palace Hotel location.
- [ ] Taxi livery (currently white + yellow roof sign, UNVERIFIED), curb paint, Appendix C questions.
