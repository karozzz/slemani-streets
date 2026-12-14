import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CHARACTER, NEW_PROGRESS, PROGRESS_LIMITS } from '../../src/content/character';
import { STATE_COOKIE, VERIFIER_COOKIE } from '../../server/handlers';
import { SESSION_COOKIE } from '../../server/session';
import { pkceChallenge } from '../../server/google';
import { TEST_CLIENT_ID, createHarness, type Harness } from './serverHarness';

const PROFILE = { sub: 'g-777', email: 'aso@example.com', email_verified: true, name: 'Aso Karim' };

/** Walks /api/auth/google then the callback with a Google-issued code; returns the callback response. */
async function login(h: Harness, claims: Record<string, unknown> = PROFILE): Promise<Response> {
  const start = await h.request('/api/auth/google');
  const authorize = new URL(start.headers.get('location') ?? '');
  h.google.idToken = h.keys.sign(claims);
  const state = authorize.searchParams.get('state') ?? '';
  return h.request(`/api/auth/callback?code=abc&state=${encodeURIComponent(state)}`);
}

describe('server API with accounts disabled', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await createHarness({ enabled: false });
  });
  afterEach(() => h.close());

  it('reports enabled: false', async () => {
    const res = await h.request('/api/auth/config');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ enabled: false });
  });

  it('sends the browser-facing sign-in start back to the game with auth=unavailable', async () => {
    const res = await h.request('/api/auth/google');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/?auth=unavailable');
  });

  it('sends the browser back from the callback with auth=unavailable instead of a JSON page', async () => {
    const res = await h.request('/api/auth/callback?code=a&state=b');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/?auth=unavailable');
  });

  it('answers 503 auth_disabled everywhere else', async () => {
    const calls: [string, RequestInit & { json?: unknown }][] = [
      ['/api/account', { method: 'DELETE', json: {} }],
      ['/api/auth/logout', { method: 'POST', json: {} }],
      ['/api/me', {}],
      ['/api/character', { method: 'PUT', json: DEFAULT_CHARACTER }],
      ['/api/progress', { method: 'PUT', json: NEW_PROGRESS }],
    ];
    for (const [path, init] of calls) {
      const res = await h.request(path, init);
      expect(res.status, path).toBe(503);
      expect(await res.json()).toEqual({ error: 'auth_disabled' });
    }
  });
});

