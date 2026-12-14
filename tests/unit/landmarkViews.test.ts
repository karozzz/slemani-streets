import { describe, expect, it } from 'vitest';
import { LANDMARK_PLACES } from '../../src/content/map';
import { ARRIVAL_PITCH_MAX, checkView, inFrame, proj, viewTarget } from '../../tools/landmarks/views';

/** The player arrives on or in these (Citadel top, a park, the bazaar lane): there is no "facing the place" view. */
const INSIDE = new Set(['erbil_citadel', 'shar_park', 'qaysari_bazaar', 'sami_abdulrahman_park']);

// Landmark markers are placed per city; Slemani's are not placed yet (see landmarkMap.test.ts).
describe.skipIf(LANDMARK_PLACES.length === 0)('landmark arrival views', () => {
  it('frames every landmark top to base, unblocked by baked buildings', async () => {
    for (const p of LANDMARK_PLACES) {
      const v = p.landmark?.view;
      if (!v || INSIDE.has(p.id)) continue;
      expect(v.pitch, `${p.id}: arrival pitch`).toBeDefined();
      const pitch = v.pitch ?? 0;
      expect(pitch, p.id).toBeLessThanOrEqual(ARRIVAL_PITCH_MAX);
      const at = proj.toLocal(v.lat, v.lon);
      const c = await checkView(await viewTarget(p), at.x, at.z, v.heading, pitch);
      expect(Math.abs(((c.heading - v.heading + 540) % 360) - 180), `${p.id}: degrees off its centre`).toBeLessThan(6);
      expect(c.blockedRays, `${p.id}: rays cut by buildings`).toBe(0);
      expect(
        inFrame(c),
        `${p.id}: top ${c.topDeg.toFixed(1)}° base ${c.baseDeg.toFixed(1)}° from the view centre`,
      ).toBe(true);
    }
  }, 120_000);

  it('catches a cut-off top and a blocked view', async () => {
    const tall = LANDMARK_PLACES.find((p) => p.id === 'tall_tower');
    const v = tall?.landmark?.view;
    if (!tall || !v) throw new Error('tall_tower missing');
    const t = await viewTarget(tall);
    const at = proj.toLocal(v.lat, v.lon);
    // The old default look pitch (-0.12 rad) cut the 180 m tower's crown off.
    expect(inFrame(await checkView(t, at.x, at.z, v.heading, -6.9))).toBe(false);
    // A spot behind the block across Kani Street looks into its wall. (St Joseph's first arrival spot did the same
    // with the baked block on its forecourt, which the override now hides.)
    const church = LANDMARK_PLACES.find((p) => p.id === 'st_joseph_cathedral');
    if (!church) throw new Error('st_joseph_cathedral missing');
    const behind = proj.toLocal(36.22737, 43.99085);
    expect((await checkView(await viewTarget(church), behind.x, behind.z, 90, 10)).blockedRays).toBeGreaterThan(0);
  }, 60_000);
});
