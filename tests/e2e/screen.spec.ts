import { expect, test, type Page } from '@playwright/test';

/** Phone screen pass (G07): upright phones get the rotate card over play; menus still work upright. */
test.skip(({ isMobile }) => !isMobile, 'phones only');

async function noSideScroll(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
}

test('upright: the title fits, play shows the rotate card, the pause menu still opens', async ({ page }) => {
  const size = page.viewportSize();
  test.skip(!size || size.height < size.width, 'upright phone only');
  await page.goto('/?probe&front&newPlayer&tier=low&lang=ckb');
  await page.waitForFunction(() => window.__shar !== undefined, undefined, { timeout: 180_000 });
  await expect(page.getByTestId('menu-new')).toBeVisible({ timeout: 240_000 });
  expect(await noSideScroll(page)).toBe(true);

  await page.goto('/?probe&tier=low&lang=ckb');
  await page.getByTestId('hud').waitFor({ state: 'visible', timeout: 240_000 });
  const card = page.getByTestId('rotate-card');
  await expect(card).toBeVisible();
  expect(await noSideScroll(page)).toBe(true);
  // The card covers the whole screen, so nothing behind it takes a tap.
  const box = await card.boundingBox();
  expect(box && size && box.width >= size.width && box.height >= size.height).toBe(true);

  await page.evaluate(() => window.__shar?.game.setSettingsOpen(true));
  await expect(page.getByTestId('settings')).toBeVisible();
  await expect(card).toBeHidden();
  const close = await page.getByTestId('settings-close').boundingBox();
  expect(close && close.height >= 48).toBe(true);
});

test('sideways: no rotate card', async ({ page }) => {
  const size = page.viewportSize();
  test.skip(!size || size.height > size.width, 'sideways phone only');
  await page.goto('/?probe&tier=low&lang=en');
  await page.getByTestId('hud').waitFor({ state: 'visible', timeout: 240_000 });
  await expect(page.getByTestId('rotate-card')).toHaveCount(0);
});
