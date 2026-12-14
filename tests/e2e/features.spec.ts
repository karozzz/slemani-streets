import { expect, test } from '@playwright/test';
import { SHOTS_DIR, goToPickupSpot, leaveQuietZones } from './helpers';

/** Open-world feature layer (ADR-036): stats, milestones and their pause-menu page. */
test('stats count, a milestone unlocks with a toast and shows in My Slemani', async ({ page }, info) => {
  test.setTimeout(6 * 60_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?probe&tier=low&lang=en');
  await page.waitForFunction(() => window.__shar !== undefined, undefined, { timeout: 180_000 });
  await page.getByTestId('hud').waitFor({ state: 'visible', timeout: 240_000 });

  await page.evaluate(() => {
    const f = window.__shar?.game.features;
    f?.record('teaCups', 1);
    f?.record('drivenM', 1500);
  });
  await expect(page.getByTestId('milestone-toast')).toBeVisible({ timeout: 30_000 });

  await page.getByTestId('open-settings').click();
  await page.getByTestId('pause-tab-progress').click();
  await expect(page.getByTestId('progress-tab')).toBeVisible();
  await expect(page.locator('[data-stat="teaCups"] dd')).toHaveText('1', { timeout: 30_000 });
  await expect(page.locator('[data-stat="drivenM"] dd')).toHaveText('1.5 km');
  await expect(page.locator('[data-milestone="first_tea"]')).toHaveAttribute('data-unlocked', 'true');
  await expect(page.locator('[data-milestone="all_pages"]')).toHaveAttribute('data-unlocked', 'false');
  await page.screenshot({ path: `${SHOTS_DIR}/${info.project.name}-progress.png` });

  // Saved with the profile: a reload keeps the tea.
  const saved = await page.evaluate(() => window.__shar?.game.progress.toJSON().extras?.stats.teaCups);
  expect(saved).toBe(1);
  expect(errors).toEqual([]);
});

test('a glass of tea at Sara Square heals, counts and shows the chip', async ({ page }) => {
  test.setTimeout(6 * 60_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?probe&tier=low&lang=en');
  await page.waitForFunction(() => window.__shar !== undefined, undefined, { timeout: 180_000 });
  await page.getByTestId('hud').waitFor({ state: 'visible', timeout: 240_000 });
  await goToPickupSpot(page, 'tea_sara');
  await page.evaluate(() => window.__shar?.game.combatProbe.takeDamage(40));
  const tea = await page.evaluate(() => window.__shar?.game.features.pickupProbe.find((p) => p.id === 'tea_sara'));
  expect(tea?.available).toBe(true);
  await page.waitForFunction(
    (at) => window.__shar?.game.probeGoTo({ lat: at.lat, lon: at.lon }) === true,
    tea ?? { lat: 0, lon: 0 },
    {
      timeout: 60_000,
    },
  );
  await expect(page.getByTestId('pickup-chip')).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => window.__shar?.game.features.data.stat('teaCups') === 1, undefined, {
    timeout: 30_000,
  });
  const after = await page.evaluate(() => window.__shar?.game.features.pickupProbe.find((p) => p.id === 'tea_sara'));
  expect(after?.available).toBe(false);
  expect(errors).toEqual([]);
});

/** Photo mode: P freezes the world and hides the HUD, Take photo downloads a PNG, Esc brings everything back. */
test('photo mode hides the HUD, saves a PNG and restores the game', async ({ page }, info) => {
  test.setTimeout(6 * 60_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?probe&tier=low&lang=en');
  await page.waitForFunction(() => window.__shar !== undefined, undefined, { timeout: 180_000 });
  await page.getByTestId('hud').waitFor({ state: 'visible', timeout: 240_000 });

  await page.keyboard.press('KeyP');
  await expect(page.getByTestId('photo-panel')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('hud')).toHaveCount(0);
  await page.getByTestId('photo-look').locator('[data-value="warm"]').click();
  await page.screenshot({ path: `${SHOTS_DIR}/${info.project.name}-photo-mode.png` });

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('photo-take').click()]);
  expect(download.suggestedFilename()).toMatch(/^slemani-streets-\d{8}-\d{6}\.png$/);
  const taken = await page.evaluate(() => window.__shar?.game.progress.toJSON().extras?.stats.photos);
  expect(taken).toBe(1);

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('photo-panel')).toHaveCount(0);
  await expect(page.getByTestId('hud')).toBeVisible();
  await expect(page.getByTestId('settings')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the phone opens from the top bar, shows messages and opens the map', async ({ page }) => {
  test.setTimeout(6 * 60_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?probe&tier=low&lang=en');
  await page.waitForFunction(() => window.__shar !== undefined, undefined, { timeout: 180_000 });
  await page.getByTestId('hud').waitFor({ state: 'visible', timeout: 240_000 });
  await page.getByTestId('open-phone').click();
  await expect(page.getByTestId('phone')).toBeVisible();
  await page.getByTestId('phone-app-messages').click();
  await expect(page.getByTestId('phone-messages')).toContainText('Come and see me');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('phone-app-map')).toBeVisible();
  await page.getByTestId('phone-app-map').click();
  await expect(page.getByTestId('phone')).toHaveCount(0);
  await expect(page.getByTestId('world-map')).toBeVisible();
  expect(errors).toEqual([]);
});

