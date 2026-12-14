# ADR-034: Day and night cycle driven by shared uniforms

Status: Accepted (2026-10-11, day/night sweep session; lead integrates).

## Context

The city had one fixed afternoon look: sun direction, sky, haze, exposure and colour grade were constants baked
into TSL node graphs and light objects (`content/lighting.ts`, `Sky.ts`, `PostFX.ts`). G asked for a living city.
Slemani at night is lively (teahouses, shops, Salim Street lights), and night has to look good on phones.
The 7,344 baked street lamps are merged into one static `props` mesh per chunk (ADR-030 worker merge), and
three.js puts the light count into its shader cache key, so thousands of real lights are out of the question.

## Decision

- **Pure model** (`game/world/TimeOfDay.ts`): game clock (`GameClock`, tunable day length), sun path for 35.56 °N
  on a chosen day of the year (declination + hour angle → x east / y up / z south), and a full moon that trails
  the sun by 12 h on a tilted path. The look is blended from **keys by sun elevation** (`content/timeOfDay.ts`,
  zod-validated): sky zenith / horizon / haze, sun glow, light colour and intensity, hemisphere light, exposure,
  cloud colours, stars and the colour grade. Dawn and dusk share keys, so the cycle is right on any day.
  The noon keys reuse `LIGHTING` and `POSTFX`, so the daytime look keeps one source.
- **Shared uniforms** (`game/world/nightUniforms.ts`): `SKY` (gradient, sun / moon direction, stars, clouds) and
  `NIGHT` (night factor, lights-on flag, lit-window share and glow, shop open share and glow, lamp glow, sky tint
  for glass reflections). Every material that reacts to the clock reads these nodes. `TimeOfDayRig` writes them
  once per frame, so the hours pass with **no shader recompiles and no new passes**.
- **One shadow-casting light**: the sun while it outshines the moon, then the moon. Its intensity is the difference
  of the two, so it is zero exactly where the direction flips and the shadows never jump. Its elevation is clamped to ≥ 10° so grazing shadows don't add acne.
- **Sky** (`Sky.ts`): gradient + glow + moon disc + hashed star field in the background node (one hash per sky
  pixel). The lowest band fades into a separate haze colour, which is the fog colour. At night the haze is darker
  than the sky glow above the horizon, so Goyzha and Azmar stay as silhouettes. Clouds are tinted by the time of day.
  The image-based light (High only) is re-baked when the sky has moved enough, at most every 4 s (at once after a
  probe's `setTime`). `SkyEnvironmentBaker` keeps its scene, material, PMREM generator and render target, so a
  re-bake compiles nothing and allocates no texture.
- **Grade and exposure** are uniforms in `PostFX` (`setGrade`), and `toneMappingExposure` is set per frame. Night is
  graded cool in the shadows and warm in the highlights, with higher exposure so it stays readable.
- **City lights**:
  - Facade material: the lit-window share follows the clock, with its own hash so curtained rooms glow too.
    Lit windows get a warm night glow. Daylit rooms go dark, and far facades show whole lit window cells that
    average out beyond ~1.3 km. The open-shop share follows the clock (the same low-hash shops stay open late),
    and shop interiors and backlit signs glow.
  - Street lamps are found in the merged props mesh by their unique head vertex colour:
    - Emissive heads on every tier.
    - Medium and High add one merged additive **light-pool** mesh and one billboard **halo** mesh for all loaded
      lamps, 2 draw calls in total. Both are hidden by day. They skip the scene fog (fog on an additive quad adds
      the haze colour over the whole quad) and fade by `HazeFog.factor` instead.
    - High adds 4 real point lights on the nearest lamps. The light count is fixed per tier, so there are no
      recompiles at dusk.
  - Low: emissive only.
- **Gameplay hook**: `nightLightsOn()` / `nightFactor()` for headlights and anything else that switches at dusk
  (the player car's headlights use it).
- **Probes** hold the clock at `TIME_OF_DAY.probeHour` (15:30, the old afternoon look) unless `?time=HH[:MM]`
  is given; `window.__shar.game.setTime(hours)` sets and holds it. Settings: day length (slow / normal / fast) and
  "freeze time of day" with an hour slider.

## Consequences

- Day cost is unchanged apart from a few uniform reads. Night adds 2 draw calls on Medium and High (pools,
  halos), and the clock step costs < 0.1 ms per frame.
- Anything that wants the sky colour must read `SKY` uniforms, not `LIGHTING.sky` constants. The old
  `SUN_DIRECTION` export stays as the default direction.
- Lamp detection depends on the lamp head vertex colour in `tools/city/11-chunk-bake.ts` (`unitLamp`). If that
  colour changes, `STREET_LIGHTS.headVertexColor` must change with it.
- Moon phases, weather, and per-lamp switch-on staggering are left for later.
