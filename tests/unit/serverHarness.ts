import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWK, type JWTVerifyGetKey } from 'jose';
import type { Deps } from '../../server/handlers.js';
import type { Queryable } from '../../server/db.js';
import type { ServerConfig } from '../../server/config.js';
import { createRouter } from '../../server/router.js';

export const TEST_CLIENT_ID = 'test-client.apps.googleusercontent.com';
export const TEST_CONFIG: ServerConfig = {
  googleClientId: TEST_CLIENT_ID,
  googleClientSecret: 'test-client-secret',
  sessionSecret: 'a-session-secret-that-is-long-enough-for-hs256',
  appOrigin: null,
};

const SCHEMA_SQL = readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8');

/** In-memory SQLite (node:sqlite, the engine D1 runs) with the production schema applied. */
export async function createTestDb(): Promise<Queryable> {
  const sqlite = new DatabaseSync(':memory:');
  // D1 enforces foreign keys (the account-deletion cascade relies on it); plain SQLite needs it switched on.
  sqlite.exec('pragma foreign_keys = on');
  sqlite.exec(SCHEMA_SQL);
  return Promise.resolve({
    query(text, values = []) {
      const rows = sqlite.prepare(text).all(...(values as SQLInputValue[]));
      return Promise.resolve({ rows });
    },
  });
}

export interface SigningKeys {
  readonly jwks: JWTVerifyGetKey;
  sign(claims: Record<string, unknown>, options?: TokenOptions): Promise<string>;
}

export interface TokenOptions {
  readonly issuer?: string;
  readonly audience?: string;
  readonly expiresInSeconds?: number;
}

/** A locally generated RSA key and matching JWKS standing in for Google's. */
export async function createSigningKeys(): Promise<SigningKeys> {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' };
  return {
    jwks: createLocalJWKSet({ keys: [jwk] }),
    async sign(claims, options = {}) {
      const now = Math.floor(Date.now() / 1000);
      return new SignJWT(claims)
        .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
        .setIssuer(options.issuer ?? 'https://accounts.google.com')
        .setAudience(options.audience ?? TEST_CLIENT_ID)
        .setIssuedAt(now - 10)
        .setExpirationTime(now + (options.expiresInSeconds ?? 3600))
        .sign(privateKey);
    },
  };
}

export interface FakeGoogle {
  readonly fetch: typeof fetch;
  /** Form bodies the token endpoint received. */
  readonly tokenRequests: URLSearchParams[];
  idToken: Promise<string> | null;
  status: number;
}

/** Fake `fetch` that answers only Google's token endpoint. */
export function createFakeGoogle(): FakeGoogle {
  const state: FakeGoogle = {
    tokenRequests: [],
    idToken: null,
    status: 200,
    fetch: async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url !== 'https://oauth2.googleapis.com/token') return new Response('not found', { status: 404 });
      state.tokenRequests.push(new URLSearchParams(String(init?.body ?? '')));
      if (state.status !== 200) return new Response('{"error":"invalid_grant"}', { status: state.status });
      const idToken = await state.idToken;
      return new Response(JSON.stringify({ id_token: idToken, access_token: 'unused' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  };
  return state;
}

export interface Harness {
  readonly origin: string;
  readonly db: Queryable;
  readonly keys: SigningKeys;
  readonly google: FakeGoogle;
  readonly cookies: Map<string, string>;
  request(path: string, init?: RequestInit & { json?: unknown; csrf?: boolean }): Promise<Response>;
  close(): Promise<void>;
}

/** Starts the real router on an ephemeral localhost port with in-memory SQLite and a fake Google. Pass `enabled: false` for the disabled case. */
export async function createHarness(options: { enabled?: boolean } = {}): Promise<Harness> {
  const db = await createTestDb();
  const keys = await createSigningKeys();
  const google = createFakeGoogle();
  const deps: Deps = { config: TEST_CONFIG, db, fetch: google.fetch, jwks: keys.jwks, now: () => new Date() };
  const router = createRouter(() => (options.enabled === false ? null : deps));
  const server: Server = createServer((req, res) => {
    void router(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const cookies = new Map<string, string>();

  return {
    origin,
    db,
    keys,
    google,
    cookies,
    async request(path, init = {}) {
      const headers = new Headers(init.headers);
      if (init.json !== undefined) {
        headers.set('content-type', 'application/json');
        if (init.csrf !== false) headers.set('x-requested-with', 'shar');
      }
      if (cookies.size > 0 && !headers.has('cookie')) {
        headers.set('cookie', [...cookies].map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('; '));
      }
      const response = await fetch(origin + path, {
        ...init,
        headers,
        redirect: 'manual',
        body: init.json !== undefined ? JSON.stringify(init.json) : (init.body ?? null),
      });
      for (const line of response.headers.getSetCookie()) {
        const [pair = ''] = line.split(';');
        const index = pair.indexOf('=');
        const name = pair.slice(0, index).trim();
        const value = decodeURIComponent(pair.slice(index + 1));
        if (/max-age=0/i.test(line) || value === '') cookies.delete(name);
        else cookies.set(name, value);
      }
      return response;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
