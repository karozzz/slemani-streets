import { timingSafeEqual } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import type { JWTVerifyGetKey } from 'jose';
import { CharacterSchema, ProgressSchema } from '../src/content/character.js';
import { isNameAllowed } from '../src/content/names.js';
import { isSecureOrigin, resolveOrigin, type ServerConfig } from './config.js';
import { createRepository, type Queryable, type Repository, type UserRecord } from './db.js';
import { buildAuthorizeUrl, createPkce, createState, exchangeCode, GoogleAuthError, verifyIdToken } from './google.js';
import {
  addSetCookie,
  assertCsrf,
  clearCookie,
  HttpError,
  parseCookies,
  readJsonBody,
  redirect,
  requestUrl,
  sendEmpty,
  sendJson,
  serializeCookie,
  type ApiRequest,
  type Handler,
} from './http.js';
import { SESSION_COOKIE, SESSION_TTL_SECONDS, signSession, verifySession } from './session.js';

export interface Deps {
  readonly config: ServerConfig;
  readonly db: Queryable;
  readonly fetch: typeof fetch;
  readonly jwks: JWTVerifyGetKey;
  readonly now: () => Date;
}

/** Returns null when accounts are disabled (missing configuration). */
export type DepsProvider = () => Deps | null;

export const STATE_COOKIE = 'shar_oauth_state';
export const VERIFIER_COOKIE = 'shar_oauth_verifier';
const OAUTH_COOKIE_PATH = '/api/auth';
const OAUTH_COOKIE_TTL_SECONDS = 600;

interface Context {
  readonly req: ApiRequest;
  readonly res: ServerResponse;
  readonly deps: Deps;
  readonly url: URL;
  readonly origin: string;
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

function fail(res: ServerResponse, error: unknown): void {
  if (res.headersSent) return;
  if (error instanceof HttpError) {
    sendJson(res, error.status, { error: error.code });
    return;
  }
  console.error('api error:', error instanceof Error ? error.message : 'unknown');
  sendJson(res, 500, { error: 'internal' });
}

/** Common pipeline: accounts enabled (503) -> method (405) -> CSRF for writes (403) -> endpoint. */
function endpoint(provider: DepsProvider, method: Method, run: (ctx: Context) => Promise<void>): Handler {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const deps = provider();
      if (!deps) throw new HttpError(503, 'auth_disabled');
      if (req.method !== method) {
        res.setHeader('Allow', method);
        throw new HttpError(405, 'method_not_allowed');
      }
      if (method !== 'GET') assertCsrf(req);
      const origin = resolveOrigin(deps.config, req.headers);
      if (!origin) throw new HttpError(400, 'bad_host');
      await run({ req, res, deps, url: requestUrl(req), origin });
    } catch (error) {
      fail(res, error);
    }
  };
}

