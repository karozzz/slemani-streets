import { createServer } from 'node:http';
import { httpServerHandler } from 'cloudflare:node';
import { env } from 'cloudflare:workers';
import { loadConfig } from '../server/config.js';
import { createGoogleJwks } from '../server/google.js';
import type { Deps } from '../server/handlers.js';
import { fromD1Binding } from '../server/pool.js';
import { createRouter } from '../server/router.js';

/**
 * Cloudflare Worker (ADR-039): `/api/*` runs the same Node handlers as the tests, with D1 bound directly; `/city/*`
 * is served from the Worker's static assets before this code runs. Vercel forwards `/api/*` here, so the site, its
 * cookies and the Google callback stay on the Vercel domain.
 */
const config = loadConfig({
  APP_ORIGIN: env.APP_ORIGIN,
  GOOGLE_CLIENT_ID: env.GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET: env.GOOGLE_CLIENT_SECRET,
  SESSION_SECRET: env.SESSION_SECRET,
});
const deps: Deps | null = config
  ? {
      config,
      db: fromD1Binding(env.DB),
      fetch: globalThis.fetch.bind(globalThis),
      jwks: createGoogleJwks(),
      now: () => new Date(),
    }
  : null;

const PORT = 8080;
createServer((req, res) => void createRouter(() => deps)(req, res)).listen(PORT);

export default httpServerHandler({ port: PORT });
