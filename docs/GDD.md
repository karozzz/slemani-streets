# Game Design Document — Slemani Streets (working title)

**Status: living document, source handoff.md §6**

---

## 6.1 Pillars

1. **"I know this street."** Real layout, real landmarks, real skyline, Sorani signs, the right cars, the right crowds.
2. **Smooth.** 60 fps, instant controls, no hitching while streaming, great car feel.
3. **Classic open-world sandbox loop:** walk → take a car → drive → cause trouble → heat → escape → mission → reward.
4. **Respectful.** Culture is celebrated, never mocked. Violence is sandbox action against fictional factions; sacred and memorial places are off-limits for combat (§11).

---

## 6.2 Player character

- Fictional protagonist (name chosen by G; e.g. a young man returning to Slemani). Customizable outfit later: modern (jeans/jacket/tracksuit) or traditional rank u choxa for Newroz.
- On foot: walk, jog, sprint (stamina), jump, crouch, vault low walls/curbs (auto step-up via KCC), climb short ledges (optional), swim not required (no big water in Downtown; Hawari Shar lake in later slice).
- Health + armor; regenerate health to 50 % when out of combat; tea from a vendor heals (a small, cultural, satisfying mechanic — "Chayak?").
- Phone (UI screen): map, GPS waypoint, missions, contacts (fictional), settings, camera/photo mode.

---

## 6.3 Vehicles

| Class | Regional reference (no real brands/logos) | Role |
|---|---|---|
| Big SUV | full-size body-on-frame 4×4 (very common in Slemani) | tough, heavy, status car |
| Pickup | mid-size double-cab pickup | farmer/vendor/gang, bed carries props (watermelons!) |
| Compact sedan | small Japanese/Korean sedan | the most common car, taxi base |
| Hatchback | small hatch | young drivers |
| Midsize sedan | Korean midsize | everyday |
| Chinese crossover/EV | new compact SUV | modern, increasingly common |
| Minibus | ~20-seat coaster-style bus | public transport, stops on arterials |
| Taxi | compact sedan with **taxi livery — G to confirm the real Slemani taxi colour** (store as data in `vehicles.ts` liveries) | taxi side-job |
| Police car | fictional "City Traffic/Police" livery (original design, not real KRG police markings) | heat response |
| Motorbike/scooter | small 125cc | optional, M10+ |

- All vehicle names fictional (e.g. "Azmar 4x4", "Saray Sedan", "Goyzha Pickup") — keys in `vehicles.ts`.
- Plates: Kurdistan-style layout (governorate code **21** = Sulaymaniyah) with **random fictional numbers**; private white, taxi plate colour per G's confirmation. Plate text rendered via SignTextureFactory.
- Handling: Rapier raycast vehicle — 4 wheel rays, suspension, friction slip, engine torque curve, auto gears, handbrake drift, downforce at speed, steering speed-sensitivity, arcade assists (anti-flip, auto-straighten, air control). Tune for *fun first*, realism second.
- Damage: deformation via vertex offsets on impact (cheap), detachable bumper/doors (later), smoke at low hp, fire then explosion at 0.
- Enter/exit: nearest-door detection, open-door anim, carjack NPC driver (pulled out, flees, raises heat), passenger seat for missions.
- Cameras: chase cam with speed-based FOV and lag, bonnet cam, look-back, cinematic cam (optional), smart collision with buildings (bvh).
- Radio: 3 fictional stations (§10.4). Off by default on foot.
- Car traffic drives on the **right**.

---

## 6.4 Weapons & combat

| Weapon (fictional name key) | Type | Notes |
|---|---|---|
| Fists | melee | 3-hit combo, knockdown |
| Bat / stick | melee | |
| Kard (dagger) | melee | traditional-style dagger prop |
| Pistol | hitscan | starter, accurate |
| SMG | hitscan | spray, drive-by capable |
| Shotgun | hitscan pellets | close range, knockback |
| Rifle | hitscan | mid/long range |
| Grenade / molotov | thrown projectile | arc preview, explosion physics impulse |

