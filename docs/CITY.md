# City dossier — Sulaymaniyah (سلێمانی)

---

## 7.1 Coordinate system

- Local metric frame: **origin = Sara Square (35.5569 N, 45.4431 E)** at y = 0 for its terrain height. +X = east, +Z = south (three.js convention: −Z north), metres. Use an equirectangular approximation with cos(lat₀) (≤ 0.1 % error over 10 km) or `proj4` to a local transverse Mercator — pick one in ADR-010 and unit-test round-trips.
- Verify every landmark coordinate from OSM itself in the pipeline (`12-validate.ts` prints a table: expected vs found, distance in m).

---

## 7.2 Slices

| Slice | Milestone | Approx bbox (lat, lon) | Contents |
|---|---|---|---|
| **A — Downtown** | M0–M9 | 35.546–35.575 N, 45.415–45.455 E (~3.2 × 3.6 km) | Sara Square, Great Mosque, Grand Bazaar, Mawlawi/Goran/Kawa streets, Chaikhana-y Sha'b, Salim Street, Palace Hotel, Public Park, Sulaimani Museum, Azadi Park + Love Monument, Amna Suraka (exterior, memorial zone), Sulaimani Stadium, Baban St (Family Mall — **verify location in OSM; extend bbox if needed**), old quarters (Sabunkaran, Dargazen, Sarshaqam, Chwarbakh as OSM shows) |
| **B — West** | M10 | extend W to 45.375 E, N to 35.595 N | Bakhtiary + **Grand Millennium** tower on its hill, Jaff Towers, Sarchnar Road + Sarchnar Park (pines, springs), more towers |
| **C — East & mountain** | M11 | extend E to 45.50 E, N to 35.62 N | Malik Mahmud ring road, **Chavy Land** (Ferris wheel, amusement park, cable car), Tooy Malik, Goyzha foot, **Azmar Road hill climb + viewpoint with tea vendors**, Hawari Shar Park |
| D — Kirkuk Rd corridor | post-demo | W to 45.34 E | University of Sulaimani, AUIS, Majidi Mall, 100 m Road section |

Beyond the playable bbox: **far terrain from DEM** out to ~25 km (Goyzha, Azmar, Baranan, Qaiwan ridges) as a low-poly heightmesh + distant city impostor rings (instanced boxes with night-window emissive) so the skyline and mountains are always right. Invisible soft boundary: "road closed" barriers/checkpoints at slice edges (fictional, neutral municipal style — never real Asayish/Peshmerga).

---

## 7.3 Districts → look rules (`districts.ts`)

| District type | Height | Facades | Street furniture | Crowd/traffic |
|---|---|---|---|---|
| Old core / bazaar | 1–3 floors, narrow | beige/sand stone, plaster, old brick, rolling shutters, cloth awnings, dense shop signs | stalls, carts, crates, hanging goods, tangled wires | very dense pedestrians, slow cars, pedestrian-only alleys |
| Salim / main boulevards | 3–8 floors | stone cladding, glass shopfronts, LED signage, banks, hotels | wide sidewalks, palms/plane trees, median, street lights | busy both, evening food scene |
| Residential (older) | 2–3 floors | painted render (cream, ochre, pale pink), courtyard walls with metal gates, balconies | **rooftop water tanks, satellite dishes**, parked cars on curbs, generator cabinets (fewer since 24/7 grid in 2025 — keep some), trees in courtyards | quiet, kids, taxis |
| New towers (Bakhtiary etc.) | 10–40 floors | blue/green glass curtain wall, white/grey panels | landscaped plazas, parking podiums | cars > people |
| Parks | — | paths, fountains, roses, lawns, statues, Kurdish flag on mast | benches, tea kiosks | families, joggers, picnics |
| Mountain foot / slopes | villas 2–3 floors, terraces | stone, render, retaining walls | steep roads, viewpoints, rocks, pines (Goyzha side), bare slopes (Azmar) | sparse |

Mosques built since the 1990s: mostly a **single dome + single minaret**, concrete, fairly plain → a procedural mosque generator (dome size, minaret height, colour) placed from OSM `amenity=place_of_worship` + `religion=muslim`. They are visual and audio landmarks, **always no-weapon zones**, and interiors are not enterable.

---

## 7.4 Landmark registry (hero assets, `landmarks.ts`)

Each entry: `id`, `nameKey`, OSM way/relation id (filled by pipeline), lat/lon, `modelId` (GLB, or `greybox:<generator>`), footprint override, height, `zones` (`noWeapons`, `memorial`, `safe`, `vendorHub`), photo-spot camera pose, minimap icon.

