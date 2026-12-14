import { expect, test } from '@playwright/test';
import { goToSpotAndSettle, openGame, SHOTS_DIR } from './helpers';

test('boots into Downtown with Sorani RTL by default and switches languages', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openGame(page);
  await expect(page.locator('html')).toHaveAttribute('lang', 'ckb');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('شەقامەکانی سلێمانی');

  // Language lives in the settings panel (pause menu).
  await page.getByTestId('open-settings').click();
  const lang = page.getByTestId('settings-language');
  await lang.locator('[data-value="en"]').click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Slemani Streets');

  await lang.locator('[data-value="ar"]').click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  await lang.locator('[data-value="ckb"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ckb');
  await page.getByTestId('settings-close').click();
  await expect(page.getByTestId('settings')).toBeHidden();
  expect(errors).toEqual([]);
});

test('the player wears the realistic body when the HUD appears (no body pop)', async ({ page }) => {
  await openGame(page);
  expect(await page.evaluate(() => window.__shar?.game.playerWearsRealistic)).toBe(true);
});

test('Rapier ball drops and rests on the baked terrain', async ({ page }) => {
  await openGame(page);
  await goToSpotAndSettle(page, 'bazaar');
  await page.evaluate(() => window.__shar?.game.dropBall());
  const start = await page.evaluate(() => window.__shar?.game.ballHeights[0] ?? NaN);
  // Poll until the ball has come to rest (simulation speed depends on the renderer's frame rate).
  let prev = start;
  let settled = false;
  for (let i = 0; i < 40 && !settled; i++) {
    await page.waitForTimeout(1500);
    const h = await page.evaluate(() => window.__shar?.game.ballHeights[0] ?? NaN);
    settled = Number.isFinite(h) && h < start - 1 && Math.abs(h - prev) < 0.05;
    prev = h;
  }
  expect(settled).toBe(true);
});

test('spawns a car on a real road and drives it with the keyboard', async ({ page }, info) => {
  await page.goto('/?probe&tier=medium&mode=drive');
  await page.waitForFunction(
    () => window.__shar?.game.carState?.grounded === true && window.__shar?.game.chunksSettled() === true,
    undefined,
    {
      timeout: 150_000,
    },
  );
  const start = await page.evaluate(() => window.__shar?.game.carState);
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => (window.__shar?.game.carState?.speedKmh ?? 0) > 20, undefined, { timeout: 90_000 });
  // Keep the throttle down until the car has really covered ground, not just launched.
  await page.waitForFunction(
    (s) => {
      const c = window.__shar?.game.carState;
      return c ? Math.hypot(c.x - s.x, c.z - s.z) > 10 : false;
    },
    { x: start?.x ?? 0, z: start?.z ?? 0 },
    { timeout: 60_000 },
  );
  await page.keyboard.up('KeyW');
  const after = await page.evaluate(() => window.__shar?.game.carState);
  expect(after?.grounded).toBe(true);
  expect(after?.speedKmh ?? 0).toBeGreaterThan(15);
  await expect(page.getByTestId('speedo')).toBeVisible();
  await page.screenshot({ path: `${SHOTS_DIR}/${info.project.name}-driving.png` });
});

test('the city is alive: pedestrians, animals and traffic around the bazaar', async ({ page }, info) => {
  test.setTimeout(8 * 60_000);
  await openGame(page, '&tier=medium');
  await goToSpotAndSettle(page, 'bazaar');
  await page.waitForFunction(
    () => {
      const s = window.__shar?.game.lifeStats;
      return s !== undefined && s.peds >= 40 && s.cars >= 3;
    },
    undefined,
    { timeout: 240_000 },
  );
  const stats = await page.evaluate(() => window.__shar?.game.lifeStats);
  console.log(JSON.stringify({ project: info.project.name, ...stats }));
  expect(stats?.peds).toBeGreaterThanOrEqual(40);
  expect(stats?.cars).toBeGreaterThanOrEqual(3);
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${SHOTS_DIR}/${info.project.name}-life.png` });
});
