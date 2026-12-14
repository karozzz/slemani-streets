# Feature gap — open-world genre features we don't have yet

_Owner: features sweep (`claude/sweep-features`), 2026-10-11. Ordered **easiest → hardest**; implemented top-down.
Progress notes live in `docs/sweep/features.md`._

The owner named one big game in the genre as the reference for *which kinds of features* players expect. It is an
**idea reference only**: every feature below is our own design, named and styled for Slemani. No Rockstar/GTA names,
UI layouts, fonts, star rows, wording, stations, characters, vehicles, music or mission names (CLAUDE.md).

## What we already have (inventory, 2026-10-11)
| Area | Have | Where |
|---|---|---|
| Driving | Rapier raycast car, cameras, lights, skid FX, carjack, abandoned cars | `PlayerCar.ts`, `engine/physics/Vehicle.ts` |
| Traffic | lane graph, junction turns, emergency braking, 4 body types + taxi | `systems/TrafficSystem.ts` |
| On foot | skinned rig, procedural gait, crouch, jump, first person | `game/player/*` |
| Combat | fists, pistol, SMG, shotgun, rifle; armour (start 50) + regen to 50 % | `game/combat/*`, `content/combat.ts` |
| Heat | 5-level original gauge, witnesses, police **on foot** only | `systems/Heat.ts`, `systems/Police.ts` |
| Story | 8 chapters, 5 side jobs (incl. one taxi fare), checkpoints, retry, phone calls | `systems/Missions.ts`, `content/missions.ts` |
| Map | full map, **player-set waypoint**, GPS route on map + minimap, fast travel | `ui/map/*` |
| Interiors | 5 interiors (teahouse, shop, apartment, warehouse, office) | `world/Interiors.ts` |
| Accounts | local profile + Google/Postgres, backup slot, migrations | `state/Account.ts`, `server/*` |
| Audio | procedural engine, ambience, guns, UI | `engine/audio/*` |
| Creator | studio with outfits, hair, colours | `ui/onboarding/studio/*` |

So the GPS waypoint + route line candidate is **already done** (UI sweep) and is not on the list below.