- Aiming: hold aim → over-shoulder camera, soft lock-on (more aim assist on touch/gamepad), free aim on mouse. Crosshair spread from movement + recoil. Headshots ×2.
- Hit feedback: tracers, muzzle flash (pooled point light only for the player, sprite for others), impact decals (instanced, ring buffer), sparks/dust by surface, hit marker, damage direction indicator, light screen shake.
- NPC death/knockdown: animation-based falls + simple physics ragdoll-lite (Rapier capsules chain, max 4 active, pooled). No gore, no dismemberment, no blood pools — a small decal at most, toggle in settings ("Reduced violence": NPCs are knocked down and crawl away).
- Weapon wheel (hold Tab / long-press / LB). Ammo pickups and fictional gun shop in a later milestone (or dropped by gang members).
- Drive-by from passenger/driver with SMG/pistol (aim left/right).
- **No-weapon zones**: mosques, shrines, Amna Suraka, schools, hospitals, the Public Park statue area → weapons auto-holster, fire button disabled, a polite prompt explains (§11).

---

## 6.5 Heat (wanted) system — "Germî" (heat), never stars copied 1:1 from GTA styling

- 5 levels, displayed with an **original icon** (e.g. a pulsing pomegranate-red siren chevron, or flames) — not GTA's star row.
- Crimes produce heat only if **witnessed** (NPCs with line-of-sight or police) → witness calls after a delay; killing witnesses doesn't reset (avoid exploit loops).
- L1 one patrol car; L2 more cars + roadblocks on arterials; L3 aggressive pursuit, PIT manoeuvres; L4 SWAT-style van; L5 helicopter (spotlight at night) — all **fictional city police**, original uniforms/livery.
- Escape: break line of sight, leave the search circle (shown on minimap), hide in alleys/parking garages, change car unseen, or "lay low" in a safe house.
- Arrested / knocked-out screens use **original terms and art** (the `chore` agent drafts Sorani options, G picks the final words — Appendix C). Respawn at hospital / police station with cash penalty.

---

## 6.6 Factions (fictional only)

- 2–3 fictional street gangs/crime crews with original names, colours and symbols, each with turf in a different part of the slice (e.g. old bazaar backstreets, the industrial/garage area toward Kirkuk Road, the new-tower district). **No resemblance to real parties, families, tribes, militias or security forces.**
- Fictional city police (traffic + patrol).
- Civilians: everyone else.

---

## 6.7 Pedestrians & life

