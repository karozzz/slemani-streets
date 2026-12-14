# Setup: environment variables and API keys

What you need to configure so **Slemani Streets** runs with Google sign-in and cloud saves.

**Short version:** the game runs without any keys. Without them everyone plays as a **guest** (progress saved in
the browser) and no sign-in button is shown. To turn on accounts you need **6 required values + 2 optional**, all
set in **Vercel → Project → Settings → Environment Variables**:

| Variable                | Required    | What it is                                                                       | Where you get it                |
| ----------------------- | ----------- | -------------------------------------------------------------------------------- | ------------------------------- |
| `CLOUDFLARE_ACCOUNT_ID` | yes         | Cloudflare account ID                                                            | Cloudflare dashboard (step 1)   |
| `D1_DATABASE_ID`        | yes         | ID of the D1 database                                                            | Cloudflare dashboard (step 1)   |
| `CLOUDFLARE_API_TOKEN`  | yes         | API token with D1 Edit only — **keep secret**                                    | Cloudflare dashboard (step 1)   |
| `GOOGLE_CLIENT_ID`      | yes         | OAuth client ID                                                                  | Google Cloud Console (step 2)   |
| `GOOGLE_CLIENT_SECRET`  | yes         | OAuth client secret — **keep secret**                                            | Google Cloud Console (step 2)   |
| `SESSION_SECRET`        | yes         | Random string, **at least 32 characters**, signs login cookies — **keep secret** | You generate it (step 3)        |
| `APP_ORIGIN`            | recommended | Your public site address, e.g. `https://gtasuli.vercel.app`                      | Your domain                     |
| `VITE_CONTACT_EMAIL`    | optional    | Public contact email shown in the Privacy Policy and Terms                       | Any address you want to publish |

No other API keys are used: the city data, terrain, fonts and sounds are all built into the game, and there are no
analytics, ads or third-party scripts. If **any** of the six required values is missing or `SESSION_SECRET` is
shorter than 32 characters, accounts stay off and the game quietly falls back to guest play.

