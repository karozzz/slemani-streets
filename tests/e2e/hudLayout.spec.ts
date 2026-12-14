import { expect, test, type Page } from '@playwright/test';

/** Phone landscape HUD layout: nothing may sit on top of the touch buttons or other HUD pieces. */
test.skip(({ isMobile }) => !isMobile, 'phone layout only');

type Box = { left: number; top: number; right: number; bottom: number };

async function box(page: Page, selector: string): Promise<Box | null> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  }, selector);
}

function intersects(a: Box, b: Box): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

async function boot(page: Page, query: string): Promise<void> {
  await page.goto(`/?probe&tier=low${query}`);
  await page.getByTestId('hud').waitFor({ state: 'visible', timeout: 240_000 });
}

for (const lang of ['ckb', 'ar']) {
  test(`on foot (${lang}): the status chip stays clear of the touch buttons`, async ({ page }) => {
    await boot(page, `&lang=${lang}`);
    const chip = await box(page, '.status-chip');
    const buttons = await box(page, '.foot-buttons');
    expect(chip).not.toBeNull();
    expect(buttons).not.toBeNull();
    if (!chip || !buttons) return;
    expect(intersects(chip, buttons)).toBe(false);
    expect(chip.left).toBeLessThan(buttons.left);
  });

  test.describe(`small phone (${lang})`, () => {
    test.use({ viewport: { width: 667, height: 375 } });
    test(`on foot (${lang}): the map credit stays clear of the touch buttons`, async ({ page }) => {
      await boot(page, `&lang=${lang}`);
      const credit = await box(page, '.attribution');
      const buttons = await box(page, '.foot-buttons');
      expect(credit).not.toBeNull();
      expect(buttons).not.toBeNull();
      if (credit && buttons) expect(intersects(credit, buttons)).toBe(false);
    });
  });

  test(`driving (${lang}): the status chip stays clear of the pedals`, async ({ page }) => {
    await boot(page, `&lang=${lang}&mode=drive`);
    const chip = await box(page, '.status-chip');
    const pedals = await box(page, '.pedals');
    expect(chip).not.toBeNull();
    expect(pedals).not.toBeNull();
    if (!chip || !pedals) return;
    expect(intersects(chip, pedals)).toBe(false);
  });
}

for (const lang of ['ckb', 'en']) {
  test(`follow chip (${lang}): inside the top bar, and clear of the title menu`, async ({ page }) => {
    await boot(page, `&lang=${lang}`);
    const inBar = await page.evaluate(() => document.querySelector('.top-bar .follow-chip') !== null);
    expect(inBar).toBe(true);
    const chip = await box(page, '.top-bar .follow-chip');
    for (const sel of ['.status-chip', '.list-chip', '.radar', '.foot-buttons']) {
      const other = await box(page, sel);
      if (chip && other) expect(intersects(chip, other), sel).toBe(false);
    }
    await page.goto(`/?lang=${lang}`);
    const menu = page.locator('.fd-btn-menu').first();
    await menu.waitFor({ state: 'visible', timeout: 120_000 });
    const titleChip = await box(page, '.fd-top-end .follow-chip');
    expect(titleChip).not.toBeNull();
    for (const b of await page.locator('.fd-btn-menu').all()) {
      const r = await b.boundingBox();
      if (titleChip && r) {
        const other = { left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height };
        expect(intersects(titleChip, other)).toBe(false);
      }
    }
  });
}

test('move stick: idle ring in the corner, follows the left thumb, goes back when released', async ({
  page,
  context,
}) => {
  await boot(page, '&lang=en');
  const idle = await box(page, '.move-stick-base');
  expect(idle).not.toBeNull();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 260, y: 250, id: 1 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 300, y: 225, id: 1 }] });
  await expect
    .poll(async () => {
      const base = await box(page, '.move-stick-base');
      return base ? Math.round((base.left + base.right) / 2) : null;
    })
    .toBe(260);
  const base = await box(page, '.move-stick-base');
  const knob = await box(page, '.move-stick-knob');
  expect(base && Math.round((base.top + base.bottom) / 2)).toBe(250);
  expect(knob && Math.round((knob.left + knob.right) / 2)).toBe(300);
  expect(knob && Math.round((knob.top + knob.bottom) / 2)).toBe(225);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect
    .poll(async () => {
      const b = await box(page, '.move-stick-base');
      return b ? Math.round(b.left) : null;
    })
    .toBe(idle ? Math.round(idle.left) : null);
});

test('new player: Start is in view without scrolling, the intro card fits and leaves the HUD alone', async ({
  page,
}) => {
  test.setTimeout(10 * 60_000);
  await page.goto('/?probe&front&newPlayer&tier=low&lang=ckb');
  await expect(page.getByTestId('title')).toBeVisible({ timeout: 240_000 });
  await page.getByTestId('menu-new').click();
  await expect(page.getByTestId('creator')).toBeVisible({ timeout: 240_000 });
  const viewport = page.viewportSize();
  const start = await box(page, '[data-testid=creator-start]');
  expect(start).not.toBeNull();
  if (!start || !viewport) return;
  expect(start.top).toBeGreaterThanOrEqual(0);
  expect(start.bottom).toBeLessThanOrEqual(viewport.height);

  await page.getByTestId('creator-name').fill('Karwan');
  await page.getByTestId('creator-tab-clothing').click();
  await page.locator('.stu-outfits [role=radio]').first().click();
  await page.getByTestId('creator-start').click();
  await page.getByTestId('creator-confirm').click();

  // The opening is the chapter's intro card over the establishing shot.
  await expect(page.getByTestId('intro')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.fd-intro-title')).toBeVisible();
  const card = await box(page, '.fd-intro-title');
  expect(
    card && card.left >= 0 && card.right <= viewport.width && card.top >= 0 && card.bottom <= viewport.height,
  ).toBe(true);
  const objective = await box(page, '.objective');
  const objectiveHidden = await page.evaluate(() => {
    const el = document.querySelector('.objective');
    return el === null || getComputedStyle(el).visibility === 'hidden';
  });
  expect(card).not.toBeNull();
  if (card && objective) expect(objectiveHidden || !intersects(card, objective)).toBe(true);
  // The story's dialogue layout checks are gone with the story: a new player starts in free roam, no conversation.
});

test('phone: taps on the handset reach it, not the HUD chip underneath', async ({ page }) => {
  await boot(page, '&lang=en');
  await page.keyboard.press('KeyT');
  const head = page.locator('.phone-head');
  await head.waitFor({ state: 'visible' });
  const hitsPhone = await head.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  });
  expect(hitsPhone).toBe(true);
});
