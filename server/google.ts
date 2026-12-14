import { createHash, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
export const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

const TOKEN_TIMEOUT_MS = 8000;

export class GoogleAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GoogleAuthError';
  }
}

export interface Pkce {
  readonly verifier: string;
  readonly challenge: string;
}

export function createState(): string {
  return randomBytes(32).toString('base64url');
}

export function createPkce(): Pkce {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: pkceChallenge(verifier) };
}

export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

export interface AuthorizeParams {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly state: string;
  readonly challenge: string;
}

export function buildAuthorizeUrl(params: AuthorizeParams): string {
  const url = new URL(GOOGLE_AUTH_URL);
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

export interface ExchangeParams {
  readonly code: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUri: string;
  readonly verifier: string;
}

/** Exchanges the authorization code at Google's token endpoint and returns the raw id_token. */
export async function exchangeCode(fetchFn: typeof fetch, params: ExchangeParams): Promise<string> {
  const body = new URLSearchParams({
    code: params.code,
    client_id: params.clientId,
    client_secret: params.clientSecret,
    redirect_uri: params.redirectUri,
    grant_type: 'authorization_code',
    code_verifier: params.verifier,
  });
  const response = await fetchFn(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: body.toString(),
    signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
  });
  if (!response.ok) throw new GoogleAuthError(`token endpoint answered ${response.status}`);
  const json = (await response.json()) as unknown;
  const idToken = typeof json === 'object' && json !== null ? (json as Record<string, unknown>).id_token : undefined;
  if (typeof idToken !== 'string' || idToken.length === 0) throw new GoogleAuthError('token response has no id_token');
  return idToken;
}

export interface GoogleProfile {
  readonly sub: string;
  readonly email: string;
  readonly name: string | null;
  readonly picture: string | null;
}

/** Google serves profile photos from https://*.googleusercontent.com; anything else is not stored. */
export function isGooglePictureUrl(value: string): boolean {
  if (value.length > 1000) return false;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return (
      url.protocol === 'https:' &&
      url.username === '' &&
      url.password === '' &&
      url.port === '' &&
      (host === 'googleusercontent.com' || host.endsWith('.googleusercontent.com'))
    );
  } catch {
    return false;
  }
}

/** Verifies signature, issuer, audience, expiry and email_verified of a Google id_token. */
export async function verifyIdToken(
  idToken: string,
  clientId: string,
  getKey: JWTVerifyGetKey,
  now: Date = new Date(),
): Promise<GoogleProfile> {
  let payload;
  try {
    ({ payload } = await jwtVerify(idToken, getKey, {
      issuer: GOOGLE_ISSUERS,
      audience: clientId,
      algorithms: ['RS256'],
      currentDate: now,
    }));
  } catch (error) {
    throw new GoogleAuthError(error instanceof Error ? error.message : 'id_token rejected');
  }
  const verified = payload.email_verified === true || payload.email_verified === 'true';
  if (!verified) throw new GoogleAuthError('email is not verified');
  if (typeof payload.sub !== 'string' || payload.sub.length === 0) throw new GoogleAuthError('id_token has no sub');
  if (typeof payload.email !== 'string' || payload.email.length === 0)
    throw new GoogleAuthError('id_token has no email');
  const name = typeof payload.name === 'string' && payload.name.length > 0 ? payload.name.slice(0, 200) : null;
  const picture = typeof payload.picture === 'string' && isGooglePictureUrl(payload.picture) ? payload.picture : null;
  return { sub: payload.sub, email: payload.email.slice(0, 320), name, picture };
}

/** Google's public keys, fetched lazily and cached by jose. */
export function createGoogleJwks(): JWTVerifyGetKey {
  return createRemoteJWKSet(new URL(GOOGLE_JWKS_URL));
}
