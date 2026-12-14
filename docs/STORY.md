# Story — "Return to Slemani" (draft for G's review)

Working title key `story.title`. Eight chapters, data in `src/content/missions.ts` (`chapter`, `autoStart`), all
text as translation keys in `public/locales/{ckb,en,ar}/common.json` (`mission.ch*`, `npc.*`, `crew.*`, `story.*`).
English is the reference below; Sorani and Arabic are drafts that need G's review. `{{name}}` is the player's name.
Lines are written gender-neutral in English and Sorani (the player may be a woman or a man).

## Premise

The player comes home to Slemani after ten years in Germany. Uncle Mam Rahim (rank u choxa, white jamana) meets
them at Sara Square. The bazaar is being squeezed for "protection money" by a fictional crew, the **Black Snakes**
(`crew.name`, black jackets with a green accent; their boss **Tofan**). With the family, the teahouse, a taxi driver
and a journalist, the player breaks the racket — and the city gets its Newroz back.

Tone: warm, funny, proud of the city. Violence stays sandbox action against a fictional crew and the fictional city
police (CLAUDE.md §11). Never political: no parties, no real security forces, no real people, no Halabja/Anfal.

## Cast

| id            | Name (en)   | Who                                                           | Look                        |
| ------------- | ----------- | ------------------------------------------------------------- | --------------------------- |
| `mam_rahim`   | Mam Rahim   | The player's uncle; jokes, tea, poetry                        | rank u choxa, white jamana  |
| `pura_gulzar` | Aunt Gulzar | Mam Rahim's wife; host, cook, sharp wit                       | festive kras                |
| `kak_azad`    | Kak Azad    | Teahouse owner by the bazaar                                  | white shirt                 |
| `hama_taxi`   | Hama        | Taxi driver at Sara Square, 20 years in the same car          | tracksuit                   |
| `nasreen`     | Nasreen     | Shopkeeper on Salim Street; fed half the bazaar in hard years | modern, hijab               |
| `shilan`      | Shilan      | Journalist at a small paper — dignified professional          | modern                      |
| `tofan`       | Tofan       | Boss of the Black Snakes (fictional), heard but rarely seen   | charcoal suit, green accent |

## Flow and guidance

- New player: character creator → standing next to Mam Rahim at Sara Square → chapter 1 starts by itself (title
  card, then dialogue).
- Between chapters the objective line reads "Next: talk to …" with the map/minimap marker and the beacon on that
  person; returning players get the chapter card on load. Chapter 5 starts by itself (a phone call) right after 4.
- A fight shows "Snakes left: N" and red blips on the minimap and map; an escape shows the heat goal.
- Knocked out (or out of time) during a mission: it fails; for 45 s **F** / the retry button restarts from the last
  checkpoint (a street spot near the fight, never inside it) — or from the giver if none was reached.
- Story progress = finished chapter ids in the profile; the old first job `welcome_home` migrates to chapter 1.

## Chapters

### 1 · Homecoming (`ch1_homecoming`, Mam Rahim, starts by itself) — reward 1,000 IQD, pistol

- **Mam Rahim:** "{{name}}! Is it really you? Ten years in Germany, and you come back dressed like a tourist!" /
  "Come here, let me look at you. Your aunt Gulzar has been rolling dolma since dawn — don't tell her I told you." /
  "But first, tea. Walk with me to Kak Azad's teahouse by the bazaar. The city has changed a little… not all of it
  for the better."
- _Walk with Mam Rahim to the teahouse_ (he walks along) → _Sit down with Kak Azad inside_.
- **Kak Azad:** "So this is Rahim's famous {{name}}! Sit, sit. The tea is fresh and my wife sent kulicha — eat, eat." /
  "I won't lie to you. A crew calling themselves the Black Snakes is squeezing the bazaar. "Protection money", they
  call it." / "Whoever doesn't pay finds their shop door smashed. Yesterday they took Hama's taxi — his only bread."
- **Mam Rahim:** "The police are slow and the Snakes are quick. Someone has to stand up for this street."
- **Kak Azad:** "Take this pistol. My father kept it in a drawer for forty years. Better it protects the bazaar than
  collects dust." / "Come back when you're ready. And finish your tea — in this house nobody leaves a full glass."

### 2 · Collectors (`ch2_collectors`, Kak Azad) — 3,000 IQD

