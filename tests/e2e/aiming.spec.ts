import { expect, test } from '@playwright/test';
import { leaveQuietZones } from './helpers';

/** Owner: "I want to be able to aim". Desktop mouse path from the default on-foot start. */
test('a normal on-foot start: the first click captures the mouse without firing, guns show a reticle, RMB aims', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'mouse capture is a desktop path');
  test.setTimeout(6 * 60_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?probe&tier=low&lang=en');
  await page.waitForFunction(() => window.__shar !== undefined, undefined, { timeout: 180_000 });
  await page.getByTestId('hud').waitFor({ state: 'visible', timeout: 240_000 });
  // Fists: the weapon panel says how to get a weapon and aim.
  await expect(page.getByTestId('weapon-keys')).toBeVisible({ timeout: 60_000 });
  await page.evaluate(() => {
    document.addEventListener('pointerlockerror', () => (document.documentElement.dataset.lockRefused = '1'));
  });
  await page.mouse.click(640, 360);
  await page.waitForFunction(
    () => document.pointerLockElement !== null || document.documentElement.dataset.lockRefused === '1',
    undefined,
    { timeout: 30_000 },
  );
  // Headless Chrome on macOS refuses pointer lock outright (a bare canvas can't take it either); the game then lets
  // clicks fire, so the "first click only captures" check only means something where the browser grants the lock.
  if (await page.evaluate(() => document.pointerLockElement !== null)) {
    expect(await page.evaluate(() => window.__shar?.game.hudProbe.hits)).toBe(0);
  }
  await leaveQuietZones(page);
  await page.keyboard.press('Digit1');
  await expect(page.getByTestId('crosshair-hip')).toBeVisible({ timeout: 60_000 });
  await page.mouse.down({ button: 'right' });
  await expect(page.getByTestId('crosshair')).toBeVisible({ timeout: 60_000 });
  await page.mouse.up({ button: 'right' });
  expect(errors).toEqual([]);
});
