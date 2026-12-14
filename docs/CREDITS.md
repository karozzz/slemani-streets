# Credits & licenses

---

## Map data

**OpenStreetMap contributors** (ODbL 1.0, https://www.openstreetmap.org/copyright)
© OpenStreetMap contributors

**Overture Maps Foundation** (https://overturemaps.org)
Data under ODbL / CDLA-Permissive-2.0 per theme

**Microsoft Global ML Building Footprints** (CDLA-Permissive-2.0)
Via Overture buildings

**Overture places** (CDLA-Permissive-2.0; sources include Meta and Microsoft)
Used for landmark lookup in the city pipeline only

**Copernicus DEM GLO-30**
Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.

---

## Software

- three.js (MIT)
- Rapier — `@dimforge/rapier3d` 0.21.0 (Apache-2.0)
- vite-plugin-wasm 3.6.0 (MIT, build tool)
- three-mesh-bvh (MIT)
- miniplex (MIT)
- React (MIT)
- zustand (MIT)
- i18next / react-i18next (MIT)
- lil-gui (MIT)
- zod (MIT)
- hyparquet-compressors (MIT)
- hyparquet (MIT)
- geotiff.js (MIT)
- earcut (ISC)
- @gltf-transform (MIT)
- meshoptimizer (MIT)
- Noto Sans Arabic (SIL OFL 1.1) via @fontsource
- Roboto Medium (SIL OFL 1.1) via @fontsource/roboto — used only in the "Sign in with Google" button, as Google's branding guidelines require

---

## Art & audio assets

Footsteps: recorded steps from **Kenney, "Impact Sounds" 1.0** (https://kenney.nl/assets/impact-sounds), license
**CC0 1.0** — `public/audio/steps/{concrete,grass,wood,snow}_{0..4}.mp3`, converted from the pack's `footstep_*.ogg` to
mono 64 kbps MP3 (the synthesised step below stays as the fallback while they load).

No other third-party art or audio files. All other sounds (engine, horn, tyres, impacts, car doors, the fallback footsteps on asphalt / paving / earth / grass / stone, and the city ambience beds for roads, alleys, parks, the bazaar and quiet sacred zones, day and night) are synthesised at runtime with the Web Audio API (0 bytes of audio downloads); no call to prayer or recitation is used anywhere; all models (car, landmarks, lamps, trees, water tanks) are generated procedurally, except the Grand Millennium tower (`public/models/grand_millennium.glbz`, ADR-037): an original Blender model by the project owner, reconstructed from public reference photos, with no third-party geometry or textures, and the hand-modelled Slemani landmarks, pedestrian bodies, cars, weapons and street props (`tools/landmarks/build_*.py`, ADR-037), original Blender models built from public reference photos and OpenStreetMap outlines, also with no third-party geometry or textures. Trees (date palm, fan palm, mulberry, olive, eucalyptus, cypress, Aleppo pine — `src/game/world/treeModels.ts`) are procedural too; no CC0 tree models are used. Kenney / Quaternius / Poly Haven / ambientCG / Freesound CC0 assets will be listed here as they are added.

**ambientCG** (CC0 1.0, https://ambientcg.com, https://docs.ambientcg.com/license/): surface textures in
`public/textures/surfaces_*.ktx2` (ADR-044, built by `tools/textures/build_surfaces.py`, 1K-JPG sets resized to 512;
their Displacement maps at 256 for the parallax height array, ADR-046): Bricks053, Ground109, Plaster003, Bricks043,
PavingStones111, Asphalt031, Concrete034, Wood060, Grass001 (lawns and park grass).

### Realistic characters (ADR-045, behind `?chars=real`)

- **MakeHuman system assets** — base mesh, targets, skins (young caucasian male / female, tinted), clothes
  `male_casualsuit01`, `female_elegantsuit01` (blouse only), `shoes01`, `shoes04`, hair `short02`, eyebrows
  `eyebrow001` / `eyebrow010`, eyelashes `eyelashes01` / `eyelashes02`, `low-poly` eyes: **CC0 1.0**, © 2020 Data
  Collection AB, Joel Palmius, Jonas Hauquier (http://www.makehumancommunity.org). Baked into
  `public/models/characters/*.glbz` and `*.ktx2`.
- **MPFB2** 2.0.18 (GPL-3.0-or-later) — Blender extension used offline to build the bodies; not shipped.
- Crowd variety (same CC0 pack and licence): hair `short01`, `short03`, `short04`, `long01`, `braid01`, `bob01`,
  `ponytail01`. Moustache and beard are the build script's own (a lifted copy of the CC0 face with a procedural
  texture).
- The headscarf and long skirt are original geometry and procedural fabric made by the build script.
- **Basis Universal** transcoder (Apache-2.0, via three.js examples) at runtime; `basisu` (Apache-2.0) offline.

### Voice (spoken Sorani dialogue — ADR-035)

- **Model:** Meta AI, _Massively Multilingual Speech_ (MMS) text-to-speech, VITS models — Pratap et al., "Scaling
  Speech Technology to 1,000+ Languages" (arXiv:2305.13516). Weights licensed **CC-BY-NC 4.0** (attribution,
  **non-commercial**). The voice clips in `public/voice/ckb/` are generated offline from these weights and carry the
  same non-commercial restriction. Shar has no monetization; any commercial use would need the clips regenerated
  with a differently licensed model.
- **Status:** no clips are committed yet. The Sorani (`ckb`) checkpoint is still to be confirmed by G (see
  `docs/sweep/voice.md`). If a community fine-tune is chosen, its author and license will be listed here.
- **Tools (offline only, not shipped):** pyworld / WORLD vocoder (modified BSD), pyloudnorm (MIT), Hugging Face
  Transformers (Apache-2.0), PyTorch (BSD-3-Clause), FFmpeg + libopus (LGPL / BSD).

---

## References (ideas only, no code copied)

- StreetRove (MIT)
- Sketchbook (MIT)
- Streets GL (MIT)
- donmutti/gta (no license — reference only)
- Godot demo projects (MIT)

## Surface textures (2026-11-11)