- **Kak Azad:** "Bad news, {{name}}. Snakes' collectors are at Nasreen's shop on Salim Street, shouting at her right
  now." / "Three of them. Nasreen fed half this bazaar in the hard years. Go — and come back in one piece."
- _Get to Nasreen's shop on Salim Street_ (checkpoint) → _Take down the collectors_ (3).
- **Nasreen:** "God bless your hands! Now go — I hear sirens. I'll tell them all I saw was a cat."
- _Lose the police_ (heat 2).
- **Kak Azad** (phone): "Nasreen called. She says you were a lion — and that you still owe her a visit for tea. Come
  back safe."

### 3 · Hama's Taxi (`ch3_hama_taxi`, Hama) — 5,000 IQD, SMG

- **Hama:** "{{name}}! They say you chased the Snakes off Salim Street. Then maybe you can help an old taxi driver." /
  "They took my taxi. Twenty years I drive that car — it knows every pothole between Sara and Bakrajo." / "My cousin
  saw it at a garage on the edge of town, out by the Kirkuk Road. Get a car and bring my taxi home?"
- _Get a car_ → _Drive to the Snakes' garage near the Kirkuk Road_ → _Take down the guards_ (5, checkpoint) →
  _Get in Hama's taxi_ (it appears on the road by the garage) → _Bring the taxi back to Hama near Sara Square_ (5:30).
- **Hama:** "My taxi! Not a scratch… well, one scratch. That one was there before. God keep your hands, {{name}}." /
  "Tonight you eat with my family — my wife's biryani makes grown men cry. And this they left under my seat. Better
  in your hands than theirs."

### 4 · The Ledger (`ch4_ledger`, Shilan) — 6,000 IQD, shotgun

- **Shilan:** "You must be {{name}}. I'm Shilan — I write for a small paper. The whole bazaar is talking about you." /
  "The Snakes keep a ledger: every shop, every payment, every name. With it, nobody in court can look away." / "It's
  in the depot warehouse, and it won't be unguarded. Bring it here to me — and please, be careful."
- _Go to the depot warehouse_ (checkpoint) → inside: _Clear the Snakes out of the warehouse_ (4) → _Take the
  ledger_ → _Bring the ledger to Shilan's office_ (7:00) → _Give the ledger to Shilan_.
- **Shilan:** "This is it. Dates, amounts, names… and one letter on every page: T. Tofan — their boss." / "I need a
  few days with this. Go and rest — you look like you need one of Mam Rahim's teas."

### 5 · Tip-off (`ch5_tipoff`, Shilan, starts by itself after 4) — 4,000 IQD

- **Shilan:** "{{name}}, wait — my phone. A friend says someone tipped off the police about you. They're on their
  way." / "The Snakes must know about the ledger. Get out of here, lose the police, then lie low at your uncle's flat."
- _Get to a car — fast_ (checkpoint) → _Lose the police_ (heat 3) → _Lie low at Mam Rahim's flat near Sara Square_
  → _Sit down at the table_.
- **Aunt Gulzar:** "There you are! Sit. The dolma is still warm. Rahim, bring the tea — our {{name}} looks like a
  ghost."
- **Mam Rahim:** "The police are after you? Ha! In my day we only called the police when the neighbour's rooster
  crowed too early." / "Stay here tonight. When I was young we read Nali and Mahwi on nights like this. Rest —
  morning reaches Goyzha first."

### 6 · The Tower (`ch6_tower`, Shilan) — 9,000 IQD, rifle

- **Shilan:** "The ledger points to one man: Tofan's money man. He meets his people in the tower district this
  afternoon." / "No money man, no protection racket. Stop him — and get away before the police arrive."
- _Go to the tower district_ → _Take down the money man and his bodyguards_ (boss + 4, checkpoint) → _Lose the
  police_ (heat 2).
- **Shilan** (phone): "The money man is finished, and the Snakes' cash with him. Tofan will be furious — be careful,
  {{name}}."

### 7 · Azmar Road (`ch7_azmar_road`, Hama) — 10,000 IQD

- **Hama:** "{{name}}! I just saw Tofan's convoy racing up the road to Azmar. Three cars, very angry faces." / "If he
  gets over the mountain, he's gone for good. Take a car and go! The view up there is beautiful, by the way."
- _Get a car_ → _Drive to the Azmar road_ → _Race up to the Azmar viewpoint_ (4:00, checkpoint) → _Take down Tofan's
  guards at the viewpoint_ (5).
