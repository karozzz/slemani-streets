import { expect, test, type Page } from '@playwright/test';

/**
 * Instagram ads: after 2 min of play the promo video (no skip, closes when it ends), 5 min later the follow card
 * (closes after its 10 s bar), then the video again; Follow removes ads for good. The chip is always on screen.
 */
/** The ad timer caps each tick at 2 s (a throttled tab must not count hidden time), so one big jump counts as 2 s: step. */
async function playFor(page: Page, seconds: number): Promise<void> {
  for (let i = 0; i < seconds / 2; i++) await page.clock.fastForward(2000);
}

test('video ad and follow card take turns, and Follow removes them', async ({ page, context }) => {
  test.setTimeout(6 * 60_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.install();
  await page.goto('/?probe&tier=low&lang=en');
  await page.waitForFunction(() => window.__shar !== undefined, undefined, { timeout: 180_000 });
  await page.getByTestId('hud').waitFor({ state: 'visible', timeout: 240_000 });
  await expect(page.getByRole('link', { name: /Follow on Instagram @karoz\.dev/ })).toBeVisible();
  const videoAd = page.getByRole('dialog', { name: 'Video ad' });
  const card = page.getByRole('dialog', { name: 'To continue, follow us' });
  await expect(videoAd).toBeHidden();

  await playFor(page, 122);
  await expect(videoAd).toBeVisible();
  // No skip: the only button is "Tap for sound", shown when the browser blocks autoplay with sound.
  await expect(videoAd.getByRole('button', { name: /skip|close/i })).toHaveCount(0);
  // Media playback ignores the fake clock, so end the video directly.
  await videoAd.locator('video').evaluate((v) => v.dispatchEvent(new Event('ended')));
  await expect(videoAd).toBeHidden();

  await playFor(page, 302);
  await expect(card).toBeVisible();
  await expect(card.getByRole('button')).toHaveCount(0);
  await page.clock.runFor(10_000);
  await expect(card).toBeHidden();

  await playFor(page, 302);
  await expect(videoAd).toBeVisible();
  const follow = videoAd.getByRole('link', { name: /Follow @karoz\.dev/ });
  await expect(follow).toHaveAttribute('href', 'https://www.instagram.com/karoz.dev/');
  const popup = context.waitForEvent('page', { timeout: 30_000 });
  // The button pulses forever, so Playwright's "stable" check never passes; a real tap is unaffected.
  await follow.click({ force: true });
  await (await popup).close();
  await expect(videoAd).toBeHidden();

  await playFor(page, 600);
  await page.clock.runFor(2000);
  await expect(videoAd).toBeHidden();
  await expect(card).toBeHidden();
  expect(errors).toEqual([]);
});
