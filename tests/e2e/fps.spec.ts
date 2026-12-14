import { writeFile, mkdir } from 'node:fs/promises';
import { test } from '@playwright/test';
import { goToSpotAndSettle, openGame } from './helpers';

/** FPS probe at the bazaar: samples rAF frame times for 6 s and records renderer stats. */
test('fps probe', async ({ page }, info) => {
  await openGame(page);
  await goToSpotAndSettle(page, 'bazaar');
  const result = await page.evaluate(
    () =>
      new Promise<{ frames: number; avg: number; min1s: number; worstMs: number }>((resolve) => {
        const times: number[] = [];
        const start = performance.now();
        const tick = (t: number): void => {
          times.push(t);
          if (t - start < 6000) requestAnimationFrame(tick);
          else {
            const dts = times.slice(1).map((v, i) => v - (times[i] ?? v));
            const perSecond: number[] = [];
            for (let s = 0; s < 6; s++)
              perSecond.push(times.filter((v) => v - start >= s * 1000 && v - start < (s + 1) * 1000).length);
            resolve({
              frames: times.length,
              avg: times.length / ((t - start) / 1000),
              min1s: Math.min(...perSecond),
              worstMs: Math.max(...dts),
            });
          }
        };
        requestAnimationFrame(tick);
      }),
  );
  const hud = {
    backend: await page.evaluate(() => window.__shar?.game.backend ?? null),
    hud: await page.getByTestId('hud').isVisible(),
  };
  const out = { project: info.project.name, ...result, ...hud };
  console.log(JSON.stringify(out));
  await mkdir('test-results', { recursive: true });
  await writeFile(`test-results/fps-${info.project.name}.json`, JSON.stringify(out, null, 1));
});