- **Tofan** (from a car, leaving): "So you're the one from Germany. You think one bazaar is worth all this trouble?" /
  "Enjoy the view. Next time we meet, the whole city will be watching."
- **Hama** (phone): "He got away? Hmm. Come down, {{name}} — Mam Rahim has news, and it smells like Newroz."

### 8 · Newroz Night (`ch8_newroz`, Mam Rahim) — 25,000 IQD, 1,500 XP

- **Mam Rahim:** "Tonight is Newroz! The whole city goes up to Azadi Park — fires, music, families, children,
  everybody." / "Shilan heard Tofan's crew wants to ruin it: start trouble in the streets around the park and scare
  people away." / "Not on Newroz. Not in Slemani. Stop them out in the streets, far from the dancing — then find us by
  the fire."
- Approach streets only — south, east and north of the park (2 + 3 + 3 saboteurs, each a checkpoint), never in the
  celebration itself.
- **Tofan** (phone): "Enough! You want this city? Come and take it from me." → _Find Tofan_ → _Stop Tofan_ (boss + 3).
- _Join your family by the Newroz fire in Azadi Park._ (Staging: from this step Mam Rahim, Aunt Gulzar, Kak Azad and
  Shilan stand 3.5–4.5 m from the fire in a loose half-circle on its south-west side, facing the player, so the lines
  below are spoken in person; they walk home when the chapter ends. Mechanism: mission `staging` in `content/missions.ts`.)
- **Mam Rahim:** "{{name}}! Come, come — the fire is lit. Look at them dance. Nobody even knew."
- **Aunt Gulzar:** "Eat something! Kulicha, dolma… you can't celebrate Newroz on an empty stomach."
- **Kak Azad:** "The shopkeepers say the bazaar opens tomorrow without fear. That's the best Newroz gift there is."
- **Shilan:** "And the ledger is with the court. This time nobody can look away. Newroz pîroz, {{name}}."
- **Mam Rahim:** "A toast — with tea, of course! To Slemani, to new days, and to the one who came home. Newroz pîroz!"
- End card: "The End — thank you for playing".

## Places (checked against the baked road network and the facade-baked places of worship)

| Use                       | lat, lon                                                     | Notes                                                                                     |
| ------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| Collectors (ch 2)         | 35.5551, 45.4330                                             | Salim Street outside Nasreen's shop; nearest worship ≈ 380 m                              |
| Garage (ch 3)             | 35.5355, 45.4133                                             | Edge of town, ≈ 1 km south of the Kirkuk Road trunk; worship ≈ 850 m                      |
| Depot warehouse (ch 4)    | door 35.5530, 45.43752                                         | Fight is inside the room. **Flag:** a small place of worship ≈ 100 m from the street door |
| Tower district (ch 6)     | 35.5640, 45.4150                                             | ≈ 150 m from the Grand Millennium; Amna Suraka ≈ 1 km; worship ≈ 325 m                    |
| Azmar viewpoint (ch 7)    | 35.6138, 45.4810                                             | Top of the tertiary Azmar road, ≈ 1,650 m a.s.l.; foot of the road 35.6000, 45.4748       |
| Newroz saboteurs (ch 8)   | S 35.5580, 45.4301 · E 35.5628, 45.4389 · N 35.5700, 45.4320 | ≥ 550 m from the fire, ≥ 300 m from worship, ≥ 700 m from Amna Suraka                     |
| Tofan's last stand (ch 8) | 35.5690, 45.4370                                             | North-east of the park, worship ≈ 420 m                                                   |
| Newroz fire (ch 8)        | 35.56468, 45.43323                                          | Centre of Azadi Park — no combat                                                          |

A unit test keeps every fight > 250 m (+ fight radius) from the Great Mosque and Amna Suraka, > 300 m from the
bazaar core and the Newroz fire.

## Pending G review

- [ ] Story, names (Black Snakes / Tofan / Aunt Gulzar / chapter titles) and every Sorani + Arabic line.
- [ ] Is Azadi Park right for the Newroz celebration, or should it be on the Goyzha slopes?
- [ ] The depot warehouse door is ≈ 100 m from a small place of worship (fight is inside the room) — move the door?
- [ ] Should the Nali/Mahwi mention stay as is (no quotes are attributed to them)?