> **Since ADR-039 (2026-11-09):** `/api` runs on the Cloudflare Worker `gtasuli` (`wrangler.jsonc`), and Vercel only
> forwards `/api/*` to it. The Google values and `SESSION_SECRET` are Worker secrets (`npx wrangler secret put <NAME>`),
> `APP_ORIGIN` is a Worker var, and D1 is bound directly (no Cloudflare token needed at runtime). Vercel needs only
> `VITE_CITY_URL` (the Worker's `/city`). Deploy the Worker with `npm run worker:deploy`, the site with Vercel. The
> steps below still apply for creating the Google client and the D1 database.

---

## Step 1 — Cloudflare D1 database

1. Cloudflare dashboard → **Workers & Pages → D1 → Create database** (any name, e.g. `gtasuli`). Copy its
   **Database ID** → `D1_DATABASE_ID`.
2. Your **Account ID** is on the account home page (or in the dashboard URL) → `CLOUDFLARE_ACCOUNT_ID`.
3. **My Profile → API Tokens → Create Token → Create Custom Token**: permission **Account → D1 → Edit**, nothing
   else → `CLOUDFLARE_API_TOKEN`.

## Step 2 — Google sign-in (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`)

In **Google Cloud Console** (console.cloud.google.com), create or pick a project, then:

1. **APIs & Services → OAuth consent screen** (Google Auth Platform → Branding / Audience):
   - User type: **External**.
   - App name: `Slemani Streets` (or the final name), user support email, app logo (120×120 px).
   - Authorised domain: the domain the game runs on, e.g. `gtasuli.vercel.app`. A custom domain you own is easier
     if Google later asks you to verify the app's branding (it checks domain ownership in Google Search Console).
   - App home page: `https://<your-domain>/`
   - Privacy policy: `https://<your-domain>/privacy`
   - Terms of service: `https://<your-domain>/terms`
   - Developer contact email.
   - Scopes: only **`openid`**, **`email`**, **`profile`** (non-sensitive — no extra Google review needed).
   - **Publish the app** (move it from "Testing" to "In production"), otherwise only listed test users can sign in.
2. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**.
   - Authorised JavaScript origins: `https://<your-domain>`
   - Authorised redirect URIs: **`https://<your-domain>/api/auth/callback`** (must match exactly, including
     `https` and no trailing slash).
   - Save, then copy the **Client ID** → `GOOGLE_CLIENT_ID` and the **Client secret** → `GOOGLE_CLIENT_SECRET`.

Only `main` deploys to production. Preview URLs (other branches) have different addresses, so sign-in only works
on the domain(s) you list in the redirect URIs.

## Step 3 — Session secret (`SESSION_SECRET`)

Generate a long random value (at least 32 characters) on any computer:

```bash
openssl rand -base64 48
```

or in a browser console: `crypto.getRandomValues(new Uint8Array(48)).reduce((s, b) => s + b.toString(16).padStart(2, '0'), '')`

Paste the result as `SESSION_SECRET`. Changing it later signs everyone out (they just sign in again; no data is
lost).

## Step 4 — Put the values in Vercel

Vercel → your project → **Settings → Environment Variables**. Add each variable from the table above for the
**Production** environment (add Preview too only if you also registered preview URLs in Google). Recommended:

- `APP_ORIGIN = https://<your-domain>` — pins the address used for the Google redirect and login cookies.
- `VITE_CONTACT_EMAIL = you@example.com` — optional. It is built into the page, so **redeploy after setting it**.

Then **redeploy** (Deployments → latest → ⋯ → Redeploy) so the new values are used.

## Step 5 — Create the database tables

Run once now, and again whenever a new version changes `db/schema.sql` (it is safe to run repeatedly):

```bash
npm ci
CLOUDFLARE_ACCOUNT_ID=… D1_DATABASE_ID=… CLOUDFLARE_API_TOKEN=… npm run db:migrate
```

or put the three values in a file named `.env.local` in the repo root (it is git-ignored) and run
`npm run db:migrate`. It creates the `users`, `characters` and `progress` tables. Expected output: `db:migrate done (users, characters, progress)`.

## Step 6 — Check it works

1. Open `https://<your-domain>/api/auth/config` → it should show `{"enabled":true}`.
   `{"enabled":false}` means a required variable is missing, `SESSION_SECRET` is too short, or `APP_ORIGIN` is
   not a valid `https://…` address.
2. Open the game → the title screen shows a **Sign in** button in the top corner.
3. Sign in with Google → you come back to the title with "Signed in" and your avatar in the corner.
4. Open `https://<your-domain>/privacy` and `/terms` → both pages load (Google checks these).

---

## Local development (optional)

`npm run dev` serves only the game (no `/api`), so you always play as a guest there — that's expected. To test
sign-in locally, use the Vercel CLI, which runs the `/api` functions too:

```bash
npm i -g vercel
vercel link            # once, pick the project
vercel env pull .env.local
vercel dev             # http://localhost:3000
```

and add `http://localhost:3000` (JavaScript origin) and `http://localhost:3000/api/auth/callback` (redirect URI)
to the Google OAuth client. Don't set `APP_ORIGIN` in `.env.local` (or set it to `http://localhost:3000`).

## Troubleshooting

| Symptom                                         | Fix                                                                                                                                             |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| No sign-in button                               | `/api/auth/config` says `enabled:false` → check the four required variables and redeploy.                                                       |
| Google says `redirect_uri_mismatch`             | The redirect URI in Google must be exactly `https://<your-domain>/api/auth/callback`; set `APP_ORIGIN` to the same domain.                      |
| Google says "access blocked / app not verified" | Publish the consent screen (step 2.1) or add yourself as a test user.                                                                           |
| "Sign-in didn't work" after Google              | Database unreachable or tables missing → check the three Cloudflare values and run `npm run db:migrate`. Vercel → Logs shows `login failed: …`. |
| "Couldn't reach your account"                   | `/api` errors or timeouts; players continue as guests. Check Vercel function logs and the database.                                             |
| Everyone got signed out                         | `SESSION_SECRET` changed — expected.                                                                                                            |

## Safety

- Never commit secrets: `.env`, `.env.local` are git-ignored; keep real values only in Vercel.
- `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET` and the database password are secrets. `GOOGLE_CLIENT_ID`,
  `APP_ORIGIN` and `VITE_CONTACT_EMAIL` are public.
- If a secret leaks: create a new one (new client secret in Google, new `SESSION_SECRET`, new database password),
  update Vercel, redeploy.

More background: `docs/adr/027-accounts-google-postgres.md`, `docs/adr/038-cloudflare-d1-database.md`, `docs/adr/032-front-door.md`, `.env.example`,
`docs/sweep/onboarding.md`.