/** Kindness on the street: a lost wallet is carried to its owner (waypoint, objective chip, +150 IQD, streetHelp). */
test('a lost wallet goes home: waypoint, chip, cash and the good deed count', async ({ page }, info) => {
  test.setTimeout(6 * 60_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?probe&tier=low&lang=en');
  await page.waitForFunction(() => window.__shar !== undefined, undefined, { timeout: 180_000 });
  await page.getByTestId('hud').waitFor({ state: 'visible', timeout: 240_000 });
  await leaveQuietZones(page);

  await page.waitForFunction(() => window.__shar?.game.features.forceEvent('lost_wallet') === true, undefined, {
    timeout: 120_000,
  });
  const cashBefore = await page.evaluate(() => window.__shar?.game.progress.toJSON().cash ?? 0);
  const wallet = await page.evaluate(() => window.__shar?.game.features.eventProbe);
  expect(wallet?.kind).toBe('lost_wallet');
  expect(wallet?.phase).toBe('seek');
  const at = wallet?.first ?? { lat: 0, lon: 0 };
  await page.waitForFunction((p) => window.__shar?.game.probeGoTo(p) === true, at, { timeout: 60_000 });
  await page.waitForFunction(() => window.__shar?.game.features.eventProbe.phase === 'carry', undefined, {
    timeout: 30_000,
  });
  await expect(page.getByTestId('event-goal')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('event-goal')).toContainText('Return the wallet');
  const owner = await page.evaluate(() => window.__shar?.game.features.eventProbe.target);
  expect(owner).toBeTruthy();
  const waypoint = await page.evaluate(() => window.__shar?.game.features.eventProbe.waypoint);
  expect(waypoint).toBeTruthy();
  await page.screenshot({ path: `${SHOTS_DIR}/${info.project.name}-street-event-errand.png` });

  const goal = owner ?? { lat: 0, lon: 0 };
  await page.waitForFunction((p) => window.__shar?.game.probeGoTo({ lat: p.lat, lon: p.lon }) === true, goal, {
    timeout: 60_000,
  });
  await expect(page.getByTestId('event-speech')).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: `${SHOTS_DIR}/${info.project.name}-street-event-thanks.png` });
  const cashAfter = await page.evaluate(() => window.__shar?.game.progress.toJSON().cash ?? 0);
  expect(cashAfter - cashBefore).toBe(150);
  expect(await page.evaluate(() => window.__shar?.game.features.data.stat('streetHelp'))).toBe(1);
  await expect(page.getByTestId('event-goal')).toHaveCount(0);
  expect(await page.evaluate(() => window.__shar?.game.features.eventProbe.waypoint)).toBeNull();
  expect(errors).toEqual([]);
});

