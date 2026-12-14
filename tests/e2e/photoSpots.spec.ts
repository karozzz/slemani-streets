import { test, type Page } from '@playwright/test';
import { PHOTO_SPOTS } from '../../src/content/photoSpots';
import { openGame, photoAtSpot, SHOTS_DIR } from './helpers';

// One page for all spots (booting per spot would dominate), one test and one timeout per spot.
test.describe.configure({ mode: 'serial' });

let page: Page;

test.beforeAll(async ({ browser }, info) => {
  test.setTimeout(5 * 60_000);
  const u = info.project.use;
  // The project's context options (desktop / mobile landscape); only the ones it sets.
  page = await browser.newPage({
    ...(u.baseURL !== undefined && { baseURL: u.baseURL }),
    ...(u.viewport !== undefined && { viewport: u.viewport }),
    ...(u.deviceScaleFactor !== undefined && { deviceScaleFactor: u.deviceScaleFactor }),
    ...(u.isMobile !== undefined && { isMobile: u.isMobile }),
    ...(u.hasTouch !== undefined && { hasTouch: u.hasTouch }),
    ...(u.userAgent !== undefined && { userAgent: u.userAgent }),
  });
  await openGame(page, '&tier=medium');
});

test.afterAll(async () => {
  await page.close();
});

for (const spot of PHOTO_SPOTS) {
  test(`photo spot: ${spot.id}`, async () => {
    test.setTimeout(4 * 60_000);
    await photoAtSpot(page, spot.id, `${SHOTS_DIR}/${test.info().project.name}-${spot.id}.png`);
  });
}
