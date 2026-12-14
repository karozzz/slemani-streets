import { expect, test } from '@playwright/test';
import { SHOTS_DIR } from './helpers';

test('minimap, full map and fast travel to Azadi Park', async ({ page }, info) => {
  test.setTimeout(8 * 60_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?probe&tier=low&lang=en&mode=drive');
  await page.waitForFunction(
    () => window.__shar?.game.carState !== null && window.__shar?.game.chunksSettled() === true,
    undefined,
    { timeout: 150_000 },
  );
  await expect(page.getByTestId('minimap')).toBeVisible();
  const start = await page.evaluate(() => window.__shar?.game.carState);

  // M opens the map (the minimap button does too); the game pauses behind it.
  await page.keyboard.press('KeyM');
  await expect(page.getByTestId('world-map')).toBeVisible();
  // Keyboard focus moves into the dialog on open (it stayed on the HUD button behind it).
  await expect(page.getByTestId('world-map').locator(':focus')).toHaveCount(1);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS_DIR}/${info.project.name}-map.png` });

  await page.getByTestId('place-azadi_park').click();
  await expect(page.getByTestId('map-selection')).toContainText('Azadi Park');
  await page.getByTestId('set-waypoint').click();
  await page.getByTestId('fast-travel').click();
  await expect(page.getByTestId('world-map')).toBeHidden();
  await page.waitForFunction(() => document.querySelector('[data-testid="travel-overlay"]') === null, undefined, {
    timeout: 240_000,
  });

  const after = await page.evaluate(() => window.__shar?.game.carState);
  expect(after).not.toBeNull();
  expect(after?.grounded).toBe(true);
  // Azadi Park is ~1 km north-west of Sara Square; the car lands on the nearest road to it.
  expect(Math.hypot((after?.x ?? 0) - (start?.x ?? 0), (after?.z ?? 0) - (start?.z ?? 0))).toBeGreaterThan(600);
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `${SHOTS_DIR}/${info.project.name}-fast-travel.png` });
  expect(errors).toEqual([]);
});

test('the map loads even with a manifest cached from before the map existed', async ({ page }) => {
  test.setTimeout(5 * 60_000);
  await page.route('**/city/manifest.json', async (route) => {
    const res = await route.fetch();
    const manifest = (await res.json()) as Record<string, unknown>;
    delete manifest['map'];
    await route.fulfill({ response: res, json: manifest });
  });
  await page.goto('/?probe&tier=low&lang=en');
  await page.getByTestId('minimap').waitFor({ state: 'visible', timeout: 150_000 });
  // The radar shows streets once the map is in: many distinct colours, not a blank disc.
  await page.waitForFunction(
    () => {
      const c = document.querySelector<HTMLCanvasElement>('[data-testid="minimap"] canvas');
      const ctx = c?.getContext('2d');
      if (!c || !ctx || c.width === 0) return false;
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      const colours = new Set<number>();
      for (let i = 0; i < data.length; i += 4 * 7)
        colours.add(((data[i] ?? 0) << 16) | ((data[i + 1] ?? 0) << 8) | (data[i + 2] ?? 0));
      return colours.size > 40;
    },
    undefined,
    { timeout: 90_000, polling: 1000 },
  );
  await page.keyboard.press('KeyM');
  await expect(page.getByTestId('world-map')).toBeVisible();
  await expect(page.getByText('The map could not be loaded.')).toHaveCount(0);
});

/** A dialog opened from a HUD button with the keyboard hands focus back to that button when it closes. */
test('closing the map, phone or pause menu returns keyboard focus to the button that opened it', async ({ page }) => {
  test.setTimeout(5 * 60_000);
  await page.goto('/?probe&tier=low&lang=en');
  await page.getByTestId('hud').waitFor({ state: 'visible', timeout: 240_000 });
  for (const [opener, dialog] of [
    ['open-map', 'world-map'],
    ['open-phone', 'phone'],
    ['open-settings', 'settings'],
  ] as const) {
    // A key press first, so the browser treats the focus that follows as keyboard focus.
    await page.keyboard.press('Shift');
    await page.getByTestId(opener).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId(dialog)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId(dialog)).toHaveCount(0);
    await expect(page.getByTestId(opener)).toBeFocused();
  }
});
