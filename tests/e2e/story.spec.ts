import { expect, test, type Page } from '@playwright/test';
import { SHOTS_DIR } from './helpers';

test('new player: create a character, the story starts at Sara Square, walk to the teahouse, chapter 1 pays', async ({
  page,
}, info) => {
  test.setTimeout(10 * 60_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?probe&newPlayer&tier=low&lang=en');

  // Character creator over the player standing in Sara Square.
  await expect(page.getByTestId('creator')).toBeVisible({ timeout: 240_000 });
  await expect(page.getByTestId('creator-start')).toBeDisabled();
  await page.getByTestId('creator-name').fill('Karwan');
  await page.getByRole('tab', { name: 'Clothing' }).click();
  await page.getByRole('radio', { name: 'Rank u choxa', exact: true }).click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS_DIR}/${info.project.name}-creator.png` });
  await page.getByTestId('creator-start').click();
  await expect(page.getByTestId('creator-confirm-dialog')).toBeVisible();
  await page.getByTestId('creator-confirm').click();
  await expect(page.getByTestId('hud')).toBeVisible();
  await expect(page.getByTestId('cash')).toContainText('500');

  // Chapter 1 starts by itself: title card, then Mam Rahim welcomes the player home.
  await expect(page.getByTestId('chapter-card')).toContainText('Homecoming', { timeout: 30_000 });
  // The auto-start delay is wall-clock; the dialogue still needs a few CPU-rendered 1080p frames to show.
  await expect(page.getByTestId('dialogue')).toContainText('Karwan', { timeout: 180_000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${SHOTS_DIR}/${info.project.name}-story-start.png` });

  // Settings (pause menu) has the language and camera options.
  await page.getByTestId('open-settings').click();
  await expect(page.getByTestId('settings-language')).toBeVisible();
  await page.getByTestId('pause-tab-display').click();
  await expect(page.getByTestId('settings-view')).toBeVisible();
  await page.getByTestId('settings-close').click();

  for (let i = 0; i < 3; i++) await page.getByTestId('dialogue').click();
  await expect(page.getByTestId('objective')).toContainText('teahouse');

  // Through the door into the teahouse (Mam Rahim walks along).
  await page.waitForFunction(() => window.__shar?.game.probeGoTo({ door: 'bazaar_teahouse' }) === true, undefined, {
    timeout: 120_000,
  });
  await page.waitForFunction(() => window.__shar?.game.hudProbe.prompt === 'door', undefined, { timeout: 60_000 });
  await page.waitForFunction(
    () => window.__shar?.game.missionProbe.objective === 'mission.ch1_homecoming.o2',
    undefined,
    { timeout: 60_000 },
  );
  await page.keyboard.press('KeyF');
  await page.waitForFunction(() => window.__shar?.game.missionProbe.interior === 'bazaar_teahouse', undefined, {
    timeout: 30_000,
  });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS_DIR}/${info.project.name}-teahouse.png` });

  // Kak Azad tells of the Black Snakes and hands over a pistol.
  await page.waitForFunction(
    () => window.__shar?.game.probeGoTo({ interior: 'bazaar_teahouse', spot: 'owner' }) === true,
    undefined,
    { timeout: 30_000 },
  );
  await expect(page.getByTestId('dialogue')).toBeVisible({ timeout: 60_000 });
  for (let i = 0; i < 6; i++) await page.getByTestId('dialogue').click();
  await expect(page.getByTestId('toast')).toContainText('Homecoming');
  const probe = await page.evaluate(() => window.__shar?.game.missionProbe);
  expect(probe?.progress).toMatchObject({ cash: 1500, xp: 150, completed: ['ch1_homecoming'] });
  // A finished chapter leaves no resume point behind.
  expect(probe?.progress.checkpoint).toBeUndefined();
  expect(probe?.nextChapter).toBe('ch2_collectors');
  // The story points on: next, Kak Azad.
  await expect(page.getByTestId('objective')).toContainText('Kak Azad');
  expect(errors).toEqual([]);
});

async function createPlayer(page: Page): Promise<void> {
  await expect(page.getByTestId('creator')).toBeVisible({ timeout: 240_000 });
  await page.getByTestId('creator-name').fill('Karwan');
  await page.getByRole('tab', { name: 'Clothing' }).click();
  await page.getByRole('radio', { name: 'Rank u choxa', exact: true }).click();
  await page.getByTestId('creator-start').click();
  await page.getByTestId('creator-confirm').click();
  await expect(page.getByTestId('hud')).toBeVisible();
}

async function clickThroughDialogue(page: Page): Promise<void> {
  for (let i = 0; i < 12; i++) {
    const box = page.getByTestId('dialogue');
    if (!(await box.isVisible())) break;
    await box.click();
    await page.waitForTimeout(150);
  }
  await expect(page.getByTestId('dialogue')).toBeHidden();
}

test.describe('story missions (desktop)', () => {
  test.skip(({ isMobile }) => isMobile, 'desktop flow');

  test('fast travel works mid-mission (the mission carries on), and abandoning sends the story back to Kak Azad', async ({
    page,
  }) => {
    test.setTimeout(10 * 60_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/?probe&newPlayer&tier=low&lang=en');
    await createPlayer(page);

    await page.waitForFunction(() => window.__shar?.game.probeStory('ch2_collectors') === true);
    await page.getByTestId('dialogue').waitFor({ timeout: 30_000 });
    await clickThroughDialogue(page);
    await expect(page.getByTestId('objective')).toContainText('Nasreen');

    await page.getByTestId('open-map').click();
    await page.getByTestId('map-objective').click();
    await expect(page.getByTestId('fast-travel')).toBeEnabled();
    await page.getByTestId('fast-travel').click();
    await expect(page.getByTestId('world-map')).toBeHidden();
    await expect(page.getByTestId('travel-overlay')).toBeHidden({ timeout: 240_000 });
    expect(await page.evaluate(() => window.__shar?.game.missionProbe.current)).toBe('ch2_collectors');
    await expect(page.getByTestId('objective')).toContainText('Nasreen');

    await page.getByTestId('open-settings').click();
    await page.getByTestId('pause-tab-game').click();
    await page.getByTestId('pause-abandon').click();
    await page.getByTestId('pause-abandon').click();
    await expect(page.getByTestId('toast')).toContainText('Mission abandoned');
    const probe = await page.evaluate(() => window.__shar?.game.missionProbe);
    expect(probe?.current).toBeNull();
    await expect(page.getByTestId('objective')).toContainText('Kak Azad');
    expect(errors).toEqual([]);
  });

  test('a saved mission resumes after a reload', async ({ page }, info) => {
    test.setTimeout(12 * 60_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/?probe&persist&newPlayer&tier=low&lang=en');
    await createPlayer(page);

    await page.waitForFunction(() => window.__shar?.game.probeStory('ch2_collectors') === true);
    await page.getByTestId('dialogue').waitFor({ timeout: 30_000 });
    await clickThroughDialogue(page);
    await page.waitForFunction(() => window.__shar?.game.missionProbe.objective === 'mission.ch2_collectors.o1');
    await page.evaluate(() =>
      (window.__shar?.game as unknown as { saveProgress(k: boolean): Promise<void> }).saveProgress(true),
    );

    await page.reload();
    await expect(page.getByTestId('hud')).toBeVisible({ timeout: 240_000 });
    await page.waitForFunction(
      () => {
        const m = window.__shar?.game.missionProbe;
        return m?.current === 'ch2_collectors' && m.step === 'goto';
      },
      undefined,
      { timeout: 240_000 },
    );
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${SHOTS_DIR}/${info.project.name}-resume.png` });
    expect(errors).toEqual([]);
  });

  test('chapter 1 can be skipped: no reward, nothing auto-starts, the story waits at the next giver', async ({
    page,
  }) => {
    test.setTimeout(10 * 60_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/?probe&newPlayer&tier=low&lang=en');
    await createPlayer(page);
    await page.waitForFunction(() => window.__shar?.game.missionProbe.current === 'ch1_homecoming', undefined, {
      timeout: 180_000,
    });
    // Chapter 1 opens with Mam Rahim talking: Skip stands above the conversation.
    await expect(page.getByTestId('dialogue')).toBeVisible({ timeout: 180_000 });
    const skip = page.locator('.top-center').getByTestId('skip-mission');
    await skip.click();
    await expect(skip).toContainText('Tap again');
    await skip.click();
    await expect(page.getByTestId('toast')).toContainText('Mission skipped');
    await expect(page.getByTestId('dialogue')).toBeHidden();
    const probe = await page.evaluate(() => window.__shar?.game.missionProbe);
    expect(probe?.current).toBeNull();
    expect(probe?.progress.completed).toContain('ch1_homecoming');
    expect(probe?.progress.cash).toBe(500);
    expect(probe?.nextChapter).toBe('ch2_collectors');
    await expect(page.getByTestId('objective')).toContainText('Kak Azad');
    await page.waitForTimeout(5000);
    expect(await page.evaluate(() => window.__shar?.game.missionProbe.current)).toBeNull();
    expect(errors).toEqual([]);
  });

  test('free roam: no mission starts; story missions can be switched back on from the pause menu', async ({ page }) => {
    test.setTimeout(10 * 60_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/?probe&newPlayer&tier=low&lang=en');
    await expect(page.getByTestId('creator')).toBeVisible({ timeout: 240_000 });
    await page.getByTestId('creator-name').fill('Karwan');
    await page.getByTestId('creator-start').click();
    await page.getByTestId('creator-free-roam').click();
    await expect(page.getByTestId('hud')).toBeVisible();
    // Chapter 1 would start a couple of seconds in; in free roam nothing does, and there is no story objective.
    await page.waitForTimeout(8000);
    expect(await page.evaluate(() => window.__shar?.game.missionProbe.current)).toBeNull();
    await expect(page.getByTestId('chapter-card')).toBeHidden();
    await expect(page.getByTestId('objective')).toBeHidden();

    await page.getByTestId('open-settings').click();
    const toggle = page.getByTestId('settings-story-missions');
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('settings-close').click();
    await expect(page.getByTestId('objective')).toContainText('Mam Rahim');
    expect(errors).toEqual([]);
  });

  test('pause menu opens on the Game tab and the Controls tab lists the keys', async ({ page }) => {
    test.setTimeout(10 * 60_000);
    await page.goto('/?probe&newPlayer&tier=low&lang=en');
    await createPlayer(page);
    await page.getByTestId('open-settings').click();
    await expect(page.getByTestId('pause-tab-game')).toHaveAttribute('aria-selected', 'true');
    await page.getByTestId('pause-tab-controls').click();
    await expect(page.getByTestId('pause-tab-controls')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.pause-body kbd', { hasText: /^W$/ }).first()).toBeVisible();
  });
});