describe('server API with accounts enabled', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await createHarness();
  });
  afterEach(() => h.close());

  it('reports enabled: true and rejects other methods and unknown routes', async () => {
    expect(await (await h.request('/api/auth/config')).json()).toEqual({ enabled: true });
    expect((await h.request('/api/auth/config', { method: 'POST', json: {} })).status).toBe(405);
    expect((await h.request('/api/nothing')).status).toBe(404);
    const wrong = await h.request('/api/me', { method: 'POST', json: {} });
    expect(wrong.status).toBe(405);
    expect(wrong.headers.get('allow')).toBe('GET');
  });

  describe('GET /api/auth/google', () => {
    it('redirects to Google with state and PKCE kept in short-lived httpOnly cookies', async () => {
      const res = await h.request('/api/auth/google');
      expect(res.status).toBe(302);
      const location = new URL(res.headers.get('location') ?? '');
      expect(location.origin + location.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
      expect(location.searchParams.get('client_id')).toBe(TEST_CLIENT_ID);
      expect(location.searchParams.get('redirect_uri')).toBe(`${h.origin}/api/auth/callback`);
      expect(location.searchParams.get('scope')).toBe('openid email profile');
      expect(location.searchParams.get('response_type')).toBe('code');
      expect(location.searchParams.get('prompt')).toBe('select_account');
      expect(location.searchParams.get('code_challenge_method')).toBe('S256');
      expect(location.searchParams.get('state')).toBe(h.cookies.get(STATE_COOKIE));
      expect(location.searchParams.get('code_challenge')).toBe(pkceChallenge(h.cookies.get(VERIFIER_COOKIE) ?? ''));

      const setCookies = res.headers.getSetCookie();
      expect(setCookies).toHaveLength(2);
      for (const cookie of setCookies) {
        expect(cookie).toContain('HttpOnly');
        expect(cookie).toContain('SameSite=Lax');
        expect(cookie).toContain('Max-Age=600');
        expect(cookie).not.toContain('Secure');
      }
    });

    it('redirects to /?auth=failed instead of answering JSON when the start throws', async () => {
      const res = await h.request('/api/auth/google', { headers: { 'x-forwarded-host': 'bad host/evil' } });
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/?auth=failed');
      expect(res.headers.getSetCookie()).toHaveLength(0);
    });

    it('marks the cookies Secure behind https', async () => {
      const res = await h.request('/api/auth/google', {
        headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'shar.example.com' },
      });
      expect(res.headers.getSetCookie().every((cookie) => cookie.includes('Secure'))).toBe(true);
      expect(new URL(res.headers.get('location') ?? '').searchParams.get('redirect_uri')).toBe(
        'https://shar.example.com/api/auth/callback',
      );
    });
  });

  describe('GET /api/auth/callback', () => {
    it('completes the flow: token exchange, user row, session cookie, redirect to /', async () => {
      const res = await login(h);
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/?auth=ok');

      const sessionCookie = res.headers.getSetCookie().find((cookie) => cookie.startsWith(`${SESSION_COOKIE}=`)) ?? '';
      expect(sessionCookie).toContain('HttpOnly');
      expect(sessionCookie).toContain('SameSite=Lax');
      expect(sessionCookie).toContain('Path=/;');
      expect(sessionCookie).toContain('Max-Age=2592000');
      expect(sessionCookie).not.toContain('Secure');
      expect(h.cookies.has(STATE_COOKIE)).toBe(false);
      expect(h.cookies.has(VERIFIER_COOKIE)).toBe(false);

      const exchange = h.google.tokenRequests[0];
      expect(exchange?.get('code')).toBe('abc');
      expect(exchange?.get('client_secret')).toBe('test-client-secret');
      expect(exchange?.get('redirect_uri')).toBe(`${h.origin}/api/auth/callback`);
      expect(exchange?.get('grant_type')).toBe('authorization_code');
      expect(exchange?.get('code_verifier')?.length).toBeGreaterThanOrEqual(43);

      const rows = (await h.db.query('select google_sub, email, name from users')).rows;
      expect(rows).toEqual([{ google_sub: 'g-777', email: 'aso@example.com', name: 'Aso Karim' }]);
    });

    it('stores the https picture claim and ignores other schemes', async () => {
      await login(h, { ...PROFILE, picture: 'https://lh3.googleusercontent.com/a/aso' });
      expect((await h.db.query('select picture from users')).rows).toEqual([
        { picture: 'https://lh3.googleusercontent.com/a/aso' },
      ]);
      h.cookies.clear();
      await login(h, { ...PROFILE, picture: 'http://insecure.example/a.png' });
      expect((await h.db.query('select picture from users')).rows).toEqual([{ picture: null }]);
    });

    it('ignores a picture claim that is not on a Google photo host', async () => {
      await login(h, { ...PROFILE, picture: 'https://tracker.example/pixel.png' });
      expect((await h.db.query('select picture from users')).rows).toEqual([{ picture: null }]);
    });

    it('redirects to /?auth=failed (not JSON) when the host cannot be trusted', async () => {
      const res = await h.request('/api/auth/callback?code=a&state=b', {
        headers: { 'x-forwarded-host': 'evil.example/path' },
      });
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/?auth=failed');
      expect(h.google.tokenRequests).toHaveLength(0);
    });

    it('sends the PKCE verifier whose S256 challenge was in the authorize URL', async () => {
      const start = await h.request('/api/auth/google');
      const authorize = new URL(start.headers.get('location') ?? '');
      h.google.idToken = h.keys.sign(PROFILE);
      await h.request(`/api/auth/callback?code=abc&state=${authorize.searchParams.get('state')}`);
      const verifier = h.google.tokenRequests[0]?.get('code_verifier') ?? '';
      expect(pkceChallenge(verifier)).toBe(authorize.searchParams.get('code_challenge'));
    });

    it('reuses the same user on a second login', async () => {
      await login(h);
      h.cookies.clear();
      await login(h, { ...PROFILE, name: 'Aso K.' });
      const rows = (await h.db.query('select name from users')).rows;
      expect(rows).toEqual([{ name: 'Aso K.' }]);
    });

    it('redirects to /?auth=failed on a state mismatch without calling Google', async () => {
      await h.request('/api/auth/google');
      const res = await h.request('/api/auth/callback?code=abc&state=forged');
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/?auth=failed');
      expect(h.google.tokenRequests).toHaveLength(0);
      expect(h.cookies.has(SESSION_COOKIE)).toBe(false);
    });

    it('redirects to /?auth=failed without the state cookies, with an OAuth error, or without a code', async () => {
      expect((await h.request('/api/auth/callback?code=abc&state=s')).headers.get('location')).toBe('/?auth=failed');
      const start = await h.request('/api/auth/google');
      const state = new URL(start.headers.get('location') ?? '').searchParams.get('state');
      expect((await h.request(`/api/auth/callback?error=server_error&state=${state}`)).headers.get('location')).toBe(
        '/?auth=failed',
      );
      expect((await h.request(`/api/auth/callback?state=${state}`)).headers.get('location')).toBe('/?auth=failed');
    });

    it('redirects to /?auth=cancelled when the player denied access, without calling Google', async () => {
      const start = await h.request('/api/auth/google');
      const state = new URL(start.headers.get('location') ?? '').searchParams.get('state');
      const res = await h.request(`/api/auth/callback?error=access_denied&state=${state}`);
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/?auth=cancelled');
      expect(h.google.tokenRequests).toHaveLength(0);
      expect(h.cookies.has(STATE_COOKIE)).toBe(false);
      expect(h.cookies.has(SESSION_COOKIE)).toBe(false);
    });

    it('redirects to /?auth=failed when Google rejects the code', async () => {
      const start = await h.request('/api/auth/google');
      const state = new URL(start.headers.get('location') ?? '').searchParams.get('state');
      h.google.status = 400;
      const res = await h.request(`/api/auth/callback?code=abc&state=${state}`);
      expect(res.headers.get('location')).toBe('/?auth=failed');
      expect((await h.db.query('select 1 from users')).rows).toHaveLength(0);
    });

    it('redirects to /?auth=failed for an unverified email, wrong audience and expired token', async () => {
      const cases: [string, () => Promise<string>][] = [
        ['unverified', () => h.keys.sign({ ...PROFILE, email_verified: false })],
        ['audience', () => h.keys.sign(PROFILE, { audience: 'other-client' })],
        ['issuer', () => h.keys.sign(PROFILE, { issuer: 'https://evil.example' })],
        ['expired', () => h.keys.sign(PROFILE, { expiresInSeconds: -120 })],
      ];
      for (const [label, makeToken] of cases) {
        h.cookies.clear();
        const start = await h.request('/api/auth/google');
        const state = new URL(start.headers.get('location') ?? '').searchParams.get('state');
        h.google.idToken = makeToken();
        const res = await h.request(`/api/auth/callback?code=abc&state=${state}`);
        expect(res.headers.get('location'), label).toBe('/?auth=failed');
        expect(h.cookies.has(SESSION_COOKIE), label).toBe(false);
      }
      expect((await h.db.query('select 1 from users')).rows).toHaveLength(0);
    });
  });

  describe('POST /api/auth/logout', () => {
    it('clears the session cookie and answers 204', async () => {
      await login(h);
      expect(h.cookies.has(SESSION_COOKIE)).toBe(true);
      const res = await h.request('/api/auth/logout', { method: 'POST', json: {} });
      expect(res.status).toBe(204);
      expect(res.headers.getSetCookie()[0]).toContain('Max-Age=0');
      expect(h.cookies.has(SESSION_COOKIE)).toBe(false);
      expect((await h.request('/api/me')).status).toBe(401);
    });

    it('requires the CSRF header and a JSON content type', async () => {
      await login(h);
      expect((await h.request('/api/auth/logout', { method: 'POST', json: {}, csrf: false })).status).toBe(403);
      expect((await h.request('/api/auth/logout', { method: 'POST' })).status).toBe(403);
      expect(h.cookies.has(SESSION_COOKIE)).toBe(true);
    });
  });

  describe('GET /api/me', () => {
    it('answers 401 without a session, with a tampered one, and for a deleted user', async () => {
      expect(await (await h.request('/api/me')).json()).toEqual({ error: 'unauthenticated' });
      expect((await h.request('/api/me', { headers: { cookie: `${SESSION_COOKIE}=garbage` } })).status).toBe(401);
      await login(h);
      expect((await h.request('/api/me')).status).toBe(200);
      await h.db.query('delete from users');
      expect((await h.request('/api/me')).status).toBe(401);
    });

    it('returns the user, a null character and new-game progress for a fresh account', async () => {
      await login(h);
      const res = await h.request('/api/me');
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const body = (await res.json()) as {
        user: { id: string; email: string; name: string; picture: string | null };
        character: unknown;
        progress: unknown;
        savedAt: unknown;
      };
      expect(body.user).toEqual({
        id: expect.stringMatching(/^[0-9a-f]{32}$/),
        email: 'aso@example.com',
        name: 'Aso Karim',
        picture: null,
      });
      expect(body.character).toBeNull();
      expect(body.progress).toEqual(NEW_PROGRESS);
      expect(body.savedAt).toBeNull();
      expect(JSON.stringify(body)).not.toContain('g-777');
    });
  });

  describe('GET /api/me profile fields', () => {
    it('includes the picture, play time and the ISO time of the last save', async () => {
      await login(h, { ...PROFILE, picture: 'https://lh3.googleusercontent.com/a/aso' });
      await h.request('/api/progress', { method: 'PUT', json: { cash: 7, xp: 3, completed: [], playSeconds: 5400 } });
      const me = (await (await h.request('/api/me')).json()) as {
        user: { picture: string };
        progress: unknown;
        savedAt: string;
      };
      expect(me.user.picture).toBe('https://lh3.googleusercontent.com/a/aso');
      expect(me.progress).toEqual({ cash: 7, xp: 3, completed: [], playSeconds: 5400 });
      expect(new Date(me.savedAt).toISOString()).toBe(me.savedAt);
      expect(Math.abs(Date.now() - new Date(me.savedAt).getTime())).toBeLessThan(60_000);
    });
  });

  describe('DELETE /api/account', () => {
    it('answers 401 without a session and 403 without the CSRF header', async () => {
      expect((await h.request('/api/account', { method: 'DELETE', json: {} })).status).toBe(401);
      await login(h);
      const res = await h.request('/api/account', { method: 'DELETE', json: {}, csrf: false });
      expect(res.status).toBe(403);
      expect((await h.request('/api/account', { method: 'DELETE' })).status).toBe(403);
      expect((await h.db.query('select 1 from users')).rows).toHaveLength(1);
      expect((await h.request('/api/account', { method: 'GET' })).status).toBe(405);
    });

    it('deletes the user and every row, clears the cookie and answers 204', async () => {
      await login(h);
      await h.request('/api/character', { method: 'PUT', json: DEFAULT_CHARACTER });
      await h.request('/api/progress', { method: 'PUT', json: { cash: 9, xp: 9, completed: [] } });
      await login(h, { sub: 'g-other', email: 'o@example.com', email_verified: true, name: 'Other' });
      const otherCookies = new Map(h.cookies);
      h.cookies.clear();
      await login(h);

      const res = await h.request('/api/account', { method: 'DELETE', json: {} });
      expect(res.status).toBe(204);
      expect(res.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`))).toContain('Max-Age=0');
      expect(h.cookies.has(SESSION_COOKIE)).toBe(false);
      expect((await h.db.query("select 1 from users where google_sub = 'g-777'")).rows).toHaveLength(0);
      expect((await h.db.query('select 1 from characters')).rows).toHaveLength(0);
      expect((await h.db.query('select 1 from progress')).rows).toHaveLength(0);
      expect((await h.request('/api/me')).status).toBe(401);

      for (const [name, value] of otherCookies) h.cookies.set(name, value);
      expect((await h.db.query('select 1 from users')).rows).toHaveLength(1);
    });

    it('never revives a deleted account: its old session stays dead after the same Google user signs in again', async () => {
      await login(h);
      const oldSession = h.cookies.get(SESSION_COOKIE) ?? '';
      expect((await h.request('/api/account', { method: 'DELETE', json: {} })).status).toBe(204);
      await login(h);
      const newSession = h.cookies.get(SESSION_COOKIE) ?? '';
      expect(newSession).not.toBe(oldSession);
      expect((await h.request('/api/me')).status).toBe(200);

      h.cookies.set(SESSION_COOKIE, oldSession);
      expect((await h.request('/api/me')).status).toBe(401);
      expect((await h.request('/api/progress', { method: 'PUT', json: NEW_PROGRESS })).status).toBe(401);
      expect((await h.request('/api/account', { method: 'DELETE', json: {} })).status).toBe(401);
      expect((await h.db.query('select 1 from users')).rows).toHaveLength(1);
    });

    it('cannot be triggered by a cross-site form (no JSON content type, no custom header)', async () => {
      await login(h);
      const form = await h.request('/api/account', {
        method: 'DELETE',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'a=1',
      });
      expect(form.status).toBe(403);
      const post = await h.request('/api/account', {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: '{}',
      });
      expect(post.status).toBe(405);
      expect((await h.db.query('select 1 from users')).rows).toHaveLength(1);
    });
  });

  describe('PUT /api/character and /api/progress', () => {
    beforeEach(async () => {
      await login(h);
    });

    it('saves a valid character and returns it from /api/me', async () => {
      const character = { ...DEFAULT_CHARACTER, name: 'Shene', outfit: 'f_modern_hijab' };
      const res = await h.request('/api/character', { method: 'PUT', json: character });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ character });
      const me = (await (await h.request('/api/me')).json()) as { character: unknown };
      expect(me.character).toEqual(character);
    });

    it('rejects blocked names with name_blocked and stores nothing', async () => {
      for (const name of ['Fuck', 'b1tch', 'ADMIN', 'قەحبە']) {
        const res = await h.request('/api/character', { method: 'PUT', json: { ...DEFAULT_CHARACTER, name } });
        expect(res.status, name).toBe(400);
        expect(await res.json()).toEqual({ error: 'name_blocked' });
      }
      expect((await h.db.query('select 1 from characters')).rows).toHaveLength(0);
      const fine = await h.request('/api/character', { method: 'PUT', json: { ...DEFAULT_CHARACTER, name: 'هەڵۆ' } });
      expect(fine.status).toBe(200);
    });

    it('rejects an invalid character with 400 and stores nothing', async () => {
      for (const bad of [
        { ...DEFAULT_CHARACTER, name: '<script>' },
        { ...DEFAULT_CHARACTER, name: 'x' },
        { ...DEFAULT_CHARACTER, outfit: 'k_child' },
        { ...DEFAULT_CHARACTER, skin: 99 },
        { name: 'Karwan' },
        [],
        null,
      ]) {
        const res = await h.request('/api/character', { method: 'PUT', json: bad });
        expect(res.status, JSON.stringify(bad)).toBe(400);
        expect(await res.json()).toEqual({ error: 'invalid_character' });
      }
      expect((await h.db.query('select 1 from characters')).rows).toHaveLength(0);
    });

    it('saves progress', async () => {
      const progress = { cash: 4200, xp: 310, completed: ['tea_delivery'], playSeconds: 120 };
      const res = await h.request('/api/progress', { method: 'PUT', json: progress });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ progress });
      const me = (await (await h.request('/api/me')).json()) as { progress: unknown };
      expect(me.progress).toEqual(progress);
    });

    it('keeps the stored play time when a save omits playSeconds and rejects an over-limit one', async () => {
      await h.request('/api/progress', { method: 'PUT', json: { cash: 1, xp: 1, completed: [], playSeconds: 900 } });
      const omitted = await h.request('/api/progress', { method: 'PUT', json: { cash: 2, xp: 1, completed: [] } });
      expect(await omitted.json()).toEqual({ progress: { cash: 2, xp: 1, completed: [], playSeconds: 900 } });
      const bad = await h.request('/api/progress', {
        method: 'PUT',
        json: { cash: 2, xp: 1, completed: [], playSeconds: PROGRESS_LIMITS.playSeconds + 1 },
      });
      expect(bad.status).toBe(400);
      const me = (await (await h.request('/api/me')).json()) as { progress: { playSeconds: number } };
      expect(me.progress.playSeconds).toBe(900);
    });

    it('rejects over-limit and malformed progress with 400 (no clamping) and keeps the old value', async () => {
      const kept = { cash: 10, xp: 10, completed: [], playSeconds: 0 };
      await h.request('/api/progress', { method: 'PUT', json: kept });
      for (const bad of [
        { cash: PROGRESS_LIMITS.cash + 1, xp: 0, completed: [] },
        { cash: 0, xp: PROGRESS_LIMITS.xp + 1, completed: [] },
        { cash: -1, xp: 0, completed: [] },
        { cash: 1.5, xp: 0, completed: [] },
        { cash: 0, xp: 0, completed: ['Bad Id!'] },
        { cash: 0, xp: 0, completed: Array.from({ length: PROGRESS_LIMITS.missions + 1 }, (_, i) => `m${i}`) },
        { cash: '5', xp: 0, completed: [] },
      ]) {
        const res = await h.request('/api/progress', { method: 'PUT', json: bad });
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ error: 'invalid_progress' });
      }
      const exact = { cash: PROGRESS_LIMITS.cash, xp: PROGRESS_LIMITS.xp, completed: [] };
      expect((await h.request('/api/progress', { method: 'PUT', json: exact })).status).toBe(200);
      await h.request('/api/progress', { method: 'PUT', json: kept });
      const me = (await (await h.request('/api/me')).json()) as { progress: unknown };
      expect(me.progress).toEqual(kept);
    });

    it('stores each finished job once', async () => {
      const res = await h.request('/api/progress', {
        method: 'PUT',
        json: { cash: 1, xp: 1, completed: ['ch1_homecoming', 'ch1_homecoming'] },
      });
      expect(res.status).toBe(200);
      expect((await res.json()).progress.completed).toEqual(['ch1_homecoming']);
    });

    it('answers 400 for malformed JSON and 413 for an oversized body', async () => {
      const headers = { 'content-type': 'application/json', 'x-requested-with': 'shar' };
      const broken = await h.request('/api/progress', { method: 'PUT', headers, body: '{oops' });
      expect(broken.status).toBe(400);
      expect(await broken.json()).toEqual({ error: 'invalid_json' });
      const huge = await h.request('/api/progress', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ cash: 0, xp: 0, completed: [], pad: 'x'.repeat(20_000) }),
      });
      expect(huge.status).toBe(413);
    });

    it('enforces the CSRF rule on writes', async () => {
      const noHeader = await h.request('/api/progress', { method: 'PUT', json: NEW_PROGRESS, csrf: false });
      expect(noHeader.status).toBe(403);
      expect(await noHeader.json()).toEqual({ error: 'csrf' });
      const textPlain = await h.request('/api/character', {
        method: 'PUT',
        headers: { 'content-type': 'text/plain', 'x-requested-with': 'shar' },
        body: JSON.stringify(DEFAULT_CHARACTER),
      });
      expect(textPlain.status).toBe(403);
      expect((await h.request('/api/progress', { method: 'POST', json: NEW_PROGRESS })).status).toBe(405);
    });

    it('answers 401 when not signed in', async () => {
      h.cookies.clear();
      expect((await h.request('/api/character', { method: 'PUT', json: DEFAULT_CHARACTER })).status).toBe(401);
      expect((await h.request('/api/progress', { method: 'PUT', json: NEW_PROGRESS })).status).toBe(401);
    });

    it('answers 500 with a bare error code when the database fails', async () => {
      await h.db.query('drop table characters');
      const res = await h.request('/api/character', { method: 'PUT', json: DEFAULT_CHARACTER });
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: 'internal' });
    });

    it('keeps each account separate', async () => {
      await h.request('/api/progress', { method: 'PUT', json: { cash: 999, xp: 1, completed: [] } });
      h.cookies.clear();
      await login(h, { sub: 'g-other', email: 'other@example.com', email_verified: true, name: 'Other' });
      const me = (await (await h.request('/api/me')).json()) as { progress: unknown };
      expect(me.progress).toEqual(NEW_PROGRESS);
    });
  });
});
