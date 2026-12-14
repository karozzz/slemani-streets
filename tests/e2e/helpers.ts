import type { Page } from '@playwright/test';
import { PICKUP_SPOTS } from '../../src/content/pickups';

export const SHOTS_DIR = 'docs/screenshots/latest';

/** Opens the game and waits until the initial chunk ring is loaded and the HUD is up. */
export async function openGame(page: Page, query = ''): Promise<void> {
  await page.goto(`/?probe&mode=fly${query}`);
  await page.waitForFunction(() => window.__shar !== undefined, undefined, { timeout: 120_000 });
  await page.getByTestId('hud').waitFor({ state: 'visible', timeout: 150_000 });
}

export async function goToSpotAndSettle(page: Page, spot: string): Promise<void> {
  await page.evaluate((id) => window.__shar?.game.goToSpot(id), spot);
  await page.waitForFunction(() => window.__shar?.game.chunksSettled() === true, undefined, { timeout: 120_000 });
  // The held view draws again once the ring is in, and nothing is drawn before that: one frame finished after the
  // ring settled already shows the new spot.
  const drawn = await page.evaluate(() => window.__shar?.game.framesDrawn ?? 0);
  await page.waitForFunction((n) => (window.__shar?.game.framesDrawn ?? 0) >= n + 1, drawn, { timeout: 120_000 });
}

/**
 * Photo at a spot: the game draws nothing until the ring is in, draws one frame, then stops its loop, so the capture
 * doesn't wait behind queued frames (on CPU rendering that cut a 1080p capture from ~30 s to a few seconds).
 */
export async function photoAtSpot(page: Page, spot: string, path: string): Promise<void> {
  await page.evaluate((id) => window.__shar?.game.goToSpot(id, true), spot);
  await page.waitForFunction(() => window.__shar?.game.isFrozen === true, undefined, { timeout: 240_000 });
  await page.screenshot({ path, timeout: 120_000 });
  await page.evaluate(() => window.__shar?.game.unfreeze());
}

/**
 * The start (`FRONT_DOOR.start`, Sara Square) is a short walk from the Great Mosque's quiet zone, and the spawn snaps to
 * the nearest walk: specs that need guns, jobs or street events move to a landmark-free spot ~600 m east first so they
 * never depend on it.
 */
export async function leaveQuietZones(page: Page): Promise<void> {
  await page.evaluate(() => window.__shar?.game.fastTravel({ x: 600, z: 0 }, null));
  await page.waitForFunction(() => window.__shar?.game.chunksSettled() === true, undefined, { timeout: 150_000 });
  await page.waitForFunction(() => document.querySelector('[data-testid="travel-overlay"]') === null);
  // The overlay may not be mounted yet on the first poll; the game's own travel state is the truth. Input is dropped
  // while it is set, so a mouse press made too early never registers and a held button never fires.
  await page.waitForFunction(() => Reflect.get(window.__shar?.game ?? {}, 'travel') === null, undefined, {
    timeout: 150_000,
  });
}

/**
 * Walks the player beside a pickup spot and waits until it is placed: pickups only exist near the player, and the
 * start (`FRONT_DOOR.start`) may be a few hundred metres from them.
 */
export async function goToPickupSpot(page: Page, id: string): Promise<void> {
  const spot = PICKUP_SPOTS.find((p) => p.id === id);
  if (!spot) throw new Error(`no pickup spot ${id}`);
  const at = { lat: spot.lat + 0.00003, lon: spot.lon };
  await page.waitForFunction((t) => window.__shar?.game.probeGoTo(t) === true, at, { timeout: 60_000 });
  await page.waitForFunction((pid) => window.__shar?.game.features.pickupProbe.some((p) => p.id === pid) === true, id, {
    timeout: 120_000,
  });
}
