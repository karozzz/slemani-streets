import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { loadConfig, resolveOrigin, isSecureOrigin, type ServerConfig } from '../../server/config';
import {
  HttpError,
  MAX_BODY_BYTES,
  assertCsrf,
  clearCookie,
  parseCookies,
  readJsonBody,
  serializeCookie,
  type ApiRequest,
} from '../../server/http';

const ENV = {
  GOOGLE_CLIENT_ID: 'cid',
  GOOGLE_CLIENT_SECRET: 'csecret',
  SESSION_SECRET: 'x'.repeat(32),
};

function fakeRequest(headers: Record<string, string>, body?: string): ApiRequest {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(body)]) as unknown as IncomingMessage;
  stream.headers = headers;
  return stream;
}

describe('server config', () => {
  it('is enabled only with every required variable', () => {
    expect(loadConfig(ENV)).toMatchObject({ googleClientId: 'cid', appOrigin: null });
    for (const key of Object.keys(ENV)) {
      expect(loadConfig({ ...ENV, [key]: '' })).toBeNull();
      expect(loadConfig({ ...ENV, [key]: undefined })).toBeNull();
    }
    expect(loadConfig({})).toBeNull();
  });

  it('requires a session secret of at least 32 characters', () => {
    expect(loadConfig({ ...ENV, SESSION_SECRET: 'x'.repeat(31) })).toBeNull();
    expect(loadConfig({ ...ENV, SESSION_SECRET: 'x'.repeat(32) })).not.toBeNull();
  });

  it('normalizes APP_ORIGIN and disables on an invalid one', () => {
    expect(loadConfig({ ...ENV, APP_ORIGIN: 'https://shar.example.com/' })?.appOrigin).toBe('https://shar.example.com');
    expect(loadConfig({ ...ENV, APP_ORIGIN: 'not a url' })).toBeNull();
    expect(loadConfig({ ...ENV, APP_ORIGIN: 'ftp://shar.example.com' })).toBeNull();
  });

  it('derives the origin from forwarded headers, host, or APP_ORIGIN', () => {
    const config = loadConfig(ENV) as ServerConfig;
    expect(resolveOrigin(config, { host: 'shar.vercel.app', 'x-forwarded-proto': 'https' })).toBe(
      'https://shar.vercel.app',
    );
    expect(
      resolveOrigin(config, {
        host: 'internal',
        'x-forwarded-host': 'Shar.Example.com, other',
        'x-forwarded-proto': 'https, http',
      }),
    ).toBe('https://shar.example.com');
    expect(resolveOrigin(config, { host: 'localhost:5173' })).toBe('http://localhost:5173');
    expect(resolveOrigin(config, { host: 'shar.example.com' })).toBe('https://shar.example.com');
    expect(resolveOrigin(config, { host: 'evil.com/<script>' })).toBeNull();
    expect(resolveOrigin(config, {})).toBeNull();
    const pinned = loadConfig({ ...ENV, APP_ORIGIN: 'https://pinned.example.com' }) as ServerConfig;
    expect(resolveOrigin(pinned, { host: 'other.example.com' })).toBe('https://pinned.example.com');
  });

  it('marks cookies Secure except on http localhost', () => {
    expect(isSecureOrigin('https://shar.example.com')).toBe(true);
    expect(isSecureOrigin('http://localhost:3000')).toBe(false);
    expect(isSecureOrigin('http://127.0.0.1:3000')).toBe(false);
    expect(isSecureOrigin('http://shar.example.com')).toBe(true);
  });
});

describe('server cookies', () => {
  it('serializes httpOnly SameSite=Lax cookies and clears them', () => {
    const cookie = serializeCookie('a', 'b c', { maxAgeSeconds: 60, secure: true });
    expect(cookie).toBe('a=b%20c; Path=/; Max-Age=60; HttpOnly; SameSite=Lax; Secure');
    expect(serializeCookie('a', 'b', { maxAgeSeconds: 60, secure: false })).not.toContain('Secure');
    const cleared = clearCookie('a', { secure: true, path: '/api/auth' });
    expect(cleared).toContain('Max-Age=0');
    expect(cleared).toContain('Expires=Thu, 01 Jan 1970');
    expect(cleared).toContain('Path=/api/auth');
  });

  it('parses cookie headers, decoding values and keeping the first duplicate', () => {
    const cookies = parseCookies('a=1; b=hello%20world; a=2; broken; c=%E0%A4%A');
    expect(cookies.get('a')).toBe('1');
    expect(cookies.get('b')).toBe('hello world');
    expect(cookies.get('c')).toBe('%E0%A4%A');
    expect(cookies.has('broken')).toBe(false);
    expect(parseCookies(undefined).size).toBe(0);
  });
});

describe('server CSRF rule', () => {
  const good = { 'content-type': 'application/json', 'x-requested-with': 'shar' };

  it('accepts JSON with the custom header', () => {
    expect(() => assertCsrf(fakeRequest(good))).not.toThrow();
    expect(() => assertCsrf(fakeRequest({ ...good, 'content-type': 'Application/JSON; charset=utf-8' }))).not.toThrow();
  });

  it('rejects other content types, a missing header and a wrong header value', () => {
    for (const headers of [
      { ...good, 'content-type': 'text/plain' },
      { ...good, 'content-type': 'application/x-www-form-urlencoded' },
      { 'x-requested-with': 'shar' },
      { 'content-type': 'application/json' },
      { ...good, 'x-requested-with': 'XMLHttpRequest' },
    ]) {
      expect(() => assertCsrf(fakeRequest(headers))).toThrowError(expect.objectContaining({ status: 403 }));
    }
  });
});

describe('server body parsing', () => {
  it('parses a JSON stream', async () => {
    expect(await readJsonBody(fakeRequest({}, '{"a":1}'))).toEqual({ a: 1 });
  });

  it('answers 400 for invalid or empty JSON', async () => {
    await expect(readJsonBody(fakeRequest({}, '{nope'))).rejects.toMatchObject({ status: 400 });
    await expect(readJsonBody(fakeRequest({}, ''))).rejects.toMatchObject({ status: 400 });
  });

  it('answers 413 above the size limit, by header and by stream', async () => {
    const big = JSON.stringify({ pad: 'x'.repeat(MAX_BODY_BYTES) });
    await expect(readJsonBody(fakeRequest({ 'content-length': String(big.length) }, big))).rejects.toBeInstanceOf(
      HttpError,
    );
    await expect(readJsonBody(fakeRequest({}, big))).rejects.toMatchObject({ status: 413 });
  });
});
