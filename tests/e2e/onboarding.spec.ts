import { expect, test, type Page } from '@playwright/test';
import { BRAND_INTRO } from '../../src/content/brandIntro';
import { SHOTS_DIR } from './helpers';

/** The front door (ADR-032): title over the flyover, new game → studio → intro → play, quit to title, continue. */

async function shot(page: Page, project: string, name: string): Promise<void> {
  // Entrance animations run at the CPU renderer's few frames per second: let the finite ones finish first.
  await page.waitForFunction(
    () =>
      document
        .getAnimations()
        .every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity),
    undefined,
    { timeout: 30_000 },
  );
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${SHOTS_DIR}/${project}-front-${name}.png` });
}

test('new game: title, studio, intro, play; quit to title and continue', async ({ page }, info) => {
  test.setTimeout(10 * 60_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?probe&front&newPlayer&tier=low&lang=en');

  // Splash with honest progress, then the title with no save: New game first, no Continue.
  await expect(page.getByTestId('title')).toBeVisible({ timeout: 240_000 });
  await expect(page.getByTestId('menu-continue')).toHaveCount(0);
  await expect(page.getByTestId('menu-new')).toBeFocused();
  await shot(page, info.project.name, 'title');

  // Credits list the map data attribution.
  await page.getByTestId('menu-credits').click();
  await expect(page.getByTestId('credits')).toContainText('OpenStreetMap');
  await expect(page.getByTestId('credits-maker')).toContainText('Outlier Devs');
  await expect(page.getByTestId('credits')).toContainText('karoz.codes');
  await expect(page.getByTestId('credits')).toContainText('rawadara.com');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('credits')).toHaveCount(0);

  // Studio: a name is required before Continue; then the confirm step.
  await page.getByTestId('menu-new').click();
  await expect(page.getByTestId('creator')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('creator-start')).toBeDisabled();
  await page.getByTestId('creator-name').fill('Karwan');
  await shot(page, info.project.name, 'studio');
  await page.getByTestId('creator-start').click();
  await expect(page.getByTestId('creator-confirm-dialog')).toBeVisible();
  await page.getByTestId('creator-confirm').click();

  // Intro: chapter card over the establishing shot; skippable.
  await expect(page.getByTestId('intro')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('intro')).toContainText('Homecoming');
  await shot(page, info.project.name, 'intro');
  // On a slow machine the intro may already have played out by now: skip it only if it is still running.
  await page.evaluate(() => document.querySelector<HTMLElement>('[data-testid=intro-skip]')?.click());
  await expect(page.getByTestId('hud')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('intro')).toHaveCount(0);
  await expect(page.getByTestId('dialogue')).toContainText('Karwan', { timeout: 60_000 });

  // Pause menu → Quit to title (confirmed) → the title offers Continue with the new save.
  await page.getByTestId('open-settings').click();
  await page.getByTestId('quit-to-title').click();
  await page.getByTestId('quit-confirm-yes').click();
  await expect(page.getByTestId('title')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('continue-card')).toContainText('Karwan');
  await shot(page, info.project.name, 'continue');
  await page.getByTestId('menu-continue').click();
  await expect(page.getByTestId('hud')).toBeVisible({ timeout: 60_000 });
  expect(errors).toEqual([]);
});

test('accounts: guest by default, sign-in page, failed sign-in notice', async ({ page }, info) => {
  test.setTimeout(6 * 60_000);
  await page.route('**/api/auth/config', (r) => r.fulfill({ json: { enabled: true } }));
  await page.route('**/api/me', (r) => r.fulfill({ status: 401, json: { error: 'unauthenticated' } }));
  let signInRequested = false;
  await page.route('**/api/auth/google', (r) => {
    signInRequested = true;
    return r.fulfill({ status: 200, contentType: 'text/html', body: '<p>google</p>' });
  });
  // The toast hides itself after a few seconds (the CPU renderer is slow): remember that it was shown.
  await page.addInitScript(() => {
    new MutationObserver(() => {
      const el = document.querySelector('[data-testid=notice]');
      if (el?.textContent) document.documentElement.dataset.noticeSeen = el.textContent;
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await page.goto('/?probe&front&lang=en&auth=failed');
  await expect(page.getByTestId('title')).toBeVisible({ timeout: 240_000 });
  // The redirect's message shows once and leaves the address bar.
  await expect(page.locator('html')).toHaveAttribute('data-notice-seen', /didn't work/i, { timeout: 30_000 });
  expect(new URL(page.url()).searchParams.has('auth')).toBe(false);
  await expect(page.getByTestId('account-chip')).toBeVisible();
  await page.getByTestId('chip-signin').click();
  await expect(page.getByTestId('google-login')).toBeVisible();
  await shot(page, info.project.name, 'signin');
  await page.getByTestId('google-login').click();
  await expect.poll(() => signInRequested, { timeout: 30_000 }).toBe(true);
});

test('studio card: "Made by Outlier Devs" shows first, links both makers, any key skips it', async ({ page }, info) => {
  test.setTimeout(4 * 60_000);
  await page.goto('/?probe&front&lang=en');
  const card = page.getByTestId('brand-intro');
  await expect(card).toBeVisible({ timeout: 60_000 });
  await expect(card).toContainText('Made by');
  await expect(card).toContainText('Outlier Devs');
  const links = page.getByTestId('brand-link');
  await expect(links).toHaveCount(BRAND_INTRO.makers.length);
  for (const [i, maker] of BRAND_INTRO.makers.entries()) {
    await expect(card).toContainText(maker.name);
    const link = links.nth(i);
    await expect(link).toHaveAttribute('href', maker.siteUrl);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);
  }
  await page.waitForTimeout(1800);
  await page.screenshot({ path: `${SHOTS_DIR}/${info.project.name}-front-brand.png` });
  // Next visit: the short card. Skip it right away; it must go well before it would have ended by itself.
  await page.reload();
  await expect(card).toBeVisible({ timeout: 60_000 });
  const shown = Date.now();
  await page.keyboard.press('Space');
  await expect(card).toHaveCount(0, { timeout: 5_000 });
  expect(Date.now() - shown).toBeLessThan(1_000 * (BRAND_INTRO.short + BRAND_INTRO.fade));
  // The game kept loading behind it: the splash is there, or play has already begun, never a blank screen.
  await expect(page.getByTestId('loading').or(page.getByTestId('hud')).first()).toBeVisible();
  // A returning player goes straight into play: no title menu on the way.
  await expect(page.getByTestId('hud')).toBeVisible({ timeout: 240_000 });
  await expect(page.getByTestId('title')).toHaveCount(0);
});
