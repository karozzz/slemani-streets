import { expect, test } from '@playwright/test';
import { MODULES_OFF } from '../../src/content/cityModules';

// The list chip belongs to the day list, which is off in this city until its sights get Slemani spots.
test.skip(MODULES_OFF.has('dayList'), 'day list is off in this city');

/** The top row (status chip, "Welcome to…" list chip, follow chip in the top bar) must not overlap at any width. */
const SIZES = [
  [600, 900],
  [640, 900],
  [768, 1024],
  [820, 1180],
  [1024, 768],
  [1280, 720],
  [1920, 1080],
  [667, 375],
  [812, 375],
] as const;

for (const lang of ['ckb', 'en', 'ar']) {
  test(`top row (${lang}): list chip clears the follow chip, top bar and status chip`, async ({ page }) => {
    await page.goto(`/?probe&tier=low&lang=${lang}`);
    await page.getByTestId('hud').waitFor({ state: 'visible', timeout: 240_000 });
    for (const [w, h] of SIZES) {
      await page.setViewportSize({ width: w, height: h });
      const bad = await page.evaluate(() => {
        const box = (sel: string) => document.querySelector(sel)?.getBoundingClientRect() ?? null;
        const chip = box('[data-testid="list-chip"]');
        if (!chip) return ['no list chip'];
        const out: string[] = [];
        for (const sel of ['.top-bar', '.status-chip']) {
          const r = box(sel);
          // Landscape phones move the status chip to the bottom; only a real 2-D overlap counts.
          if (r && chip.left < r.right && r.left < chip.right && chip.top < r.bottom && r.top < chip.bottom) {
            out.push(sel);
          }
        }
        return out;
      });
      expect(bad, `${w}x${h}`).toEqual([]);
    }
  });
}

/** Landscape phones: the status chip hangs under the radar (start corner in LTR, the other side in RTL). */
for (const lang of ['ckb', 'en', 'ar']) {
  test(`landscape phone (${lang}): status chip and radar do not cover each other`, async ({ page }) => {
    await page.goto(`/?probe&tier=low&lang=${lang}`);
    await page.getByTestId('hud').waitFor({ state: 'visible', timeout: 240_000 });
    for (const [w, h] of [
      [667, 375],
      [812, 375],
      [915, 412],
    ] as const) {
      await page.setViewportSize({ width: w, height: h });
      const overlap = await page.evaluate(() => {
        const a = document.querySelector('.status-chip')?.getBoundingClientRect();
        const b = document.querySelector('.radar')?.getBoundingClientRect();
        if (!a || !b) return 'missing';
        const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        return x > 0 && y > 0 ? `${Math.round(x)}x${Math.round(y)}` : null;
      });
      expect(overlap, `${w}x${h}`).toBeNull();
    }
  });
}
