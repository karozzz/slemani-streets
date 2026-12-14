# ADR-039: Accounts API and city data on a Cloudflare Worker, site stays on Vercel

Status: Accepted (2026-11-09). Supersedes the "Vercel `/api` functions" part of ADR-027 and the HTTP access in
ADR-038.

## Context

Through the D1 HTTP API (ADR-038) every query was an extra round trip and counted against Cloudflare's API rate
limit (~1,200 requests / 5 min per token), which caps cloud saves at a few dozen players online. The 112 MB of city
chunks were the bulk of Vercel's bandwidth, the one limit that would pause a Hobby site. G wants to keep the
`gtasuli.vercel.app` address.

## Decision

- One Worker, `gtasuli` (`wrangler.jsonc`, `worker/index.ts`): `/api/*` runs the existing Node handlers via
  `node:http` on `nodejs_compat`, with D1 bound directly (`fromD1Binding`). `/city/*` is served from the Worker's static
  assets (`public/`), which are free and do not run the Worker; `public/_headers` adds CORS and cache rules.
- Vercel keeps the site and rewrites `/api/:path*` to the Worker, so the browser, the session cookie and the Google
  callback stay on the Vercel domain. `APP_ORIGIN` (a Worker var) pins redirects and cookies to it.
- Production builds fetch the city from `VITE_CITY_URL` (the Worker); `.vercelignore` keeps `public/city` out of
  Vercel uploads. Local runs still serve `public/city`.
- Google and session secrets live in the Worker (`wrangler secret put`); the Vercel functions in `api/` are removed.
- Autosave every 45 s (was 10 s) plus page hide and payouts.

## Consequences

- No API rate limit and no HTTP hop for queries; Workers free tier (100k requests/day) and D1 free tier
  (100k writes/day) cover roughly a thousand player-hours a day.
- Deploying is two steps: `npm run worker:deploy` (API + city) and the Vercel deploy (site). City re-bakes need a
  Worker deploy.
- `wrangler dev` does not start under Node 26 on macOS (`spawn EBADF` from workerd); test on a `workers.dev`
  deploy instead.
