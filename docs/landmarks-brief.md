# Slemani downtown landmarks - art brief (Project SHAR)

Method note: WebFetch was egress-blocked for every domain tried (kupi, wikipedia, pukmedia, atlasobscura, evendo, kurdish-history, shafaq, bot.gov.krd, grokipedia, wikivoyage, me-t.org, slemanimuseum.org). Everything below comes from WebSearch result summaries only. No text source found gives colours, dimensions of facades, or window counts for most landmarks, so most numbers are marked GUESS (derived from general knowledge of Kurdish/Iraqi vernacular and 1970s modernism, not from a cited source). Treat GUESS values as defaults to be overridden by anyone who can look at photos. Confidence is therefore mostly low/medium. Hex colours are always GUESS unless stated.

Legend: FACT = stated in a cited source. GUESS = invented plausible default. UNVERIFIED = a source claims it but it conflicts or is thin.

## Street geometry

- FACT: Salim Street is about 15 m wide and almost 1 km long; it is the entrance to the city centre / historic district. Source: Mawlawi Street papers (https://ijbes.utm.my/index.php/ijbes/article/view/106 ; https://kjar.spu.edu.iq/index.php/kjar/article/view/269). A geocoder lists a shorter 0.11 km segment (https://iq.geoview.info/salim_street,121716447w) - treat as split segments.
- FACT: Mawlawi Street is 15 m wide, 750 m long, high vehicle volume, kerb-side parking on the edges, very narrow sidewalks, a few short trees plus shop awnings, buildings on both sides are mostly single storey. Same sources as above.
- FACT: Salim Street is clean, well lit, has many ATMs, hotels (Slemani Rotana, Ramada), tea stalls and open-air cafes that make it a night-time promenade (https://www.walkscore.com/score/salim-st-sulaymaniyah-sulaymaniyah-iraq ; https://www.kupi.com/en/explore/iraq/sulaymaniyah).
- FACT: The bazaar stretches ~1.5 km along Mawlawi and Goran streets from the Sulaymaniyah Palace Hotel to Ibrahim Pasha Street; the covered part lies between Mawlawi and Kawa streets (https://www.millenniumhotels.com/en/attractions/middle-east/sulaimani/bazar-of-sulaymaniyah/).
- Recipe, 15 m arterial cross-section (GUESS lane split consistent with the 15 m total): use 2 lanes each way, undivided:
  - carriageway 10.5 m = 4 x 3.0 m lanes + 0.5 m painted centre line zone; dashed white centre line; no median.
  - kerb-side parallel parking pockets 2.0 m on one or both sides on Mawlawi (FACT that cars park at edges) reducing to 2 moving lanes there.
  - sidewalks 2.0 m each side on Salim (GUESS), 1.2 m on Mawlawi (FACT narrow; value GUESS), kerb height 0.15 m, kerb colour light grey #B9B7B0, sidewalk paving #A8A59C (concrete tiles, GUESS), asphalt #4A4A4C.
  - street lamps: single-arm galvanised/grey steel poles 8 m tall every ~30 m, GUESS. Warm sodium/LED light #FFD9A0.
  - trees: sparse; short trees in kerb cut-outs every ~15 m on Salim, almost none on Mawlawi (FACT "few short trees"). Species GUESS: mulberry/ornamental, crown 3-4 m diameter, trunk 2.5 m. No palm avenue was confirmed; palms are NOT sourced - do not put a palm boulevard.
  - shop awnings (FACT) striped/solid canvas 1.5 m deep, 3 m above ground.
  - Salim Street median: NOT FOUND in any source. At 15 m there is probably none (GUESS). Wider modern ring roads elsewhere in Slemani do have medians; do not transfer them here.
- Surrounding massing: Mawlawi mostly 1-storey shops (FACT), 4 m tall with roll-down shutters; Salim has mixed 2-6 storey concrete blocks and hotel towers (GUESS). Skyline towers in the city: Grand Millennium Sulaimani 150 m, 38 floors, "on its own hill" (https://www.skyscrapercenter.com/building/grand-millennium-hotel/22764) - far from Sara Square; use as distant backdrop only.
- Confidence: medium for widths (two independent papers), low for everything else.

## Mosque finials (alem)
Every mosque dome and minaret ends in an **alem**, never a plain rod with a flat disc (that read as a cross from afar).
Design: slender gold rod, two stacked gold spheres (larger below), and a flat crescent whose horns open **upward**,
its face turned toward the qibla (bearing 205 degrees from Slemani). Shared layout and numbers: `ALEM` /
`alemLayout` in `src/content/landmarkModels.ts`. `tools/city/09-landmarks.ts` bakes it for new builds. Until the next
bake, `src/game/world/MosqueFinials.ts` finds the old gold rod-and-disc finials in each loaded chunk (prop-style
vertices in gold, grouped in plan, taller than 0.9 m; the flag-mast ball is shorter and stays), drops their
triangles and places the alem at 1.3 times the old finial height. After a re-bake it replaces the baked alem with the
same model, so it can be removed once that is verified.

## great_mosque

Great Mosque (Mizgawti Gawra, also Sheikh/Kak Ahmad Mosque), 35.5580 N 45.4404 E.
- Footprint & massing: site area 6,000 m2 (https://shafaq.com/en/Kurdistan/the-great-mosque-of-sulaymaniyah-opens-its-doors-again ; Wikipedia summary https://en.wikipedia.org/wiki/Great_Mosque_of_Sulaymaniyah). Prayer hall holds 2,000+ worshippers (FACT). Entered from a northern portal into a courtyard (FACT, via Wikipedia summary). Baban family mausoleum attached; tomb of Haji Kaka Ahmad inside; shrine of Mahmud Barzanji (FACT). Plan: 6,000 m2 incl. courtyard -> GUESS building 45 x 40 m prayer hall block + courtyard ~35 x 30 m on the north side.
- History affecting look: founded 1784, completed 1785 by Ibrahim Pasha Baban; originally mud brick; minaret added 1880 under Abdul Hamid II; rebuilt in brick with same layout in 1940/1950/1968; restored again and reopened (ANZU Enterprises, about a year of work, PUK president Bafel Talabani) (https://channel8.com/english/news/23118). Therefore the current look is a modern restoration "to traditional form", not an 18th c. original.
- Roof/domes: FACT two domes. GUESS: one large main dome over the prayer hall (r = 8 m hemisphere-ish, slightly pointed) on an octagonal/round drum 3 m high; one smaller dome (r = 4 m) over the Baban mausoleum / Kak Ahmad tomb. Dome colour GUESS: light grey-green/ochre lead-look #9DB0A5 or plain brick-orange; unverified.
- Minarets: FACT two minarets (one dated 1880). GUESS: slender cylindrical/polygonal shafts 30-35 m tall, base 2.5 m diameter tapering to 2 m, one balcony at ~24 m, cone cap + finial, brick banding. Place at the NW and NE corners of the hall. Height is GUESS.
- Walls/materials/colours: FACT brick rebuild. GUESS colours: brick #B98A63 walls, cream stone trim #E4D8BF, dome/roof #8FA7A0.
- Openings: GUESS rhythm - pointed-arch windows 1.2 x 2.4 m, spacing 3.5 m, two tiers (lower rectangular, upper arched); main portal pointed arch 3 x 5 m on the north side. Count not found.
- Ornament/signage: sources say "geometric patterns" (summary only). GUESS: tile band of turquoise/blue geometric panels over portal; Kurdish/Arabic calligraphic band.
- Surroundings: market (sweets, rugs) around the mosque near Mawlawi St (https://www.millenniumhotels.com/en/attractions/middle-east/sulaimani/bazar-of-sulaymaniyah/); dense 1-2 storey shops around, narrow lanes, bazaar roofs.
- **Modelling recipe** (all GUESS dims):
  - prayer hall box 40 x 30 x 9 m, brick #B98A63, flat roof edge + parapet 0.8 m.
  - main dome: sphere cap r=8 m on drum cyl r=8 h=3, colour #8FA7A0; finial 2 m gold-ish #C9A24A.
  - mausoleum box 10 x 10 x 7 m + dome r=4 on drum h=2, same colour.
  - 2 minarets: cylinder r=1.25 h=30, balcony cyl r=2 h=0.6 at y=24, top cone r=1.4 h=4, colour #D9CBB0 shaft with brick band #B98A63 every 3 m.
  - courtyard 35 x 30 m paving #CFC7B5, central ablution basin octagon r=2.5 m, arcade of 3.5 m arches on 3 sides (GUESS).
  - north portal: 4 x 6 m recessed pointed arch.
- Confidence: medium on composition (2 domes, 2 minarets, brick, courtyard, attached mausoleum), low on every dimension/colour.
- Sources: https://en.wikipedia.org/wiki/Great_Mosque_of_Sulaymaniyah ; https://www.kupi.com/en-ae/explore/iraq/sulaymaniyah/mzgwty-gwry-slmany ; https://channel8.com/english/news/23118 ; https://shafaq.com/en/Kurdistan/the-great-mosque-of-sulaymaniyah-opens-its-doors-again

## sara_square

Sara Square / Saray Azadi (Freedom Square; also Bar Darki Sara = Sara Gate Square; Maidani Azadi), 35.5570 N 45.4430 E.
- FACT: square in the old-town centre created with the city in 1784 by Ibrahim Pasha Baban; address 1 Goran Street; bazaar streets off Mawlawi and Kawa lead into it; area is pedestrian-friendly with cafes and shops; used for demonstrations and festivals (https://en.wikipedia.org/wiki/Saray_Azadi ; https://www.kupi.com/en-ae/explore/iraq/sulaymaniyah/sara-square).
- FACT (weak, evendo summary): sculptures/monuments, trees and a fountain in/around the square (https://evendo.com/locations/iraq/hawler/landmark/sara-square). UNVERIFIED which objects and where. Clock tower or gate: nothing found; "Bar Darki Sara" name implies a historic gate in front of the Saray - GUESS only.
- Saray (Sara) building: FACT two floors, 43 rooms, built 1926 (earlier 1784 seat of Baban emirs, later government seat under Sheikh Mahmud), mud-brick, central courtyard, many arched doorways and windows, traditional Kurdish decoration; restored/reconstructed and now a cultural centre/museum with cafe-restaurant (https://pukmedia.com/EN/GalleryDetails/4038 ; summaries via search). "Cultural Sara Restaurant and Cafe" is men drinking tea and playing games.
- Footprint & massing: GUESS 60 x 50 m courtyard-type block, 2 storeys, 8 m eaves, flat parapet roof with 0.9 m parapet; courtyard 25 x 20 m. 43 rooms / 2 floors -> ~21 rooms per floor, i.e. about 8-10 bays on the long sides.
- Walls/materials/colours (GUESS): plastered/mud-brick tan #C8A982, darker brick-red base course #8E5A3C 1 m high, timber doors #5B3A22.
- Openings (GUESS): ground floor round-arched openings 1.4 x 2.6 m every 4 m forming an arcade; upper floor paired arched windows 0.9 x 1.6 m with timber shutters, one per bay.
- Ornament: Kurdish motifs inside; outside GUESS: brick corbelling at the parapet, one arched main gate 4 x 5 m facing the square.
- Surroundings: GUESS square ~70 x 70 m, hard paving #BDB6A6 stone/concrete tile, a few shade trees in round planters, benches, teahouses on the edges with plastic chairs and awnings, shopfronts on the other sides; 1-3 storey modern shops.
- **Modelling recipe** (GUESS dims):
  - plaza plane 80 x 70 m paving #BDB6A6 with a darker inset ring #9C968A.
  - Saray block: outer box 60 x 45 x 8 m, hollow courtyard 24 x 18 m; plaster #C8A982; base band h=1 #8E5A3C; arcade: 12 arches (3 per short side excluded) 1.4 x 2.6 m on long facade; upper windows 12 x 0.9 x 1.6; parapet 0.9 m.
  - main gate: arch 4 w x 5 h, timber doors #5B3A22.
  - 6 trees (mulberry) r_crown=3 trunk h=2.5; 8 bench boxes 1.8 x 0.5 x 0.45.
  - optional fountain: round basin r=2.5 m h=0.5 m; centre jet. (only if source confirmed - UNVERIFIED).
- Confidence: medium on the Saray (two floors, 43 rooms, arches, mud-brick, courtyard), low on square layout.
- Sources: https://en.wikipedia.org/wiki/Saray_Azadi ; https://pukmedia.com/EN/GalleryDetails/4038 ; https://www.kupi.com/en-ae/explore/iraq/sulaymaniyah/sara-square ; https://me-t.org/young-scholars/articles/Slemani-Sara-A-Journey-through-History ; https://www.researchgate.net/figure/The-Satellite-view-of-the-Sulaymaniyah-city-in-1919-Saray-Square-and-Saray-building-with_fig2_361532014

## grand_bazaar

Grand Bazaar, Sulaymaniyah (the real heart is the covered part between Mawlawi and Kawa streets).
- FACT: about 1.5 km along Mawlawi and Goran streets from the Palace Hotel to Ibrahim Pasha Street; covered section "dark narrow alleys", tiny shops, stalls, street vendors, smells of spices and kebabs; roof of corrugated metal over narrow paths is reported for the covered part (https://www.millenniumhotels.com/en/attractions/middle-east/sulaimani/bazar-of-sulaymaniyah/). The "corrugated metal" phrase came from a search summary and may be copied from the Erbil Qaysari description: UNVERIFIED for Slemani.
- Streets around it named in sources: Mawlawi, Kawa, Goran, Sabunkaran, Bekas, Peeramerd. Goods: sweets, rugs, spices.
- Footprint & massing (GUESS): grid of alleys 3-4 m wide, shop frontages 3 m x 3 m deep, 3.5 m high, one storey; rows face each other across the alley.
- Roof: GUESS ribbed corrugated sheet #8A8F92 over steel trusses at 4.5 m height, with 0.5 m translucent strips (daylight) every 6 m; hanging cables, handwritten and printed shop signs, awnings of coloured tarp (#C8412B, #2F6EA6, #E0B93A).
- Walls: painted plaster #D8CFBC, grey roller shutters #7B7F82, stone/concrete floor #8F8B84.
- Ornament/signage: Arabic/Kurdish flex signs 2.5 x 0.6 m over each shop, rugs hung outside, produce stacked on crates in front.
- **Modelling recipe** (GUESS): alley module 4 m wide x 30 m long; both sides shop boxes 3 w x 3.5 h x 3 d with a 2.5 x 2.5 opening; roof slab 4.6 x 30 at y=4.5, tilt 2 deg, plus ribs every 1 m (box 0.05 x 0.1); every 6 m a skylight strip 4 x 0.5. Add 20 sign planes per module with random colours. Cross alleys every 30 m.
- Confidence: low-medium (layout facts yes, look guessed).
- Sources: https://www.millenniumhotels.com/en/attractions/middle-east/sulaimani/bazar-of-sulaymaniyah/ ; https://www.youtube.com/watch?v=VCuRreCx7w0 (video, not read) ; https://en.wikivoyage.org/wiki/Sulemania

## shaab_teahouse

Chaikhana-y Sha'b / Chaykhanay Sha'ab (People's Teahouse), Kawa Street, opened 1950.
- FACT: on Kawa Street, open 6 am-7 pm; "wedged between a shoe shop and a men's clothing stall", entered through a narrow, run-down doorway that leads down a dark corridor into a windowless dimly lit smoky hall (Al Jazeera 2015, https://www.aljazeera.com/features/2015/10/25/the-democratic-republic-of-the-peoples-teahouse). Interior: old photographs and portraits of poets, actors, politicians on the walls; wooden doors; neatly arranged wooden benches; tea in tulip-shaped glass "istikan" cups (https://www.middleeasteye.net/features/ancient-teahouses-wine-and-jazz-day-iraqs-sulaimaniyah ; https://www.thenationalnews.com/lifestyle/travel/liberal-sulaimaniyah-is-a-cultural-beacon-for-iraq-s-creative-class-1.372744). Once unofficial PUK HQ, peshmerga lodging, anti-Baath printing press.
- Footprint & massing: GUESS street frontage only 2.5-3 m (a doorway), hall behind ~8 x 20 m, ceiling 3.5 m; so externally it is just a narrow door between two shops.
- Walls/colours: GUESS interior walls #CDBF9F smoke-stained, wooden benches #6B4A2E, dark ceiling #4A3B2C, tile or concrete floor #8C8478.
- Ornament/signage: framed photos (60 x 40 cm), a samovar/tea counter at the back with glass istikans on saucers; signage GUESS: modest painted board over the door in Kurdish.
- Surroundings: Kawa Street shops, bazaar crowd.
- **Modelling recipe** (GUESS): facade slice 3 w x 4 h between two shopfronts: door 1.2 x 2.2 #5B3A22, small sign 1.5 x 0.4; interior optional: box 8 x 3.5 x 20, benches 0.4 x 0.45 x 2 in rows along both walls with 0.7 m tables, 20 wall photo planes, counter 3 x 1 x 1.
- Confidence: medium on interior description, low on exterior dims.
- Sources: https://www.aljazeera.com/features/2015/10/25/the-democratic-republic-of-the-peoples-teahouse ; https://www.middleeasteye.net/features/ancient-teahouses-wine-and-jazz-day-iraqs-sulaimaniyah ; https://mei.edu/publication/iraqi-kurdistan-theres-more-just-tea-brewing-teahouse/

## sulaimani_palace_hotel

Sulaimani Palace Hotel, head of Salim/Mawlawi streets; faces Public Park.
- FACT: built 1970 by Kurdish engineer Hasib Salih on 8,000 m2 (plot), 4-star, about 60 rooms (48 rooms + 12 suites), restaurants Talar (ground floor) and Demin (top floor) -> it is a tall-ish block with a top-floor restaurant; ~8 min walk across Mawlawi to the old central market (https://kogaa.com/listings/sulaimani-palace-hotel/ ; https://kurdistanboards.com/sulaimani-palace-hotel-t4099.html). A Wikimedia Commons photo exists ("Sulaimani Palace Hotel Building in Sulaymaniyah.JPG", https://commons.wikimedia.org/wiki/File:Sulaimani_Palace_Hotel_Building_in_Sulaymaniyah.JPG) but its description could not be read.
- Footprint & massing: GUESS a 1970s modernist slab/tower: 60 rooms on ~6-8 floors above a 2-storey podium; slab 45 x 14 m, 26 m high (8 floors x 3.2 m) on podium 60 x 40 x 8 m.
- Roof: flat, rooftop restaurant volume slightly set back with glazing, GUESS water tanks/antennas.
- Walls/colours (GUESS): off-white/cream concrete #D9D3C4, dark window bands #3D4A52, balcony slabs light grey #B9B7B0; podium clad in stone #C2B59B.
- Openings: GUESS strip windows with horizontal balcony lines, 3 m bay module, 15 bays on the long face.
- Ornament/signage: roof or fascia sign "Sulaimani Palace" in English + Kurdish/Arabic (GUESS, lit at night).
- Surroundings: Public Park directly across Salim Street (FACT), roundabout/junction where Mawlawi starts, bazaar entrance.
- **Modelling recipe** (GUESS): podium box 60 x 8 x 40 #C2B59B; slab 45 x 18 x 14 offset to street, #D9D3C4; horizontal window bands: every 3.2 m a dark band h=1.3; balcony ledges 1 m deep every floor; roof restaurant box 25 x 3.5 x 12 set back 3 m, glazing #3D4A52; sign plane 12 x 1.5 on roof edge, emissive white.
- Confidence: low (history/capacity fact; form GUESS).
- Sources: https://kogaa.com/listings/sulaimani-palace-hotel/ ; https://kurdistanboards.com/sulaimani-palace-hotel-t4099.html ; https://commons.wikimedia.org/wiki/File:Sulaimani_Palace_Hotel_Building_in_Sulaymaniyah.JPG

## sulaimani_museum

Sulaymaniyah Museum, Salim Street.
- FACT: founded 14 July 1961 in a small Shorsh-district building; moved in 1980 to a large building "in the heart of Salim Street"; building 6,000 m2, one storey; one small hall (recently renovated by UNESCO) plus two large long halls joined by a square open lecture hall (https://en.wikipedia.org/wiki/Sulaymaniyah_Museum ; https://www.pukmedia.com/EN/Details/68833 ; https://www.kurdish-history.com/post/sulaymaniyah-museum). Second-largest museum in Iraq; holds the Assyrian/Babylonian/Sumerian collection.
- Footprint & massing: GUESS H-/double-bar plan: two halls 60 x 20 m joined by a 20 x 20 m open-air lecture court, ~6,000 m2 total (probably includes grounds). One storey, 8 m tall (high halls).
- Roof: GUESS flat, low parapet; maybe skylights.
- Walls/colours: GUESS stone-clad or plastered #D7CBB1 with darker base #9A8C75; blue/grey glazed doors.
- Openings: GUESS few windows; main entrance with large glass doors under a flat canopy 12 m wide; sculpted replicas (lamassu, reliefs) near the entrance is plausible (GUESS).
- Surroundings: Salim Street frontage with small forecourt, railings, trees.
- **Modelling recipe** (GUESS): two boxes 60 x 8 x 20 spaced 20 m apart, joined by a 20 x 8 x 20 wall-ring around an open court; entrance canopy 12 x 0.4 x 5 at 4.5 m height; forecourt paving 40 x 12; sign plane "Slemani Museum" 8 x 1.
- Confidence: low-medium (plan structure and size sourced, appearance unknown).
- Sources: https://en.wikipedia.org/wiki/Sulaymaniyah_Museum ; https://www.pukmedia.com/EN/Details/68833 ; https://www.kurdish-history.com/post/sulaymaniyah-museum

## public_park

Public Park (Parki Gishti / Bakhi Gshty), Salim Street opposite the Palace Hotel.
- FACT: built 1937, oldest public park in modern Slemani; 7.1 acres (~2.9 ha); statues of 4 officers plus poets and artists; children's playground (https://www.tripadvisor.com/LocationPhotoDirectLink-g659508-d17438247-i393788084-Bakhi_Gshty-Sulaymaniyah_Sulaymaniyah_Province.html ; https://www.mypacer.com/parks/235161/public-park-sulaymaniyah). Statues of poets Nali, Mawlawi, Mahwi, Sherko Bekas exist in the park (Commons file names: Nali "in general garden of Sulaymaniyah", Mawlawi, Mahwi; https://en.964media.com/49288/). Description from travel text: full of tea drinkers, youngsters and musicians, an avenue of busts of famous poets (https://www.travelwithpedro.com/sulaymaniyah-iraqi-kurdistans-cultural/).
- Footprint & massing: ~2.9 ha -> GUESS 170 x 170 m, or 200 x 145 m, fronting Salim Street.
- Surfaces (GUESS): paved paths 3 m wide #BDB6A6 in a grid + diagonal; lawn #6C8F45; shade trees (plane/pine/cypress) crown 6 m; benches; low iron fence #2F3436 with stone piers.
- Statues (FACT existence, GUESS size): bronze/dark busts on 1.8 m stone plinths along the poet avenue; 4 officer statues full-figure 2.5 m on 2 m plinths (dark bronze #4A3F35, plinth #B7B1A3). Fountain: nothing confirmed (UNVERIFIED).
- **Modelling recipe** (GUESS): ground plane 180 x 160 lawn; path cross 3 m; tree grid 8 m spacing, ~60 trees; 4 officer statues (plinth box 1.5 x 2 x 1.5 + capsule 0.6 x 1.8); 10 busts along main path (plinth 0.8 x 1.5 x 0.8 + sphere r=0.3 head); playground corner 20 x 20 with 3 swing/slide boxes; teahouse kiosk 6 x 3.5 x 6; fence along Salim.
- Confidence: medium on contents, low on layout.
- Sources: see links above.

## azadi_park

Azadi Park (Freedom Park), Shireen Street side; former Ba'ath military base turned park after 1991 (https://www.tripadvisor.com/Attraction_Review-g659508-d17426890-Reviews-Azadi_Park-Sulaymaniyah_Sulaymaniyah_Province.html ; https://www.kupi.com/en/explore/iraq/sulaymaniyah/azadi-park).
- FACT: several gardens, a restaurant, a small lake, sports areas, playgrounds, walking paths, flower beds, sculptures incl. a monument to poet Sherko Bekas; the Kurdistan Region flag flies on a prominent flagpole (https://www.gettyimages.com/detail/photo/flag-of-kurdistan-region-in-azadi-park-sulaymaniyah-royalty-free-image/861970296 ; https://www.flickr.com/photos/kurdistan_rawa/3180028516).
- Flagpole height: NOT FOUND. (The 63 m "tallest in Iraq" pole is in Erbil Ankawa, NOT here: https://thenewregion.com/posts/5708.) GUESS 35 m steel pole, flag 6 x 4 m: red/white/green horizontal stripes with a 21-ray golden sun in the white band (flag design is a FACT of the Kurdistan Region flag; colours #D8232A, #FFFFFF, #278E43, sun #FDC30B).
- Love statue: FACT "Love and Culture" by Zirak Mira, 9 m high, 4.5 t, two lovers on a knife edge: a huge knife standing butt-down, blade up, a male figure on one foot on the tip holding a woman in his arms above the point (https://www.rudaw.net/english/kurdistan/120820182). Location: about 10-15 min walk from Azadi Park toward the Grand Mosque (https://evendo.com/locations/iraq/sulaymaniyah-governorate/attraction/love-statue); NOT inside the park. Material GUESS steel/bronze, dark metal #3C3F42 knife with bronze-coloured figures #8A5A33.
- Footprint & massing: GUESS park 400 x 250 m; lake 80 x 40 m kidney shape; restaurant 20 x 12 x 6 near the lake; footpaths 3 m.
- **Modelling recipe** (GUESS): lawn plane; lake plane 80 x 40 at y=-0.3, water #4F8FA3, stone edge 0.4 m #B7B1A3; flagpole cylinder r=0.25 h=35 #C9CDD0 on 3 m round concrete base r=2, flag plane 6 x 4 at top; Love statue: knife = tapered box 0.6 x 6.5 x 0.15 on its butt (blade up), figures = 2 capsules r=0.3 h=1.8 at the tip; 80 trees; 2 playground areas; restaurant box.
- Confidence: medium on contents, low on layout; high on Love statue size.
- Sources: above plus https://www.rudaw.net/english/categories/kurdistan/1025338

## amna_suraka

Amna Suraka ("Red Security") museum - former Mukhabarat/General Security HQ, now a memorial to Kurdish victims of Anfal and Ba'ath repression. Describe and model with restraint: no gore, no signage text beyond the museum name, no figures.
- FACT: multi-storey administrative building of red and brown bricks; high perimeter walls meeting the surrounding streets, barbed wire on top, raised guard posts at every corner; walls and building scarred by bullet holes and rubble; the building is structurally intact but gutted (https://www.atlasobscura.com/places/amna-suraka-prison ; https://www.slemanimuseum.org/amna-suraka-red-museum/). Built 1979-1985 depending on source, held until 1991 uprising, museum opened 2003 (https://en.wikipedia.org/wiki/Amna_Suraka).
- Courtyard: a T-55 tank and a MiG-21 fighter jet sit as static objects, plus other disused tanks and helicopters and an administrative building (https://dontstopliving.net/saddam-husseins-house-of-horrors-my-trip-to-amna-suraka-red-security-complex-sulaymaniyah-kurdistan-iraq/). Hall of Mirrors (interior): ~182,000 mirror shards, ~4,500-5,000 bulbs (interior; skip in exterior model).
- Footprint & massing (GUESS): compound 150 x 100 m; walls 5 m high; main block 4 storeys 60 x 18 m, 14 m tall; separate smaller buildings; corner towers 6 m tall octagonal/box guard posts on top of wall corners.
- Colours: brick red/brown #8F4A36 / #6E4332 (FACT red & brown brick), concrete wall cap #8D8C86, barbed wire dark #2A2A2A, bullet-hole pockmarks as small dark decals.
- Openings: GUESS regular punched windows 1.2 x 1.5 m every 3 m, many broken/black voids; no glass.
- **Modelling recipe** (GUESS): perimeter wall box 150 x 5 x 0.5 ring #8D8C86 with 0.6 m barbed-wire strip (thin dark boxes) and 4 corner guard posts 2.5 x 2.5 x 2.5 on 4 m posts; main block 60 x 14 x 18 brick #8F4A36 with 4 rows of 20 window voids; gate 6 x 5 on one side; courtyard: tank (box 7 x 2.3 x 3 + turret cyl r=1.1 h=0.8 + barrel cyl r=0.06 L=4), MiG-21 (fuselage cyl r=0.6 L=14, delta wing box 7 x 0.1 x 5, tail fin) in dark green-grey #5E6558, a few helicopters optional.
- Confidence: medium on exterior elements (red brick, walls, wire, corner posts, tank, MiG-21), low on dimensions.
- Sources: https://en.wikipedia.org/wiki/Amna_Suraka ; https://www.atlasobscura.com/places/amna-suraka-prison ; https://www.slemanimuseum.org/amna-suraka-red-museum/ ; https://www.kupi.com/en/explore/iraq/sulaymaniyah/red-prison-museum

## sulaymaniyah_stadium

Sulaymaniyah Stadium (Slemani Stadium), home of Sulaymaniya FC.
- FACT: multi-use stadium, capacity 15,000, grass pitch, first stadium in the Kurdistan Region approved by AFC (2017), hosted pro-independence rallies (https://en.wikipedia.org/wiki/Sulaymaniyah_Stadium ; https://www.wikiwand.com/en/Sulaymaniyah_Stadium). Separate "Newroz Stadium" (12,000 under construction in a forum thread) exists - do not confuse (https://en.wikipedia.org/wiki/Newroz_Stadium).
- No architectural description found (stands, roof, colours). All below is GUESS.
- Footprint & massing: oval bowl ~170 x 140 m outer; pitch 105 x 68 m; two-tier or single-tier stands 14,000-15,000 seats, bowl 15 m high at rear, main stand with cantilever canopy over the west (grandstand) side.
- Colours: concrete #BFBBB2, seats in club colours - Sulaymaniya FC colours are not confirmed (UNVERIFIED), use blue #2B5FA8 and white; floodlight masts 4 x 35 m.
- **Modelling recipe** (GUESS): pitch 105 x 68 #4F8A3A with white lines; running track optional ring 8 m wide #B5523B; stand = 4 tilted slabs, rise 0.45 m per row x 40 rows to 15 m, 25 m deep; canopy on grandstand 20 m deep at 18 m height #D5D5D0; 4 lighting masts 35 m with 12-lamp head; perimeter wall 2.5 m and ticket gates.
- Confidence: low (capacity only).
- Sources: https://en.wikipedia.org/wiki/Sulaymaniyah_Stadium ; https://www.wikiwand.com/en/Sulaymaniyah_Stadium

## family_mall

Family Mall Sulaymaniyah, Baban Street (outside the old centre; large modern block).
- FACT: largest mall in Kurdistan; reported 200,000-230,000 m2 site, ~104,000 m2 gross built-up, ~60,000 m2 leasable; 3 levels; main facade 350 m long with a kinetic curtain wall clad in thin aluminium sheets that individually flutter in the wind (rippling effect); linear rectangular gallery connected to a central atrium with glass dome roof; "traditional and modern elements"; designed by LDRS Chehab & Partners (https://www.ldrs-co.com/residential-commercial/family-mall-sulaymaniyah ; https://www.ldrs-co.com/home/project-two-wes9k ; https://evendo.com/locations/iraq/sulaymaniyah/landmark/family-mall). Carrefour anchor (https://hexagroup.net/projects-single.php?project_id=34).
- Footprint & massing: 350 m long facade; gross 104,000 m2 over 3 levels -> ~35,000 m2 footprint -> GUESS 350 x 100 m block, 18 m tall. Parking lots around.
- Roof: flat with central glass dome (GUESS r=12 m on a 6 m drum; matches "central atrium with glass dome").
- Walls/colours: facade GUESS silver/champagne aluminium #C9CBCC with slight gradient; ground-level glazed band #4B6A7A; dark entrance portals.
- Ornament/signage: huge "FAMILY MALL" lettering over main entrance (brand name; colours not found, GUESS).
- **Modelling recipe** (GUESS): body box 350 x 18 x 100; facade layer of 3,500 vertical panels 0.4 x 14 x 0.02, each with small random Y-rotation animated by sine(time+x) (+/-12 deg); dome hemisphere r=12 translucent #A9C7D6 at centre; 3 entrance canopies 30 x 0.5 x 15; sign plane 40 x 4; surface parking 3 x 80 x 50 m #4A4A4C.
- Confidence: high on facade concept and size class, low on colours.
- Sources: https://www.ldrs-co.com/residential-commercial/family-mall-sulaymaniyah ; https://evendo.com/locations/iraq/sulaymaniyah/landmark/family-mall

## salim_street

Salim Street boulevard (jadday Salim).
- FACT: ~15 m wide, ~1 km, entrance to the centre; clean, well lit, hotels (Rotana, Ramada) and ATMs, Public Park and Palace Hotel, Sulaymaniyah Museum, Slemani Public Library on it; night-time cafes and tea stalls, street food (Sources in "Street geometry"; https://www.facebook.com/SalimStreetSlemani/ ; https://www.hrs.com/en/hotel/1125827).
- Recipe: use the Street geometry cross-section. Add: lit hotel signs, ATM kiosks, tea stalls with small plastic stools on sidewalks at night, street lamps every 30 m. Median: none confirmed.
- Confidence: medium for width, low for the rest.

## other_landmarks

- Grand Millennium Sulaimani: 38 floors, 150 m, "on its own hill", 253 rooms, revolving restaurant (https://www.skyscrapercenter.com/building/grand-millennium-hotel/22764 ; https://www.hoteliermiddleeast.com/business/19688-253-room-grand-millennium-hotel-sulaimani-now-open). Tallest hotel in Iraq. Recipe (GUESS): stepped glass tower, 38 x 3.6 m, footprint 35 x 25, glass #5C7F96 with light-grey fins #CFCFCF, revolving restaurant disc r=14 h=4 at top. Confidence: medium on height, low on shape. Place on the hillside west/south of downtown (location UNVERIFIED).
- Slemani Rotana: 5-star on Salim Street (https://www.rotana.com/rotanahotelandresorts/iraq/sulaymaniyah/slemanirotana); form unknown - GUESS 12-16 floor glazed block.
- Jaff Towers (32 floors, 155 m) and City Towers/Chawi Towers: skyline high-rises (https://www.skyscrapercity.com/threads/sulaimaniyah-slemani-jaff-towers-32f-155m-complete.1373285/). Locations UNVERIFIED; use as skyline filler.
- Love and Culture statue (see azadi_park), 9 m, between Azadi Park and the Great Mosque.
- Kurd's Heritage Museum / old traditional houses: courtyard-houses, brick, before 1960 all houses had inner courtyards (https://sjes.univsul.edu.iq/article?id=406) - useful filler for old-quarter blocks: 1-2 storey, 8 x 12 m plots, flat roofs, brick/mud plaster #C9AE86, timber doors/window shutters.
- Downtown Slemani (mixed-use development with an office tower, 5 residential blocks, mall; SP Architects, designed 2023) - future project, not for the base game (https://spdo.com.tr/project/downtown-slemani/).

## Open gaps (need real photos or a human with Maps/Street View)
1. Great Mosque minaret heights/profile, dome colours and tile ornament.
2. Whether Sara Square has a fountain, clock, gate or monument, and its true dimensions.
3. Palace Hotel storey count and facade pattern (Commons photo not readable here).
4. Museum exterior; Stadium stand/roof; Azadi Park flagpole height.
5. Salim Street median/tree rows/lamp style; any palm trees (none confirmed).

## Implementation status (what the game currently builds — `tools/city/09-landmarks.ts`)

All landmarks sit on their **real map footprints** (Overture/OSM). Everything below that is not a FACT above is a GUESS
to be replaced from G's reference photos:

| landmark | built as | GUESSES to verify |
|---|---|---|
| Great Mosque | brick hall 10 m, arched windows; main dome (r ≤ 8.5 m) toward the south half + small mausoleum dome to the east; 2 minarets 33 m on the north corners | dome colour (teal-grey), dome/minaret sizes, minaret positions, brick tone |
| Neighbourhood mosques (44) | 8 m hall, arched windows, one dome on a drum, one minaret 16–30 m at a seeded corner | dome colour (turquoise-green), which corner the minaret is on |
| Saray (سەرا) | 2 storeys (8.6 m), plaster, arched arcade openings | plaster colour, arcade rhythm, courtyard (footprint has no hole in the data) |
| Sulaimani Museum | 7 m stone-clad block on its footprints | facade, entrance canopy |
| Amna Suraka | 4-storey red brick block; T-55 + MiG-21 south of the building | exact courtyard layout, wall/guard posts, building colour |
| Stadium | 10 tiers of stands on the long sides and ends, 4 floodlight masts 36 m | seat colours (blue/grey), canopy |
| Azadi Park flag | Kurdistan flag 9 × 6 m on a 32 m mast at the park centroid | mast height and exact location |
| Family Mall | 18 m, vertical-fin facade | kinetic facade pattern, dome |

## Research pass 2 (2026-10-07): Grand Millennium, Saray, bazaar — runtime models (ADR-028)

Method: WebSearch summaries only. WebFetch was egress-blocked for every page tried this time too (skyscrapercenter,
skyscraperpage, hoteliermiddleeast, rudaw, iraq-businessnews, nry.com.my, zarya.co, gulfconstructiononline,
serendipity.ae, millenniumhotels, alamy, wikipedia, virtualglobetrotting). No text source describes the tower's plan
or crown, and no photo could be opened, so the **shape is a reconstruction** (marked UNVERIFIED) — G please compare
with the screenshots and correct.

### grand_millennium (Grand Millennium Sulaimani, locally "Shari Jwan" / Shary Jwan)
- FACT: 150 m architectural height (spires counted, antennae not), 38 floors; tallest building in Sulaymaniyah and
  tallest hotel in Iraq; opened 2 March 2014 (PM ribbon, fireworks); 253 rooms (55 luxury suites, 7 executive suites,
  presidential suite); "39-storey" in the opening press release (count incl. a top level). Sources:
  https://www.skyscrapercenter.com/building/grand-millennium-hotel/22764 (via search summary) ;
  https://www.iraq-businessnews.com/2014/03/03/iraqs-tallest-hotel-opens/ ;
  https://www.hoteliermiddleeast.com/business/19688-253-room-grand-millennium-hotel-sulaimani-now-open
- FACT: "the blue-glass skyscraper towers over Sulaimani from a hill"; "on top of a hill about 50 m above street
  level overlooking the whole city"; hailed as "the 'Burj Al Arab' of Kurdistan" by the operator's CEO (a prestige
  comparison — it does NOT establish a sail shape). Sources: https://www.rudaw.net/english/kurdistan/03032014 ;
  hoteliermiddleeast (above).
- FACT: revolving restaurant ("360") at the tower's peak with a panoramic view; ballroom (750–800), auditorium
  (300–362), indoor and outdoor pools, tennis/squash courts → a large podium/base complex. Sources: same as above.
- FACT: address Bakhtiary (Bakhtiari Street), ~2.5 km from the centre; designed by Arkonsult Engineering
  Consultants (Abu Dhabi/Dubai); built by Zarya Constructions + Bina Al Ghad. Sources:
  https://www.amimagazine.global/Meeting-Event-Venues/Al-Sulaymaniyah-Iraq/Convention-Hotel/Grand-Millennium-Sulaimani-Hotel-p59771469 ;
  hoteliermiddleeast (above).
- FACT (map data): the baked Overture/OSM outline is an irregular **octagon ≈ 41 × 32 m**, long axis NW–SE (broad
  faces look NE and SW), centred at local (−3298, −1654) = 35.5718 N, 45.4064 E, beside a roundabout to its south.
  Measured in-game with a probe (see `src/content/landmarkModels.ts`).
- UNVERIFIED (reconstruction, from the outline + memory of skyline photos, not from a source): rounded/elliptical plan
  following the octagon; curtain wall of blue glass with light floor bands and vertical mullions; white frame members
  (a spine on each broad face, ribs on the narrow ends) that continue past the restaurant drum and lean in to meet at
  the spire, forming an open crown cage; round restaurant drum with outward-leaning glass; small glazed lantern; spire
  to 150 m with a red aviation light; 3-storey podium with porte-cochère on the roundabout side.
- Built as: `src/game/factories/createGrandMillenniumLandmark.ts` (spec `GRAND_MILLENNIUM`): podium 13 m, 34 hotel
  floors of 3.15 m to the main roof at 120 m, drum 121–129 m, crown to 134 m, ribs meet at 145 m, spire tip 150 m.
- Open questions for G: real plan shape (oval? lens? stepped?), whether the crown is a cage/arch, a solid pointed top
  or a disc; frame colour; night lighting colours; where the main entrance faces.

### saray (Sara building)
- FACT: two floors, 43 rooms; built 1926 on the site of the Baban rulers' government seat (1784); rebuilt under Sheikh
  Mahmud / British administration; recently restored by Sulaymaniyah Governorate and the Directorate of Antiquities;
  now a cultural centre; archaeological remains (a historic bathhouse) found in its **rear courtyard**. Sources:
  https://pukmedia.com/EN/Details/69315 ; https://www.pukmedia.com/EN/GalleryDetails/4038 ;
  https://www.pukmedia.com/EN/Details/79089
- FACT (map data): the baked outline is ≈ 60 × 45 m with **two courtyards** (≈ 9 × 12 m each); its long south face
  looks onto Sara Square.
- UNVERIFIED: plaster/brick tan walls, round arches, a ground-floor arcade on the square side and around the
  courtyards, string course between floors, parapet with brick dentils.
- Built as: `src/game/factories/createSarayLandmark.ts` (spec `SARAY`).

### sara_square, grand_bazaar entrances
- Nothing new found beyond the first pass: the square's fountain / trees / monuments remain UNVERIFIED (single weak
  summary), so **no square dressing was added**. Covered bazaar (Qaysari) between Mawlawi and Kawa streets; the
  Columbia "Mapping Mesopotamian Monuments" archive has 2017 photos "Central Souk, square south of Mawlawi Street"
  (https://mcid.mcah.columbia.edu/node/91966) — could not be opened; entrance gate form unknown.

### saray — hand-built model (2026-11-11)
- Photos (Bing image search, ~10 views of the square side, the corner pavilions and the garden): two storeys of
  yellow brick on a rubble-stone base; square side = round-arch arcade (keystones, cut-stone soffits) under a
  recessed loggia between pilasters; projecting corner pavilions with rubble ground floors, raised parapets;
  string course, cornice, parapet, roof chimneys; brick-pillar railing and the equestrian statue in the garden
  (not modelled).
- Built by `tools/landmarks/build_saray.py` on the game footprint, exported with `tools/landmarks/export_landmark.py`,
  packed to `public/models/saray.glbz` (25k triangles, 107 kB). Blender file: ~/Documents/SlemaniLandmarks/Saray.blend.

### great_mosque — hand-built model (2026-11-11)
- Photos (~15 views: street front, courtyard, dusk, aerial): cream brick hall, teal pilaster strips, pointed-arch
  openings with teal reveals, tall pointed windows, blue tile frieze with white calligraphy (modelled as abstract
  marks, no text), teal main dome on a windowed drum + small teal domes, tall square minaret with a gallery and
  a round minaret with a blue tile balcony, teal onion caps.
- Hall footprint probed from the baked chunk mesh (style mosqueBrick); the bake's minarets stood on its north
  corners, so the model puts the entrance portal on the north front, square minaret east, round minaret west
  (sides UNVERIFIED). Alem crescents face the qibla (205°).
- `tools/landmarks/build_great_mosque.py` (+ `blender_kit.py`, headless `run.py`), 8.7k triangles, 64 kB.
  Fallback: `block` greybox (`createBlockLandmark`).

### amna_suraka — hand-built model (2026-11-11)
- Photos (~15: courtyard with the displayed tanks, stair towers, scarred end walls, perimeter walls): four
  storeys of ochre-red concrete, window bays between fins with deep concrete hoods, slit-windowed stair tower,
  chunky stepped parapet, bullet scars kept as the museum keeps them. Modelled plainly; no combat (zone rules).
- Footprint probed from the bake (style brickCompound, ~140 m north-west of the landmark's listed point, which
  the no-weapon zone is centred on: UNVERIFIED which is right). `build_amna_suraka.py`, 10.3k tris, 49 kB.

### sulaimani_museum — hand-built model (2026-11-11)
- Photos (~10 of the entrance): modernist low volumes in a pale stone-tile grid, dark stone tower panel with a
  large carved relief figure, deep canopy with a navy sign band (abstract gold marks, no text), glazed doors,
  wide steps and planter walls. Footprint = the baked block under the "Slemani Museum" map label; entrance on the
  west face toward the street (UNVERIFIED). `build_sulaimani_museum.py`, 2.7k tris, 12 kB.

### family_mall — hand-built model (2026-11-11)
- Photos (~10 aerial + entrance): long silver-panelled box, red curved drums on the road side, glazed central
  entrance, green-glass geodesic dome, white barrel-vault skylights, sign pylon (blank: no names or logos).
- Footprint probed from the bake (style mallFins, the only one; at x -1450..-1130, z 1576..1838).
  `build_family_mall.py`, 8.2k tris, 35 kB.

### sulaymaniyah_stadium — hand-built model (2026-11-11)
- Photos (~10: track-side, stands, aerial): concrete horseshoe terraces with red seat blocks, red running track,
  green pitch, main stand with a white truss canopy, lattice floodlight masts.
- The bake had procedural stands on the wrong rectangle with trees on the pitch; the override hides the baked
  horseshoe (stoneCommercial) and every plain prop inside the hull, and the model lofts terraces between the
  horseshoe's inner and outer edges, puts a standard 105 x 68 m pitch and a 400 m track on the masts' axis and
  re-uses the baked mast positions. `build_stadium.py`, 3k tris, 21 kB.

## magma_square — Magma Square (open-air mall, American University gate, Kirkuk road)

- Location 35.5724 N, 45.3530 E (Google Maps). Baked footprint: L-shaped block, 121.5 × 88 m along the road plus a
  49 × 34 m leg to the south-west, turned 13.6°. Terrain falls ~7.7 m to the south-west; plaza level groundY −61.3
  (flush with the east parking side), stone plinth down to −8.5 m.
- References: ~235 Google Maps visitor photos + satellite view in ~/Documents/SlemaniLandmarks/magma-square/.
- Modelled (tools/landmarks/build_magma_square.py, 47.6k triangles): cream stone two-storey shop blocks with glazed
  ground floors, white LED canopies over timber-slat soffits, louvred upper windows and red square niches; a grey
  metal rotunda with a white ring canopy; checkerboard plaza with 24 floor-fountain jets, wooden kiosks, stone
  planters with trees, café tables and patio heaters; string lights over the lanes; rooftop turf courts on the east
  blocks; white kids hall and five-a-side pitch in the leg; stone entrance tower and a shade-sail parking lot east.
  Plaza and lanes are walkable (collider floor). Sign panels are blank (no names or logos).
- Guesses: block heights (10.5–11.5 m), lane widths and kiosk count are from photos, not measured.