## Out of scope for this session
- **Day/night** — `claude/sweep-daynight`. Weather (#15) only adds fog/rain/snow layers through hooks and leaves the
  sun, sky colours and lamps to that session.
- Vehicle models, lights and handling — vehicles sweep. Building facades and streets — world sweep. HUD and mission
  flow — UI sweep. We add small additive hooks only.

## The list (easiest → hardest)

Difficulty: **S** ≤ ½ day, **M** ≈ 1 day, **L** 2–4 days, **XL** a week or more.

### 1. Player stats screen — "My Slemani" (S)
- **What**: a page of lifetime numbers.
- **Ours**: distance walked / driven, top speed, time played, missions and side jobs finished, cash earned, highest
  heat, times knocked out, shots fired, cups of tea drunk, poem pages found. A new pause-menu tab.
- **Touches**: new `game/features/Stats.ts` (pure accumulator), `content/features.ts`, one hook in `Game.step`,
  `ui/features/StatsPage.tsx`, `ui/screens/pauseTabs.ts`. Persisted in `Progress.extras` (ADR-036).
- **Notes**: nothing culture-facing. No kill counts of people (keeps the tone; "fights won" instead).

### 2. Milestones — "Slemani Milestones" (S)
- **What**: an achievements list with unlock toasts.
- **Ours**: ~16 milestones driven by stats ("First glass of tea", "Drove 10 km", "Climbed to the Goizha viewpoint",
  "Found 5 poem pages", "Lost a level-3 heat"). Original badge glyphs (CSS/SVG), no trophy art from other games.
- **Touches**: `content/milestones.ts` (zod, predicates over stats), `game/features/Milestones.ts`, toast in
  `ui/features`, stats page section.
- **Notes**: names are i18n keys; ckb/ar drafts for G. No milestone ever rewards violence against people.

### 3. First aid, tea and body armour pickups (S–M)
- **What**: health/armour pickups in the world.
- **Ours**: **first-aid kits** at pharmacies/clinic doors (full health), **armour vests** hidden in crew turf
  (fictional), and **tea glasses** at teahouses (the GDD's "Chayak?" — +25 health, counts toward stats). Respawn
  after a few minutes. One instanced mesh per kind, gentle bob/spin, minimap dots nearby.
- **Touches**: `content/pickups.ts`, `game/features/Pickups.ts` (pure respawn/claim logic), small `heal`/`addArmor`
  on `Combat`, `world` mesh (instanced), minimap layer.
- **Notes**: no pickups inside mosques/Amna Suraka; armour only near crew turf. Red crescent/cross symbols avoided
  (protected emblems) — the kit is a green box with a white leaf.

### 4. Hidden collectibles — "Poem pages" (M)
- **What**: hidden objects spread around the city, tracked per save.
- **Ours**: 24 loose **poem pages**, each tied to a Slemani poet of the past (Nali, Salim, Kurdi, Mahwi, Sheikh Raza,
  Piramerd, Abdulla Goran, Sherko Bekas...). Picking one up shows the poet's name and one line *about* them
  (no quoted verse — copyright for 20th-century poets; and G should pick any quotes). Album page in the pause menu.
- **Touches**: `content/poemPages.ts` (positions as lat/lon, poet keys), reuses the pickup system (#3), album UI,
  stats + milestones.
- **Notes**: **no living people** (no living poets). Biographic lines are culture-facing: G review. Pages never
  placed in mosques, shrines or Amna Suraka; one at Piramerd's area / Abdulla Goran's statue area is fine.

### 5. Photo mode (M)
- **What**: pause the world, free camera, hide HUD, take a picture.
- **Ours**: "Wênegir" — orbit/pan/zoom/roll camera around the player (limited radius), FOV, simple looks (warm
  Slemani evening, black & white, faded film), frame/vignette, save PNG. Landmark "album": a photo with a landmark
  in view counts toward a milestone.
- **Touches**: `game/features/PhotoMode.ts` (camera maths pure + tested), `Game` hook to freeze sim and lend the
  camera, `ui/features/PhotoMode.tsx`, `PostFX` grade uniforms (read-only use of existing grade).
- **Notes**: no logos; the watermark is our game title only.

### 6. Random street events (M)
- **What**: small ambient encounters that pop up near the player.
- **Ours**: "Kindness on the street" — a **stranded driver** needs a hand (walk over, press F, small reward),
  a **lost wallet** to return to its owner across the block, an **uncle offering tea** (free heal, a warm line),
  a **tourist asking the way** to a landmark (set a waypoint, walk them there).
- **Touches**: `content/streetEvents.ts`, `game/features/StreetEvents.ts` (pure scheduler: cooldowns, distance,
  no events mid-mission / wanted), givers via a pooled ped or marker, prompt hook, toast.
- **Notes**: Women/men/elders as dignified characters; no children in events. Hospitality is the theme.

### 7. Phone (M)
- **What**: a handheld menu.
- **Ours**: an original rounded phone ("Mobile") with apps: **Messages** (mission texts from story contacts),
  **Contacts** (fictional story characters, call to hear their line), **Map**, **Camera** (photo mode),
  **Album** (poem pages), **Stats/Milestones**, **Jobs** (start taxi/delivery). Opens with ↑ / a HUD button.
- **Touches**: `ui/features/phone/*`, a phone flag in `featureStore`, opens existing map/settings via `gameCommands`.
- **Notes**: no real phone brand look, no real apps/messenger logos.

### 8. Repeatable taxi and delivery jobs (M)
- **What**: endless side jobs.
- **Ours**: **Taxi** — fares wave from the kerb, ask for a real place ("Bo Sara?"), pay by distance, tip for speed and
  a clean ride; **Kulicha delivery** — bakery boxes to doors before they go cold. Route via the existing GPS.
- **Touches**: `content/jobs.ts`, `game/features/Jobs.ts` (pure fare/tip maths), objective via featureStore,
  minimap target, phone app entry.
- **Notes**: fares speak Sorani destination barks (keys). Taxi livery UNVERIFIED (G).

### 9. Street races — "Checkpoint runs" (M)
- **What**: timed checkpoint races.
- **Ours**: 3 routes (Salim Street loop, Sarchnar run, Azmar Road climb) with ring checkpoints and medals
  (bronze / silver / gold), best times saved. No AI racers in v1.
- **Touches**: `content/races.ts`, `game/features/Races.ts` (pure checkpoint/time logic), ring meshes, HUD timer.
- **Notes**: route avoids the Great Mosque street and Amna Suraka.

### 10. Clothing shop and barber (M)
- **What**: change look for money.
- **Ours**: a bazaar **tailor** (outfits incl. rank u choxa) and a **barber** (hair, beard) reusing the creator studio
  panels, priced in `content`.
- **Touches**: `content/shops.ts`, `ui/features/shop/*` reusing `ui/onboarding/studio/panels.tsx`, `Game` hook to
  apply `Character` and charge cash.

### 11. Teahouse dominoes (M)
- **What**: a sit-down minigame.
- **Ours**: double-six dominoes vs an old man at the bazaar teahouse; small stake.
- **Touches**: `game/features/dominoes.ts` (pure rules + AI, heavily unit-tested), `ui/features/dominoes/*`.

### 12. Safe houses and property (M)
- **What**: owned homes that save the game; buyable property.
- **Ours**: the Sara apartment (story) becomes a safe house: sleep = save + full health + clear heat if unseen; buy a
  second flat in Sarchnar; buy small shops that pay a daily income.
- **Touches**: `content/property.ts`, `game/features/Property.ts`, interiors hook, map blips.

### 13. Vehicle garage — paint and wheels (M)
- **What**: respray / customise.
- **Ours**: an industrial-area "workshop" (Kirkuk Road side): paint colours from `vehicles.ts` liveries, wheel
  colour, respray also drops heat if unseen.
- **Touches**: `content/garage.ts`, needs a `PlayerCar.setLivery` hook from the vehicles session.

### 14. Car radio with original procedural stations (M–L)
- **What**: in-car music.
- **Ours**: 3 procedurally composed stations in Web Audio: **Goizha FM** (folk-style maqam melodies with daf),
  **Azmar Beat** (modern pop beat), **Chinar Lounge** (calm instrumental). No recitation, no real songs or singers,
  no real station names.
- **Touches**: `engine/audio/radio/*` (synth + pure pattern generators), `content/radio.ts`, in-car HUD chip.

### 15. Weather — rain, fog, snow on the mountains (L)
- Fog banks (fog density hook), rain particles + wet-road roughness, snow line on Goizha/Azmar terrain.
  Touches lighting/terrain shaders → coordinate with day/night and world sessions.

### 16. Ambient life: bird flocks, vendors, sitters (L)
- Pigeon flocks over squares (boids, instanced), corn/chestnut carts, elders on benches.

### 17. Tawla (backgammon) (L)
- Full backgammon rules + AI + board UI.

### 18. Ride as a passenger: minibus and taxi (L)
- Hail a taxi, sit in the back, skip ahead; minibus routes on arterials.

### 19. Police cars, pursuits and roadblocks (XL)
- Fictional city police cars with AI pursuit on the lane graph, roadblocks at heat 2+. Touches traffic and police.

### 20. Vehicle damage deformation (L–XL)
- Vertex offsets on impact, smoke/fire. Vehicles session's meshes.

### 21. Motorbikes and bicycles (XL)
- New vehicle physics (balance), rider animation.

### 22. Ragdoll physics (XL)
- Rapier capsule chains for falls (max 4 pooled); GDD allows "ragdoll-lite", no gore.

## Not doing (culture filter)
Strip clubs, prostitution, drugs, alcohol as a feature, gambling for real money, real brands/people/parties/forces,
anything harming children, combat in mosques/shrines/Amna Suraka, stock market tied to real companies.