| id | What it must look like (art brief) | Zone flags |
|---|---|---|
| `great_mosque` | brick complex ~6,000 m², **two domes, two minarets**, courtyard via north portal, calligraphy band on facade, Baban mausoleum dome | noWeapons, sacred |
| `kak_ahmad_shrine` | shrine within/next to the mosque complex (green/gold accents per photos — G verifies) | noWeapons, sacred |
| `sara_square` | open plaza, tea houses all around, Sara Gate, Sara Palace (2-floor Baban-era administrative palace) | — |
| `grand_bazaar` | covered alleys + open stalls along Mawlawi; spice, sweets, meat, cloth, gold sections; sheet-metal & concrete roofs with skylights | vendorHub, noWeapons (core alleys) |
| `chaikhana_shab` | small, old teahouse; walls covered with framed photos of Kurdish poets/artists (use **fictional or public-domain portraits only**, no living people); samovars, tulip glasses | safe |
| `salim_street` | boulevard dressing, evening food stalls (muhallabi, juice, tea, sweets), hotels | — |
| `palace_hotel` | heritage-style hotel at the head of Salim/Mawlawi (facade from G's photos) | — |
| `public_park` | 1930s garden, statues of poets (Nali, Mahwi — historical figures, deceased; statue models stylized/generic busts on plinths), fountains | noWeapons near statues |
| `sulaimani_museum` | single-storey, ~6,000 m², three connected sections, on Salim St | noWeapons |
| `azadi_park` | big downtown park, lake/rose gardens, large **Kurdistan flag** on a mast, Love Monument nearby | — |
| `amna_suraka` | multi-storey ochre/reddish concrete compound with bullet-pocked walls; tanks/artillery in the courtyard | **memorial: no weapons, no heat events, no missions, no vehicles inside, info plaque** |
| `stadium` | ~15,000-seat stadium, grass pitch, floodlights | — |
| `family_mall` | 3-floor mall, big parking | — |
| `grand_millennium` (B) | ~150 m, ~38 floors concrete/glass tower on a hill, crown with revolving restaurant | — |
| `jaff_towers` (B) | twin residential towers (~30 floors) | — |
| `sarchnar_park` (B) | pines, streams, springs, resort restaurants | — |
| `chavy_land` (C) | amusement park: Ferris wheel (**"Slemani Eye"** — use a neutral in-game name key), rides, aquapark slides, music fountain, cable-car base station | — |
| `azmar_viewpoint` (C) | bare ridge, parking lay-by, tea vendors with plastic chairs, telecom mast on summit, city panorama | — |
| `goyzha_lookout` (C) | pine-covered slope, lookout road | — |
| `hawari_shar_park` (C) | artificial lake + fountain, skate/bike area, modern Roman-style amphitheatre | — |

Pipeline rule: if a landmark has a GLB, its footprint replaces the OSM building(s) intersecting the override polygon; otherwise a better-than-default greybox generator is used (mosque generator, tower generator, bazaar-roof generator).

---

## 7.5 Street dressing checklist (what makes it *Slemani*)

- Sorani signage everywhere (shop names, street names from OSM `name:ckb`, banners), some English, some Arabic. Fictional businesses only (Haiku drafts lists of plausible shop names — "Chay Khanay ...", "Shirini ...", "Zêrrînger ..." (goldsmith) — **G reviews**).
- Kurdistan flags on government-ish buildings, parks, some balconies (data-driven placement).
- Rooftop water tanks (white/blue plastic, steel), satellite dishes, some neighbourhood generator boxes with cable bundles (fewer than the old days).
- Shutters, awnings, plastic chairs outside teahouses, crates of fruit, pomegranate/fig piles in season, carpet & kilim shops with rugs hung outside (kilim pattern texture set: diamonds, ram's horns, combs; madder red, indigo, ochre, white).
- Street vendors: corn on charcoal, roasted chestnuts (winter), tea trolleys, juice shops (pomegranate/orange), watermelon pickups (summer).
- Taxis everywhere, honking, minibuses at stops, double-parking.
- Roundabouts on arterials, curbs painted (black/white or yellow — G confirms local style), speed bumps in residential.
- Plane trees / sycamores, palms on some boulevards, pines toward Sarchnar/Goyzha.
- Mountain wall visible from almost every street to the N/NE.

---

## Data sources (build environment)

OSM endpoints are blocked in the cloud build environment; the pipeline reads OSM-derived data from Overture Maps (roads from OSM, buildings conflated OSM + Microsoft ML footprints) and elevation from Copernicus GLO-30 — see docs/adr/021.

---

## Landmark validation

The table is generated by `npm run city:validate` into `docs/city-validation.md`.

---

## Appendix A — City dossier (Sulaymaniyah / سلێمانی)

Status tags: **[V]** verified in research, **[?]** unverified/conflicting → G or the pipeline confirms. Coordinates are lat, lon (WGS84).

### A.1 Basics

- Founded **14 Nov 1784** by Ibrahim Pasha Baban, named after his father Sulayman Pasha; capital of the Baban principality. [V]
- Population ≈ 850k (2025 est.). Elevation ≈ 850–880 m. [V]
- Climate Csa: summer highs ~38–41 °C; winter lows around 0 °C; ~720 mm rain/yr, mostly Nov–Apr; snow most years on the mountains, every year or two in the city. Autumn = clearest air; spring = green and flowery; summer = brown and dry. [V]
- Setting: valley; **Goyzha & Azmar** mountain wall N/NE curving E (Azmar = long bare ridge on the NE boundary, ~1,700 m; Goyzha ~1,500 m, pines on parts); Baranan S; Tasluja hills W; Piramagrun range far NE. [V; exact orientation of Goyzha vs Azmar — let the DEM decide]
- Coordinates: city centre 35.5572, 45.4356; **Sara Square 35.5569, 45.4431**; Great Mosque 35.5581, 45.4406. [V]
- Airport (Jalal Talabani / Sulaymaniyah Intl) ~14 km W/NW, runway 13/31 — outside the demo. [V]

### A.2 Roads

| Road | Notes | Status |
|---|---|---|
| Salim Street (شەقامی سالم) | main commercial boulevard from the Public Park / Palace Hotel through the core; museum, hotels; evening street-food & tea scene | [V] |
| Mawlawi Street | pedestrian-heavy bazaar spine starting near the Palace Hotel; bazaar ~1.5 km along Mawlawi & Goran | [V] |
| Goran Street, Kawa Street | bazaar edges; covered core between Mawlawi and Kawa | [V] |
| Baban Street | Family Mall | [V] |
| Bakhtiary Street | Grand Millennium | [V] |
| Sarchnar Road | NW to Sarchnar Park | [V] |
| Hawari Shar Road | N to the park | [V] |
| Azmar Road | NE, climbs to the Azmar viewpoint (20–40 min from centre), snow hazard in winter | [V] |
| Malik Mahmud Ring Road | central/eastern orbital; Chavy Land, Titanic Hotel, Shar Hospital on it; likely = the "60 m" road | [V] / 60 m equivalence [?] |
| 100 m Road | new wide outer bypass (Tasluja → Tanjero, looping via Azmar back to Sarchnar), partially open, 120 km/h design | [V] |
| Kirkuk Road | W/SW: AUIS, University of Sulaimani, Majidi Mall | [V] |
| Dukan Road | NW via Tasluja → Dukan/Erbil | [V] |
| Penjwen / Halabja / Arbat roads | E/SE exits | [V] |
| "40 m" / "120 m" rings | not found for Slemani (120 m / 150 m are Erbil) | [?] |

Layout: irregular old-town lanes around mosque/bazaar/Sara; loose concentric orbitals (Malik Mahmud ring, 100 m bypass) + radials (Kirkuk Rd W, Dukan Rd NW, Sarchnar Rd NW, Hawari Shar Rd N, Azmar Rd NE). Many roundabouts.

### A.3 Districts (from ECOI zone maps; positions relative to Sara Square)

- **NW:** Bakhtiary (oldest-of-the-new, towers, Grand Millennium hill ~35.569, 45.399), Sarchnar (leafy, springs, resort, park ~35.589, 45.383), Zargata, Ashti, Badinan, Bakhan, Besarany, Baranan, Dabashan, Handren, Sherwana, Hakary, Qilyasan, Kani Speeka…
- **NE (mountain foot):** Goyzha, Malkandi, Kani Askan, Shorsh, Raparin, **Tooy Malik** (near Malik Mahmud circle, restaurants), Azadi, Azmar, Hawara Barza, Shahidan, Mamostayan, Qazi Muhamad, Sulaymaniyah Nwê, Saleem Bag… Hawari Shar (far N ~35.607, 45.419), Slemani Heights (villas on Azmar Rd).
- **SE:** Sarshaqam, Chwarbakh, Dargazen (historic Jewish quarter), **Sabunkaran** (nicknamed for its Hawrami klash-shoe workers), Mama Yara, Sawan, Tanjero, Zmnako, Khabat, Julakan, Qalawa…
- **SW:** Mushirawa, Ablakh, Rizgari, Kargakan, Lalazar… flatter newer suburbs toward Kirkuk Rd.

Pipeline: use OSM `place=neighbourhood|suburb` polygons/nodes to assign district types; fall back to these zones.

### A.4 Landmarks (verified to exist)

| Landmark | Coords | Notes |
|---|---|---|
| Great Mosque (Mizgewtî Gewre) | 35.5581, 45.4406 | 1784–85, rebuilt in brick 1940/50/68; 2 domes, 2 minarets; Baban mausoleum; shrines incl. Kak Ahmad |
| Sara Square / Saray Azadi | 35.5569, 45.4431 | old-town heart; tea/games houses; Sara Gate; 2011 protest square |
| Sara Palace | old town | Baban administrative palace, 2 floors, 43 rooms, restored |
| Grand Bazaar | Mawlawi/Goran/Kawa | largest traditional market in the Kurdistan Region; covered alleys, spice/meat/sweets; ~8:00–18:00 |
| Chaikhana-y Sha'b | bazaar | teahouse since 1950, walls of photos of Kurdish figures; poets/artists/labourers |
| Public Park (Parki Gishti) | head of Salim St | 1937–39, first public garden; statues of poets (Nali, Mahwi) |
| Sulaimani Palace Hotel | head of Salim/Mawlawi | heritage-style hotel [facade ?] |
| Sulaimani Museum | Salim St | single storey, ~6,000 m², three connected sections; 2nd largest museum in Iraq |
| Azadi Park | 35.5649, 45.4310 | big downtown park, Kurdistan flag, Love Monument ~270 m SW |
| Amna Suraka | 35.5634, 45.4260 | former Ba'ath security HQ (1986–91) → museum/memorial; Hall of Mirrors; tanks in courtyard |
| Sulaimani Stadium | 35.5497, 45.4289 | ~15,000 seats |
| Family Mall | Baban St | 3 floors, big parking [location ?] |
| Grand Millennium | Bakhtiary hill | ~150 m, 38–39 floors, 2013, revolving restaurant; tallest in the city |
| Jaff Towers A/B | — | twin residential towers (110–155 m, sources conflict) [?] |
| Sarchnar Park | 35.5888, 45.3828 | trees, streams, springs |
| Chavy Land | ~35.578, 45.474 | amusement park, aquapark, Ferris wheel, wax museum, fountains; cable car up Azmar |
| Azmar viewpoint | NE ridge | parking, tea vendors, telecom/military station on summit (don't model military; generic mast) |
| Goyzha lookout | N/NE | pines, lookout road, sunset & snow favourite |
| Hawari Shar Park | 35.607, 45.419 | big park, lake + fountain, bike/skate, modern Roman-style amphitheatre |
| University of Sulaimani / AUIS | Kirkuk Rd (AUIS 35.5728, 45.3535) | slice D |
| Majidi Mall | 35.5663, 45.3719 | slice D |

**Do not invent:** no "I ♥ Slemani" letters or giant hillside flag were found — don't add them as "real". [?]

### A.5 Street-level facts

- Plates: since 2022 unified Iraqi-style plates; Kurdistan Region governorate code **21 = Sulaymaniyah**; colour coding by use (private/taxi/government/commercial) — exact taxi plate colour [?]. Older black-on-white plates still common. Use fictional numbers.
- **Taxi livery: UNVERIFIED** — G must confirm the real colour scheme (data field).
- Car mix: lots of Gulf-import Japanese/Korean sedans & SUVs, big 4×4s, double-cab pickups, rising Chinese brands (MG/Geely/BYD-style), old taxis. Few city buses; minibuses/vans common. [V for Chinese rise; mix percentages ?]
- Taxi fares ~4,000 IQD downtown; local taxi apps exist. [V]
- Salim St at night: food vendors, tea sellers, dessert stalls, juice shops. Bazaar: narrow winding alleys, spice smell, kebab smoke, sheep heads/legs at butchers, free tea at stalls. [V]
- Electricity: neighbourhood generators were iconic; KRG reports 24/7 state power since mid-2025 → keep some generator boxes/wires as texture of the city, not everywhere. [V]
- Rooftop water tanks & satellite dishes: typical [?, safe].
- Traffic police uniform: not found → use an original fictional design anyway.