test('dominoes at the Sara Square tea spot: the table opens, a tile can be played, leaving resumes', async ({
  page,
}) => {
  test.setTimeout(6 * 60_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?probe&tier=low&lang=en');
  await page.waitForFunction(() => window.__shar !== undefined, undefined, { timeout: 180_000 });
  await page.getByTestId('hud').waitFor({ state: 'visible', timeout: 240_000 });
  await goToPickupSpot(page, 'tea_sara');
  const tea = await page.evaluate(() => window.__shar?.game.features.pickupProbe.find((p) => p.id === 'tea_sara'));
  await page.waitForFunction(
    (at) => window.__shar?.game.probeGoTo({ lat: at.lat + 0.00003, lon: at.lon }) === true,
    tea ?? { lat: 0, lon: 0 },
    { timeout: 60_000 },
  );
  await page.getByTestId('domino-invite').click();
  await expect(page.getByTestId('dominoes')).toBeVisible();
  // Play or draw until one tile is on the table from the player's side (the elder may lead).
  for (let i = 0; i < 20; i++) {
    const action = page.locator('[data-testid^="domino-play-"], [data-testid="domino-draw"]').first();
    if ((await action.count()) > 0) {
      await action.click();
      break;
    }
    await page.waitForTimeout(500);
  }
  await expect(page.getByTestId('domino-line').locator('svg').first()).toBeVisible();
  await page.getByTestId('domino-close').click();
  await expect(page.getByTestId('dominoes')).toHaveCount(0);
  expect(errors).toEqual([]);
});

/** Kulicha delivery from the phone's Jobs app: three drops on foot, cash per drop and the run counted once. */
test('a kulicha delivery run: start from the phone, three drops, cash and the run counted', async ({ page }, info) => {
  test.setTimeout(15 * 60_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?probe&tier=low&lang=en');
  await page.waitForFunction(() => window.__shar !== undefined, undefined, { timeout: 180_000 });
  await page.getByTestId('hud').waitFor({ state: 'visible', timeout: 240_000 });
  await leaveQuietZones(page);

  const cashBefore = await page.evaluate(() => window.__shar?.game.progress.toJSON().cash ?? 0);
  await page.getByTestId('open-phone').click();
  await page.getByTestId('phone-app-jobs').click();
  await expect(page.getByTestId('phone-jobs')).toBeVisible();
  await page.screenshot({ path: `${SHOTS_DIR}/${info.project.name}-phone-jobs.png` });
  await page.getByTestId('job-start-delivery').click();
  await expect(page.getByTestId('phone')).toHaveCount(0);
  await expect(page.getByTestId('job-chip')).toContainText('Drop 1 of 3', { timeout: 30_000 });
  const first = await page.evaluate(() => window.__shar?.game.features.jobProbe);
  expect(first?.kind).toBe('delivery');
  expect(first?.phase).toBe('drop');
  expect(first?.waypoint).toBeTruthy();
  await page.screenshot({ path: `${SHOTS_DIR}/${info.project.name}-job-delivery.png` });

  // Walk to every drop in hops of at most 200 m (a far drop is not streamed in yet); it snaps to the pavement near.
  await page.waitForFunction(
    () => {
      const g = window.__shar?.game;
      const j = g?.features.jobProbe;
      if (!g || !j || j.kind === null) return true;
      if (!j.target || !j.at) return false;
      const dLat = (j.target.lat - j.at.lat) * 111_000;
      const dLon = (j.target.lon - j.at.lon) * 111_000 * Math.cos((j.at.lat * Math.PI) / 180);
      const d = Math.hypot(dLat, dLon);
      const k = d > 200 ? 200 / d : 1;
      g.probeGoTo({ lat: j.at.lat + (j.target.lat - j.at.lat) * k, lon: j.at.lon + (j.target.lon - j.at.lon) * k });
      return false;
    },
    undefined,
    { timeout: 800_000, polling: 1000 },
  );
  expect(await page.evaluate(() => window.__shar?.game.features.data.stat('deliveries'))).toBe(1);
  const cashAfter = await page.evaluate(() => window.__shar?.game.progress.toJSON().cash ?? 0);
  expect(cashAfter - cashBefore).toBeGreaterThanOrEqual(1200);
  await expect(page.getByTestId('job-chip')).toHaveCount(0);
  expect(await page.evaluate(() => window.__shar?.game.features.jobProbe.waypoint)).toBeNull();
  await page.screenshot({ path: `${SHOTS_DIR}/${info.project.name}-job-delivery-done.png` });
  expect(errors).toEqual([]);
});

/** Taxi shift while driving: a fare waits on the pavement with a marker and the chip asks to pick it up. */
test('a taxi shift: start from the phone while driving, a fare waits, the shift can be ended', async ({
  page,
}, info) => {
  test.setTimeout(12 * 60_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?probe&tier=low&lang=en&mode=drive');
  await page.waitForFunction(() => window.__shar !== undefined, undefined, { timeout: 180_000 });
  await page.getByTestId('hud').waitFor({ state: 'visible', timeout: 240_000 });
  // No job starts inside a quiet zone: start from an open street whatever road the car spawned on.
  await leaveQuietZones(page);
  await page.waitForFunction(() => window.__shar?.game.carState !== null, undefined, { timeout: 60_000 });

  await page.getByTestId('open-phone').click();
  await page.getByTestId('phone-app-jobs').click();
  await page.getByTestId('job-start-taxi').click();
  await expect(page.getByTestId('phone')).toHaveCount(0);
  await expect(page.getByTestId('job-chip')).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => window.__shar?.game.features.jobProbe.phase === 'pickup', undefined, {
    timeout: 300_000,
  });
  const probe = await page.evaluate(() => window.__shar?.game.features.jobProbe);
  expect(probe?.kind).toBe('taxi');
  expect(probe?.fare).toBeTruthy();
  await expect(page.getByTestId('job-chip')).toContainText('Pick up the fare', { timeout: 240_000 });
  await page.screenshot({ path: `${SHOTS_DIR}/${info.project.name}-job-taxi-fare.png` });

  await page.getByTestId('open-phone').click();
  await page.getByTestId('phone-app-jobs').click();
  await page.getByTestId('job-end').click();
  await expect(page.getByTestId('job-chip')).toHaveCount(0);
  expect(await page.evaluate(() => window.__shar?.game.features.jobProbe.kind)).toBeNull();
  expect(errors).toEqual([]);
});
