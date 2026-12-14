import { expect, test, type Page } from '@playwright/test';
import { SHOTS_DIR, leaveQuietZones } from './helpers';

async function startInCar(page: Page): Promise<void> {
  await page.goto('/?probe&tier=low&lang=en&mode=drive');
  await page.waitForFunction(
    () => window.__shar?.game.carState !== null && window.__shar?.game.chunksSettled() === true,
    undefined,
    { timeout: 150_000 },
  );
  await leaveQuietZones(page);
  await page.waitForFunction(() => window.__shar?.game.carState !== null, undefined, { timeout: 60_000 });
  // Keys are ignored while the screen fades back in after the travel.
  await page.waitForTimeout(2000);
}

test('get out of the car, shoot, raise heat, carjack a car', async ({ page }, info) => {
  test.setTimeout(8 * 60_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await startInCar(page);

  // F: out of the car, on foot with a pistol; F next to the car gets back in.
  await page.keyboard.press('KeyF');
  await page.waitForFunction(() => window.__shar?.game.footState !== null, undefined, { timeout: 30_000 });
  await expect(page.getByTestId('weapon')).toBeVisible();
  // Keyboard hint on desktop, a button on touch screens.
  const prompt = info.project.name === 'mobile-landscape' ? 'touch-enter' : 'prompt';
  await expect(page.getByTestId(prompt)).toContainText('Get in');
  await page.keyboard.press('KeyF');
  await page.waitForFunction(() => window.__shar?.game.hudProbe.mode === 'drive', undefined, { timeout: 30_000 });
  await page.keyboard.press('KeyF');
  await page.waitForFunction(() => window.__shar?.game.footState !== null, undefined, { timeout: 30_000 });

  // Rifle, aim at the nearest adult and fire: ammo goes down, gunfire is witnessed (heat ≥ 1).
  await page.keyboard.press('Digit4');
  await page.waitForFunction(() => window.__shar?.game.footState?.weapon === 'rifle', undefined, { timeout: 30_000 });
  await page.waitForFunction(() => window.__shar?.game.aimAtNearestPed() !== null, undefined, { timeout: 120_000 });
  const before = await page.evaluate(() => window.__shar?.game.footState);
  await page.mouse.move(400, 300);
  // The first click only captures the mouse (or is refused, in headless Chrome); the press after it fires.
  await page.mouse.click(400, 300);
  await page.waitForTimeout(300);
  await page.mouse.down({ button: 'right' });
  await page.mouse.down();
  for (let i = 0; i < 12; i++) {
    await page.evaluate(() => window.__shar?.game.aimAtNearestPed());
    await page.waitForTimeout(250);
  }
  await expect(page.getByTestId('crosshair')).toBeVisible();
  await page.screenshot({ path: `${SHOTS_DIR}/${info.project.name}-on-foot-aiming.png` });
  await page.mouse.up();
  await page.mouse.up({ button: 'right' });
  const after = await page.evaluate(() => window.__shar?.game.footState);
  expect(after?.weapon).toBe('rifle');
  expect((after?.mag ?? 0) + (after?.reserve ?? 0)).toBeLessThan((before?.mag ?? 0) + (before?.reserve ?? 0));
  await page.waitForFunction(() => (window.__shar?.game.hudProbe.heat ?? 0) >= 1, undefined, { timeout: 30_000 });
  await expect(page.getByTestId('heat')).toBeVisible();

  // Take a sedan out of traffic: the driver gets out, the player drives it.
  await page.waitForFunction(() => window.__shar?.game.standByTraffic() === true, undefined, { timeout: 120_000 });
  await page.waitForFunction(() => window.__shar?.game.hudProbe.prompt === 'carjack', undefined, { timeout: 30_000 });
  await page.keyboard.press('KeyF');
  await page.waitForFunction(() => window.__shar?.game.hudProbe.mode === 'drive', undefined, { timeout: 30_000 });
  expect(await page.evaluate(() => window.__shar?.game.carState)).not.toBeNull();
  expect(errors).toEqual([]);
});

test('knocked out: the player comes round nearby with full health and no heat', async ({ page }) => {
  test.setTimeout(8 * 60_000);
  await startInCar(page);
  await page.keyboard.press('KeyF');
  await page.waitForFunction(() => window.__shar?.game.footState !== null, undefined, { timeout: 30_000 });
  const before = await page.evaluate(() => window.__shar?.game.footState);
  await page.evaluate(() => {
    const g = window.__shar?.game;
    g?.combatProbe.takeDamage(500);
  });
  await expect(page.getByTestId('knocked-out')).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(
    () => {
      const g = window.__shar?.game;
      return (
        !!g &&
        g.footState !== null &&
        g.footState.health === 100 &&
        !document.querySelector('[data-testid="travel-overlay"]')
      );
    },
    undefined,
    { timeout: 300_000 },
  );
  const after = await page.evaluate(() => window.__shar?.game.footState);
  expect(after?.heat).toBe(0);
  expect(Math.hypot((after?.x ?? 0) - (before?.x ?? 0), (after?.z ?? 0) - (before?.z ?? 0))).toBeGreaterThan(40);
});

test('fists, crouch and jump: crouch, land punches, stand back up with a jump', async ({ page }, info) => {
  test.setTimeout(6 * 60_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?probe&tier=low&lang=en');
  await page.waitForFunction(
    () => window.__shar?.game.footState !== null && window.__shar?.game.chunksSettled() === true,
    undefined,
    { timeout: 150_000 },
  );
  // Punches are weapons too.
  await leaveQuietZones(page);

  // Q holsters to fists: no ammo counter, no crosshair.
  await page.keyboard.press('Digit1');
  await page.keyboard.press('KeyQ');
  await page.waitForFunction(() => window.__shar?.game.footState?.weapon === 'fists', undefined, { timeout: 30_000 });
  await expect(page.getByTestId('crosshair')).toHaveCount(0);

  // Crouch toggles on C.
  await page.keyboard.press('KeyC');
  await page.waitForFunction(() => window.__shar?.game.footState?.crouched === true, undefined, { timeout: 10_000 });

  // Punch the nearest adult: the punches land (on fast machines they go down; SwiftShader at 1080p runs well
  // under 1 fps, so someone who's been hit can run out of reach between two frames).
  await page.waitForFunction(() => window.__shar?.game.standByPed() === true, undefined, { timeout: 120_000 });
  await page.mouse.move(400, 300);
  // On desktop the first click only captures the mouse (it never fires); punches come with the next press.
  await page.mouse.click(400, 300);
  // Headless Chrome on macOS refuses pointer lock; the game then lets the click through, which is fine here too.
  // Headless Chrome answers a pointer-lock request late or never, and a frame can take seconds on SwiftShader, so a
  // press may land as another capture attempt (no punch). Press again until the game reports the button held,
  // telling it what headless would have said (lock refused) so the press fires.
  const press = async (): Promise<void> => {
    await page.evaluate(() => {
      const input: unknown = Reflect.get(window.__shar?.game ?? {}, 'footInput');
      if (typeof input === 'object' && input !== null) Reflect.set(input, 'lockRefusedAt', performance.now());
    });
    await page.mouse.up();
    await page.mouse.down();
  };
  await press();
  for (let i = 0; i < 60; i++) {
    const hits = (await page.evaluate(() => window.__shar?.game.hudProbe.hits)) ?? 0;
    if (hits >= 2) break;
    const held = await page.evaluate(() => {
      const input: unknown = Reflect.get(window.__shar?.game ?? {}, 'footInput');
      return typeof input === 'object' && input !== null && Reflect.get(input, 'fireHeld') === true;
    });
    if (!held) await press();
    await page.evaluate(() => window.__shar?.game.standByPed());
    if (i === 2) await page.screenshot({ path: `${SHOTS_DIR}/${info.project.name}-on-foot-punch.png` });
    await page.waitForTimeout(150);
  }
  await page.mouse.up();
  expect(await page.evaluate(() => window.__shar?.game.hudProbe.hits)).toBeGreaterThanOrEqual(2);

  // Jumping from a crouch stands the player up.
  await page.keyboard.press('Space');
  await page.waitForFunction(() => window.__shar?.game.footState?.crouched === false, undefined, { timeout: 10_000 });
  expect(errors).toEqual([]);
});
