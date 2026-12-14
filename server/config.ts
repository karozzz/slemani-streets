import type { IncomingHttpHeaders } from 'node:http';

export type Env = Readonly<Record<string, string | undefined>>;

export interface ServerConfig {
  readonly googleClientId: string;
  readonly googleClientSecret: string;
  readonly sessionSecret: string;
  /** Canonical origin from APP_ORIGIN, or null to derive it from each request. */
  readonly appOrigin: string | null;
}

export const MIN_SESSION_SECRET_LENGTH = 32;

function read(env: Env, key: string): string {
  return (env[key] ?? '').trim();
}

/**
 * Reads the server configuration. Returns null (accounts disabled) unless every required variable is set,
 * the session secret is long enough and APP_ORIGIN (when given) is a valid http(s) origin.
 */
export function loadConfig(env: Env): ServerConfig | null {
  const googleClientId = read(env, 'GOOGLE_CLIENT_ID');
  const googleClientSecret = read(env, 'GOOGLE_CLIENT_SECRET');
  const sessionSecret = read(env, 'SESSION_SECRET');
  if (!googleClientId || !googleClientSecret) return null;
  if (sessionSecret.length < MIN_SESSION_SECRET_LENGTH) return null;

  const rawOrigin = read(env, 'APP_ORIGIN');
  let appOrigin: string | null = null;
  if (rawOrigin) {
    appOrigin = parseOrigin(rawOrigin);
    if (!appOrigin) return null;
  }
  return { googleClientId, googleClientSecret, sessionSecret, appOrigin };
}

function parseOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.origin;
  } catch {
    return null;
  }
}

const HOST_PATTERN = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:]+\])(?::\d{1,5})?$/i;

function firstHeader(value: string | string[] | undefined): string {
  const joined = Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
  return (joined.split(',')[0] ?? '').trim();
}

export function isLocalHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

/** The public origin of this deployment (used for the OAuth redirect URI and cookie flags). Null when it cannot be determined. */
export function resolveOrigin(config: ServerConfig, headers: IncomingHttpHeaders): string | null {
  if (config.appOrigin) return config.appOrigin;
  const host = firstHeader(headers['x-forwarded-host']) || firstHeader(headers.host);
  if (!HOST_PATTERN.test(host)) return null;
  const hostname = host.replace(/:\d+$/, '');
  const forwarded = firstHeader(headers['x-forwarded-proto']).toLowerCase();
  const proto =
    forwarded === 'http' || forwarded === 'https' ? forwarded : isLocalHostname(hostname) ? 'http' : 'https';
  return `${proto}://${host.toLowerCase()}`;
}

/** Cookies are Secure everywhere except plain-http localhost. */
export function isSecureOrigin(origin: string): boolean {
  const url = new URL(origin);
  return !(url.protocol === 'http:' && isLocalHostname(url.hostname));
}