function secureOf(origin: string): boolean {
  return isSecureOrigin(origin);
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function redirectUriOf(origin: string): string {
  return `${origin}/api/auth/callback`;
}

async function requireUser(ctx: Context, repo: Repository): Promise<UserRecord> {
  const token = parseCookies(ctx.req.headers.cookie).get(SESSION_COOKIE);
  const userId = token ? await verifySession(token, ctx.deps.config.sessionSecret, ctx.deps.now()) : null;
  const user = userId ? await repo.getUser(userId) : null;
  if (!user) throw new HttpError(401, 'unauthenticated');
  return user;
}

function oauthCookieOptions(origin: string, maxAgeSeconds: number) {
  return { maxAgeSeconds, secure: secureOf(origin), path: OAUTH_COOKIE_PATH };
}

export interface Handlers {
  readonly 'auth/config': Handler;
  readonly 'auth/google': Handler;
  readonly 'auth/callback': Handler;
  readonly 'auth/logout': Handler;
  readonly me: Handler;
  readonly character: Handler;
  readonly progress: Handler;
  readonly account: Handler;
}

export type RouteName = keyof Handlers;

export function createHandlers(provider: DepsProvider): Handlers {
  const authConfig: Handler = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      sendJson(res, 405, { error: 'method_not_allowed' });
      return;
    }
    sendJson(res, 200, { enabled: provider() !== null });
  };

  /** The browser navigates here directly, so every failure is a redirect back to the game, never a JSON page. */
  const google: Handler = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const deps = provider();
      if (!deps) {
        redirect(res, '/?auth=unavailable');
        return;
      }
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        sendJson(res, 405, { error: 'method_not_allowed' });
        return;
      }
      const origin = resolveOrigin(deps.config, req.headers);
      if (!origin) throw new HttpError(400, 'bad_host');
      const state = createState();
      const pkce = createPkce();
      addSetCookie(res, serializeCookie(STATE_COOKIE, state, oauthCookieOptions(origin, OAUTH_COOKIE_TTL_SECONDS)));
      addSetCookie(
        res,
        serializeCookie(VERIFIER_COOKIE, pkce.verifier, oauthCookieOptions(origin, OAUTH_COOKIE_TTL_SECONDS)),
      );
      redirect(
        res,
        buildAuthorizeUrl({
          clientId: deps.config.googleClientId,
          redirectUri: redirectUriOf(origin),
          state,
          challenge: pkce.challenge,
        }),
      );
    } catch (error) {
      console.error('login start failed:', error instanceof Error ? error.message : 'unknown');
      if (!res.headersSent) redirect(res, '/?auth=failed');
    }
  };

  /** Google sends the browser here, so like the start every outcome is a redirect back to the game. */
  const callback: Handler = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const deps = provider();
    if (!deps) {
      redirect(res, '/?auth=unavailable');
      return;
    }
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      sendJson(res, 405, { error: 'method_not_allowed' });
      return;
    }
    const origin = resolveOrigin(deps.config, req.headers);
    if (!origin) {
      console.error('login failed: bad host');
      redirect(res, '/?auth=failed');
      return;
    }
    const url = requestUrl(req);
    const cookies = parseCookies(req.headers.cookie);
    const clearOptions = { secure: secureOf(origin), path: OAUTH_COOKIE_PATH };
    addSetCookie(res, clearCookie(STATE_COOKIE, clearOptions));
    addSetCookie(res, clearCookie(VERIFIER_COOKIE, clearOptions));
    if (url.searchParams.get('error') === 'access_denied') {
      redirect(res, '/?auth=cancelled');
      return;
    }
    try {
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      const expectedState = cookies.get(STATE_COOKIE);
      const verifier = cookies.get(VERIFIER_COOKIE);
      if (url.searchParams.has('error') || !code || !state || !expectedState || !verifier) {
        throw new GoogleAuthError('authorization was not completed');
      }
      if (!safeEqual(state, expectedState)) throw new GoogleAuthError('state mismatch');

      const idToken = await exchangeCode(deps.fetch, {
        code,
        clientId: deps.config.googleClientId,
        clientSecret: deps.config.googleClientSecret,
        redirectUri: redirectUriOf(origin),
        verifier,
      });
      const profile = await verifyIdToken(idToken, deps.config.googleClientId, deps.jwks, deps.now());
      const user = await createRepository(deps.db).upsertUser(profile);
      const session = await signSession(user.id, deps.config.sessionSecret, deps.now());
      addSetCookie(
        res,
        serializeCookie(SESSION_COOKIE, session, { maxAgeSeconds: SESSION_TTL_SECONDS, secure: secureOf(origin) }),
      );
      redirect(res, '/?auth=ok');
    } catch (error) {
      console.error('login failed:', error instanceof Error ? error.message : 'unknown');
      if (!res.headersSent) redirect(res, '/?auth=failed');
    }
  };

  const logout = endpoint(provider, 'POST', async ({ res, origin }) => {
    addSetCookie(res, clearCookie(SESSION_COOKIE, { secure: secureOf(origin) }));
    sendEmpty(res, 204);
  });

  const me = endpoint(provider, 'GET', async (ctx) => {
    const repo = createRepository(ctx.deps.db);
    const user = await requireUser(ctx, repo);
    const [character, progress, savedAt] = await Promise.all([
      repo.getCharacter(user.id),
      repo.getProgress(user.id),
      repo.getSavedAt(user.id),
    ]);
    sendJson(ctx.res, 200, {
      user: { id: user.id, email: user.email, name: user.name, picture: user.picture },
      character,
      progress,
      savedAt,
    });
  });

  /**
   * Over-limit values are rejected with 400 (the shared schema enforces PROGRESS_LIMITS) rather than silently
   * clamped; the repository still clamps as a second line of defence.
   */
  const character = endpoint(provider, 'PUT', async (ctx) => {
    const repo = createRepository(ctx.deps.db);
    const user = await requireUser(ctx, repo);
    const parsed = CharacterSchema.safeParse(await readJsonBody(ctx.req));
    if (!parsed.success) throw new HttpError(400, 'invalid_character');
    if (!isNameAllowed(parsed.data.name)) throw new HttpError(400, 'name_blocked');
    sendJson(ctx.res, 200, { character: await repo.saveCharacter(user.id, parsed.data) });
  });

  const progress = endpoint(provider, 'PUT', async (ctx) => {
    const repo = createRepository(ctx.deps.db);
    const user = await requireUser(ctx, repo);
    const parsed = ProgressSchema.safeParse(await readJsonBody(ctx.req));
    if (!parsed.success) throw new HttpError(400, 'invalid_progress');
    sendJson(ctx.res, 200, { progress: await repo.saveProgress(user.id, parsed.data) });
  });

  const account = endpoint(provider, 'DELETE', async (ctx) => {
    const repo = createRepository(ctx.deps.db);
    const user = await requireUser(ctx, repo);
    await repo.deleteUser(user.id);
    addSetCookie(ctx.res, clearCookie(SESSION_COOKIE, { secure: secureOf(ctx.origin) }));
    sendEmpty(ctx.res, 204);
  });

  return {
    'auth/config': authConfig,
    'auth/google': google,
    'auth/callback': callback,
    'auth/logout': logout,
    me,
    character,
    progress,
    account,
  };
}
