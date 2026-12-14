# Culture dossier & sensitivity rules

---

## 11. Culture & sensitivity rules

**Must**
- Represent Slemani warmly and accurately: hospitality (NPCs offer tea), humour, poets, teahouses, Newroz, mountains.
- Kurdistan flag: correct design — red / white / green horizontal stripes with a **golden 21-ray sun** centred; used respectfully (on masts, buildings, balconies, Newroz). Never shot at, burned, destroyed, mocked, or used as a damageable prop (flag meshes have no damage response; bullets pass through cloth).
- Mosques, shrines (Great Mosque, Kak Ahmad shrine), and **Amna Suraka** = **no-weapon / no-heat zones**. Amna Suraka is a memorial to victims of the Ba'ath regime: no missions, no combat, an in-world info plaque (keys, translated), respectful ambience.
- Women NPCs are dignified, active characters (shopkeepers, students, professionals, families). No sexualized content anywhere.
- Children never take damage and are never targets; vehicles brake hard for them; they flee and despawn.
- Credits screen: OpenStreetMap contributors (ODbL), Copernicus DEM attribution, Kenney, Quaternius, Poly Haven, ambientCG, all CC-BY authors.

**Must not**
- No real political parties, logos, leaders, militias, tribes or families; **no real Peshmerga, Asayish or KRG police** as enemies or depicted forces — use clearly fictional city police and fictional crews.
- No real living people (no celebrity cameos, no real singers' voices/likeness).
- **Halabja (1988 chemical attack) and the Anfal campaign are never gameplay** — not mentioned as mission material. (Context for the team: these are national tragedies; Halabja is ~1.5 h from Slemani.)
- No desecration of the Qur'an, mosques, shrines, graves; no religious recitation mixed into music.
- No ethnic/sectarian jokes or slurs in barks (Kurdish, Arab, Turkmen, Christian, Yazidi, Kakai or any group). Insults stay mild and about driving.
- No real business names/logos (malls/hotels appear as landmarks with generic or neutral in-game names where needed — e.g. "Millennium-style tower" gets a neutral name key; G decides names).
- No Rockstar/GTA names, UI, fonts, star icon row, "WASTED"/"BUSTED" wording, radio names, characters or music.
- Alcohol/bars: Slemani has them; keep them as background signage at most, not featured.

**Review loop:** after any culture-facing content (outfits, barks, signs, missions, music), stop and ask G to review screenshots + text. Log approvals in this document.

---

## 10.5 i18n & RTL (non-negotiable)

- i18next namespaces: `common`, `hud`, `menus`, `phone`, `missions`, `items`, `barks`, `world` (shop/street names). Languages: **ckb (default), en, ar**.
- **No hardcoded user-facing strings** anywhere — UI, HUD, signs, barks, mission text. Content files store keys.
- `<html dir lang>` switches; CSS logical properties; HUD mirrors in RTL (minimap/weapon sides swap); **don't** mirror the 3D world or the stick sides (offer left-handed swap in Settings).
- `Intl.NumberFormat(locale)` for numbers; currency **IQD** ("دینار" / "IQD"), realistic-feeling prices (tea 250–500 IQD, taxi ~4,000 IQD downtown).
- Fonts: Noto Sans Arabic + Noto Naskh Arabic (cover Sorani letters ڕ ڵ ێ ۆ ە ڤ) for UI and signs, a Latin display font with an original title treatment. Self-host, subset. Test shaping of Sorani strings in both DOM and canvas sign textures.
- World signs (SignTextureFactory): render strings with `ctx.direction = 'rtl'` into an atlas at load, cache by key + style; style presets (shop board, LED, street-name plate, banner, plate).
- **All Sorani text is drafted by the `chore` agent and must be proofread by G (native Slemani speaker) before a milestone closes.** Track in `docs/STATE.md` → "Kurdish text review" checklist.

---

## Appendix B — Culture dossier

Sorani text below was drafted from research; **Arabic-script spellings must be proofread by G** before use.

### B.1 Men's dress — ڕانک و چۆخە (rank u choxa) / شاڵ و شەپک (shal u shapik)

- **Trousers (ڕانک rank / شاڵ shal):** extremely full through seat & thigh (several metres of cloth), gathered at waist, tapering to the ankle; cotton or wool; plain or self-striped browns/creams/greys.
- **Jacket (چۆخە choxa):** collarless, fitted, waist-length, open front, tucked into trousers, same cloth as trousers.
- **Sash (پشتێن pishtên):** ~3 m, wound many times over the jacket's lower edge; thick; plain or striped; often contrasting; fringed ends.
- **Turban (جامانە jamana):** square cloth folded to a triangle, coiled around a felt cap (کڵاو klaw), fringe hanging at side/back; Slemani: black/grey/white checks; red-white check reads Badinan/Erbil.
- **Shoes (کلاش klash):** Hawraman/Halabja craft; compressed rag & cowhide sole, knitted wool upper; white (also red/blue); symmetric (no left/right), slightly upturned toe.
- Palette: grey, brown, olive, khaki, cream, charcoal; accents from sash, turban, white klash.
- Who: older and village men daily; many men at Newroz, weddings, festivals, Kurdish clothing day; young urban men mostly Western clothes.

### B.2 Women's dress

- **کراس kras** (long, ankle-length, buttoned dress) + **ژێرکراس zhêrkras** (under-dress) + trouser-like layer; **هێلەک hêlek** (sleeveless over-garment to the waist) or **سەلتە selte** (vest buttoned to the shoulders); **کەوا kawa** (festive jacket with side openings and decorative borders).
- Very long, flared, often sheer sleeves (modern festive *jil-î kurdî*); shiny fabrics, sequins, velvet, brocade; jewel tones; woven/ornamented belt.
- Coin headpieces, coin necklaces, chains, earrings, armbands, blue evil-eye beads. [terms ?]
- Everyday Slemani: modern Western clothes, many unveiled, some hijab, some abaya.

### B.3 Festivals & customs

- **Newroz (21 March):** bonfire the night before (young men jump flames), legend of **Kawa the blacksmith (کاوەی ئاسنگەر)** overthrowing the tyrant **Zuhak** (serpents on his shoulders) and lighting fires on the mountains; dawn on the mountains; all-day family picnics; Kurdish dress in red/green/yellow; govend dancing. Greeting: **نەورۆزتان پیرۆز بێت** (Newroztan pîroz bêt).
- **Eid** (Ramazan & Qurban): visits, sweets, **کولیچە kulicha/klêcha** (date-filled pastries); Qurban sacrifice shared with the poor. Greeting **جەژنتان پیرۆز بێت** (Jazhntan pîroz bêt).
- **Weddings:** car convoys honking, line dances (**هەڵپەڕکێ halparke**, govend/chopi) holding hands, leader **سەرچۆپی sarchopi** twirling a handkerchief, zurna + dohol.
- **Seyran** (سەیران): springtime outings/picnics to hills and parks. [term ?]
- **Teahouses:** tulip glasses, sugar cubes, dominoes, backgammon (تەختە takhta), cards; portrait-covered walls; Chaikhana-y Sha'b as the icon. Tea is offered constantly; refusing is impolite.
- Elders with **tasbih** prayer beads; rooftop pigeon keeping (کۆتربازی) [?].
- **Kurdistan Flag Day:** 17 December.

### B.4 Music

- Instruments: **daf** (frame drum), **dohol/dehol** (big drum), **zurna** (shawm), **tembûr** (long-necked lute), **kemançe**, **oud**, **shimshal** (flute), **dûzele**, **darbuka**.
- Slemani is a historic centre of Sorani song (Tahir Tofiq's "Sulaymaniyah school"); maqam tradition; the city celebrates World Music Day. Real recordings = inspiration only.

### B.5 Food (vendors, props, menus)

dolma (یاپراخ yaprax), kubba, kebab/tikka, tashreeb (bread in broth with chickpeas & lamb), shilê/shilena, nisk (lentil soup), dô/mastaw (yogurt drink), tanur bread (نانی تەنوور), qaymaq with honey at breakfast, kulicha, mann-al-sama, qazwan; sour notes from dried lime, pomegranate, sumac; street: grilled corn, roasted chestnuts, chickpeas, liver/kebab stalls, juice shops, watermelon trucks, figs/grapes/pomegranates in season.

### B.6 NPC barks (draft — G proofreads)

| # | Sorani | Latin | English |
|---|---|---|---|
| 1 | سڵاو | Slaw | Hello |
| 2 | چۆنی؟ | Choni? | How are you? |
| 3 | باشم | Bashim | I'm fine |
| 4 | بەیانی باش | Beyanî bash | Good morning |
| 5 | ئێوارە باش | Êware bash | Good evening |
| 6 | شەو باش | Shew bash | Good night |
| 7 | بەخێر بێیت | Bexêr bêyt | Welcome |
| 8 | سوپاس | Supas | Thanks |
| 9 | زۆر سوپاس | Zor supas | Thanks a lot |
| 10 | دەستخۆش | Dest xosh | Well done / thanks for the effort |
| 11 | ببورە | Bibure | Sorry / excuse me |
| 12 | تکایە | Tikaye | Please |
| 13 | بەڵێ | Belê | Yes |
| 14 | نەخێر | Nexêr | No |
| 15 | باشە | Bashe | OK |
| 16 | کاکە | Kake | Brother / mister |
| 17 | خوشکم | Xushkim | My sister |
| 18 | گیانم | Gyanim | My dear |
| 19 | بفەرموو | Bfermû | Please / go ahead / here you are |
| 20 | وەرە | Were | Come |
| 21 | بڕۆ | Biro | Go |
| 22 | بە خوا | Be xwa | By God (emphasis) |
| 23 | خوا حافیز | Xwa hafîz | Goodbye |
| 24 | ئەمە چەندە؟ | Eme chende? | How much is this? |
| 25 | هەرزانە | Herzane | It's cheap |
| 26 | تازەیە | Taze ye | It's fresh |
| 27 | بۆ کوێ؟ | Bo kwê? | Where to? (taxi) |
| 28 | لێرە بوەستە | Lêre bweste | Stop here |
| 29 | ڕاستەوخۆ | Rastewxo | Straight ahead |
| 30 | بۆ لای چەپ / ڕاست | Bo lay chep / rast | To the left / right |
| 31 | خێرا | Xêra | Quick |
| 32 | هێواش | Hêwash | Slowly |
| 33 | ئاگادار بە | Agadar be | Be careful |
| 34 | چایەک؟ | Chayek? | Some tea? |
| 35 | نۆشی گیان | Noshî gyan | Bon appétit / enjoy |
| 36 | ماشاڵڵا | Mashalla | Wonderful (admiration) |
| 37 | جەژنتان پیرۆز بێت | Jejntan pîroz bêt | Happy Eid |
| 38 | نەورۆزتان پیرۆز بێت | Newroztan pîroz bêt | Happy Newroz |

Panic/driving lines (mild, non-religious, non-ethnic) → `chore` drafts 30 more, G approves.

### B.7 Symbols & motifs

- Flag: red/white/green + golden 21-ray sun; adopted by the Kurdistan Region in 1992.
- Kilim/rug motifs: bold diamonds, medallions, stepped lines, ram's horns, combs, evil eye; madder red, indigo, ochre, white. Senneh & Bijar rug styles (regional).
- Courtyard houses with walls & metal gates, flat roofs (sleeping on roofs in summer is traditional), stone/plaster; old city mostly rebuilt in concrete.
- Sorani in Arabic script on all signage; poets (Nali, Mahwi, Piramerd, Sherko Bekas) are civic pride — statues and quotes (use **public-domain** verses only — Nali (d. 19th c.) and Mahwi (d. 1906) are safe; don't quote modern copyrighted poetry).

### B.8 Sources (for `docs/CREDITS.md` / further reading)

- Wikipedia: Sulaymaniyah; Great Mosque of Sulaymaniyah; Saray Azadi; Amna Suraka; Sulaymaniyah Museum; Sulaymaniyah Stadium; AUIS; Sulaymaniyah International Airport; List of tallest buildings in Iraq; Vehicle registration plates of Iraq; Kurdish traditional clothing; Kurdish dance; Kurdish folk music; Flag of Kurdistan.
- CTBUH Skyscraper Center (Grand Millennium, Sulaymaniyah city page) · Millennium Hotels (bazaar, hotel) · Wikivoyage Sulaymaniyah · Atlas Obscura (Amna Suraka) · Middle East Institute & Middle East Eye (teahouse culture) · PUKmedia (klash, districts) · ECOI Sulaymaniyah street & city-centre coding maps · 964media, Rudaw, Shafaq (roads, taxis, 100 m Road) · MDPI Buildings 14(11):3697 (Sulaymaniyah mosque typology) · Al-Monitor (24/7 electricity) · heritage.krd (clothing, festivals, cuisine — weak source).
- Data: Geofabrik Iraq extract · OSM Wiki Iraq (use `name:ckb`) · HDX HOT Iraq buildings · Microsoft GlobalMLBuildingFootprints · Copernicus DEM GLO-30 (AWS open data).
- Tech: three.js r186 · Rapier 0.21 · three-mesh-bvh · recast-navigation-js · Godot web export docs (Compatibility/WebGL2 only) · StreetRove · Sketchbook · Streets GL · donmutti/gta (reference only).

---

## Kurdish text review (G)

All Sorani strings are drafts until G approves them here.

| key | ckb | en | status |
|---|---|---|---|
| common:title | شەقامەکانی سلێمانی | Slemani Streets | draft (M0) |
| common:subtitle | قۆناغی ٠ · پیشاندانی ناوەندی شار | Milestone 0 · Downtown preview | draft (M0) |
| common:loading.boot | دەستپێکردن… | Starting… | draft (M0) |
| common:loading.city | شار بار دەکرێت | Loading the city | draft (M0) |
| common:loading.chunks | {{loaded}} لە {{total}} بلۆکی شار | {{loaded}} of {{total}} city blocks | draft (M0) |
| common:error.noRenderer | وێبگەڕەکەت ناتوانێت گرافیکی سێ ڕەهەندی پیشان بدات (WebGPU یان WebGL 2 نییە). Chrome، Edge، Safari یان Firefoxـی نوێ تاقی بکەرەوە. | Your browser can't run 3D graphics (no WebGPU or WebGL 2). Try a recent Chrome, Edge, Safari or Firefox. | draft (M0) |
| common:error.loadFailed | بارکردنی شار سەرکەوتوو نەبوو. پەیوەندییەکەت بپشکنە و دووبارە هەوڵ بدەرەوە. | The city failed to load. Check your connection and try again. | draft (M0) |
| common:error.reload | دووبارە هەوڵ بدەرەوە | Try again | draft (M0) |
| common:hud.backend | ڕێندەرەر | Renderer | draft (M0) |
| common:hud.tier | کوالیتی | Quality | draft (M0) |
| common:hud.chunks | بلۆکەکان | Blocks | draft (M0) |
| common:hud.drawCalls | ژمارەی وێنەکێشان | Draw calls | draft (M0) |
| common:hud.position | شوێن | Position | draft (M0) |
| common:hud.altitude | {{value}} م | {{value}} m | draft (M0) |
| common:tier.high | بەرز | High | draft (M0) |
| common:tier.medium | مامناوەند | Medium | draft (M0) |
| common:tier.low | نزم | Low | draft (M0) |
| common:controls.desktop | WASD جوڵان · ماوس ڕابکێشە بۆ سەیرکردن · E/Q سەرەوە/خوارەوە · Shift خێراتر | WASD move · drag mouse to look · E/Q up/down · Shift faster | draft (M0) |
| common:controls.touch | لای چەپ: جوڵان · لای ڕاست: سەیرکردن | Left side: move · Right side: look | draft (M0) |
| common:credits.data | زانیاری نەخشە | Map data | draft (M0) |
| common:hud.speed | کم/ک | km/h | draft |
| common:hud.gear | گێڕ | Gear | draft |
| common:controls.drive | W/S بەنزین · بریک/پاشەوە · A/D سوکان · Space بریکی دەستی · H هۆڕن · C کامێرا · R ڕێکخستنەوە · F فڕین | W/S gas · brake/reverse · A/D steer · Space handbrake · H horn · C camera · R reset · F fly | draft |
| common:touch.gas | بەنزین | Gas | draft |
| common:touch.brake | بریک | Brake | draft |
| common:touch.handbrake | بریکی دەستی | Handbrake | draft |
| common:touch.horn | هۆڕن | Horn | draft |
| common:touch.reset | ڕێکخستنەوە | Reset | draft |
| common:mode.drive | لێخوڕین | Drive | draft |
| common:mode.fly | فڕین | Fly | draft |
| common:mode.toggle | گۆڕین لە نێوان لێخوڕین و فڕین | Switch drive / fly | draft |
| common:sound.on | دەنگ کراوەیە | Sound on | draft |
| common:sound.off | دەنگ داخراوە | Sound off | draft |
| common:vehicle.saray_sedan | سەرای سیدان | Saray Sedan | draft |

---

## Culture approvals log

| date | item | approved by | notes |
|---|---|---|---|

---

## Open questions for G (answer before/during M0–M4)

1. Real **taxi colour/livery** in Slemani today? And taxi plate colour?
2. Curb paint style (black/white? yellow?) and typical road-marking colours.
3. Game title and protagonist name; are we keeping "Slemani Streets" as working title?
4. In-game names for real hotels/malls (use real names as landmarks, or neutral fictional names?). Default: neutral fictional names for businesses, real names for public places (Sara Square, Azadi Park, Salim Street, Great Mosque).
5. Include distant call to prayer (licensed recording) — yes/no?
6. Buy Quaternius UAL full tier and/or Kenney All-in-1 bundle? (cheap, saves time)
7. Can you field-record ambience (bazaar, Sha'b teahouse, Salim St evening, Azmar wind) and take reference photos at the 20 landmark photo spots? This is the single biggest "feels like home" upgrade.
8. Crowd outfit percentages per district — confirm or adjust the defaults in `outfits.ts`.
9. Which Sorani words for the "busted"/"wasted" equivalents and the heat meter name?