- Density by district and time (`districts.ts` + `events.ts`): bazaar and Salim St evenings are packed; residential quiet at noon in summer; mountain viewpoints busy at sunset/Fridays.
- Archetypes: shopkeeper, bazaar porter with cart, tea seller, corn/chestnut vendor, juice shop worker, student (backpack), office worker, elder in rank u choxa with tasbih (prayer beads), women in modern dress, women in hijab/abaya, women in kras for events, kids near parks (non-targetable — **children never take damage; they flee and despawn**), taxi drivers leaning on cars, traffic police at a few junctions (fictional), joggers in Azadi Park, picnicking families in parks.
- Behaviours: walk navmesh between POIs, wait at crossings (they do jaywalk sometimes — it's Slemani), sit on benches, chat in pairs (bark exchange), queue at vendors, enter/exit shops (fade at door), take photos at viewpoints, react to gunfire (duck/flee/scream), react to near-miss cars (shout + gesture), call police, pick up dropped cash.
- Barks in Sorani (voiced later; text-bubbles + VO hooks now): greetings, insults for bad driving (mild, non-religious, non-ethnic), vendor calls, panic.

---

## 6.8 Activities (demo)

- **Taxi job** — pick up fares, drive to destination via GPS, tips for speed/no damage. Fares say real Slemani destinations ("Bo Sara?", "Bo Bazaar"). Teaches the map.
- **Delivery** — bazaar shop runs (deliver kulicha boxes before Eid, deliver a carpet, etc.).
- **Street race** — up **Azmar Road hill climb** (M11) / downtown checkpoints (M8).
- **Tea break** — sit at a teahouse to save/heal/skip time; dominoes mini-game (later).
- **Photo spots** — landmark photo collection in phone camera ("Slemani album") — gamified sightseeing.
- **Hidden collectibles** — e.g. 30 hidden **klash** shoe pairs or pomegranates around the city.
- **Random events** — wedding convoy honking with a decorated car and halparke at a junction, watermelon truck spilling, fruit cart chase, snow-day snowball kids at the mountain foot (seasonal).

---

## 6.9 Missions (demo chapter "Welcome Home" — 5–6 missions; text keys only, G approves story)

1. **Arrival** — tutorial: walk from Sara Square through the bazaar to Chaikhana-y Sha'b, meet a contact over tea, learn controls. (No weapons in bazaar core.)
2. **Wheels** — get a car (borrow a cousin's pickup), drive Salim Street → Public Park → Azadi Park; GPS, traffic rules, a gentle chase by a rival.
3. **The Delivery** — move a package from the bazaar's back alleys to a garage; rival crew ambush → first gunfight (pistol) in a fictional garage compound.
4. **Heat** — a deal goes wrong; reach L3 heat, escape through the old town lanes, switch cars.
5. **Tower** — infiltrate a fictional construction site next to the tower district; rooftop/scaffold gunfight with SMG; skyline view of the Grand Millennium.
6. **Newroz Night** (finale/event) — the city celebrates; bonfires on the slopes; protect the celebration from the rival crew's sabotage (fictional), ending on a peaceful govend dance cut-scene with fireworks. **Combat never happens inside the dance/celebration area itself** — the fight is in the approach streets.

---

## 6.10 World time & weather

- 24-minute day by default (data). Sun/moon from real latitude (35.56 N) — correct sun angles.
- Seasons as presets: **Spring** (green slopes, wildflowers, Newroz), **Summer** (hot haze, brown hills, dust, heat shimmer), **Autumn** (clearest air), **Winter** (rain, wet roads, snow on Goyzha/Azmar; rare snow-day in city).
- Night: thousands of window lights, street lights, shop signs, **the city lights climbing the northern slopes** under the dark mountain mass — a signature shot.
- Rain: wet road material (roughness down, reflections on High tier), puddle decals, wipers, NPC umbrellas.

---

## 14. Controls

Unified **action map** (`engine/input/Actions.ts`) with **contexts** (`onFoot`, `inVehicle`, `aiming`, `menu`, `phone`): `move`, `look`, `sprint`, `jump`, `crouch`, `interact` (enter car / talk / buy tea), `aim`, `fire`, `reload`, `weaponNext/Prev`, `weaponWheel`, `throttle`, `brake`, `steer`, `handbrake`, `horn`, `lookBack`, `cameraMode`, `radioNext`, `phone`, `map`, `pause`.

| Action | Desktop | Mobile (landscape) | Gamepad |
|---|---|---|---|
| Move / steer | WASD | left virtual stick | LS |
| Look / aim camera | mouse (pointer lock) | right-side drag pad | RS |
| Sprint | Shift | double-tap-hold stick / button | LS click / A hold |
| Jump | Space | button | A |
| Crouch | C | button | B |
| Enter/exit vehicle, interact | F / E | context button (appears when near) | Y |
| Aim / fire | RMB / LMB | aim button (toggle) + big fire button; auto-fire option with soft lock | LT / RT |
| Reload | R | button | X |
| Weapon wheel | hold Tab / mouse wheel | long-press weapon icon | LB hold |
| Throttle / brake | W / S | right pedal buttons (or tilt option) | RT / LT |
| Handbrake | Space | button | A |
| Horn | H | button | LS click |
| Phone / map | ↑ / M | HUD buttons | Back / D-pad up |

Mobile: force landscape (rotate overlay), safe-area insets, ≥ 48 px targets, haptics via `navigator.vibrate` on fire/hit/crash, no hover-only UI, adjustable button layout (drag to place, saved), aim assist stronger on touch.

---

## Definition of done (demo)

- Loads to playable in < 6 s on 4G mid-range phone (Downtown spawn); 60 fps on mid-range desktop and mid-range phone (Medium); ≥ 30 fps stable on a 3-year-old phone (Low).
- Slices A + B + C playable and seamless: walk and drive from Sara Square through the bazaar, Salim St, the parks, Bakhtiary/Sarchnar, Chavy Land and up Azmar Road.
- On foot + 4+ vehicle classes + 7 weapons + heat 1–5 + fictional gangs.
- Crowds and traffic with Kurdish traditional and modern dress, Sorani signage, teahouses, vendors, radio, ambience, day/night, seasons, weather.
- Chapter "Welcome Home" (6 missions incl. Newroz Night) + taxi, delivery, races, photo album, collectibles, random events.
- ckb/en/ar with correct RTL; keyboard/mouse, touch, gamepad.
- Save/load with migration; settings persist.
- All §11 rules respected; G has approved culture review; credits complete (ODbL attribution in-game).
- Installable PWA on Vercel; Lighthouse performance ≥ 80 on mobile.
