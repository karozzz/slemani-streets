import { defineConfig, devices } from '@playwright/test';

/** Desktop 1920×1080 and mobile landscape 915×412 (handoff §16); an upright phone 375×667 for the screen pass (G07). */
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 180_000,
  expect: { timeout: 60_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    launchOptions: {
      // SwiftShader WebGL needs the explicit opt-in on current Chromium (the silent software fallback is going away).
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    },
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1920, height: 1080 } } },
    {
      name: 'mobile-landscape',
      use: { ...devices['Pixel 7 landscape'], viewport: { width: 915, height: 412 } },
    },
    {
      // Upright, play waits behind the rotate card: only the screen spec means anything here.
      name: 'mobile-portrait',
      testMatch: /screen\.spec\.ts/,
      use: { ...devices['Pixel 7'], viewport: { width: 375, height: 667 } },
    },
  ],
  webServer: {
    // Builds first, so the suite never runs against a stale dist/ (an already running server is still reused).
    command: 'npm run build && npm run preview',
    url: 'http://localhost:4173',
    reuseExistingServer: true,
    timeout: 240_000,
  },
});
