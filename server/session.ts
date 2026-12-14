import { SignJWT, jwtVerify } from 'jose';

export const SESSION_COOKIE = 'shar_session';
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const ISSUER = 'shar';

function keyOf(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

/** Signs a 30-day HS256 session token whose `sub` is our own user id. */
export async function signSession(userId: string, secret: string, now: Date = new Date()): Promise<string> {
  const issuedAt = Math.floor(now.getTime() / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(ISSUER)
    .setSubject(userId)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + SESSION_TTL_SECONDS)
    .sign(keyOf(secret));
}

/** Returns the user id for a valid, unexpired session token, or null for anything else. */
export async function verifySession(token: string, secret: string, now: Date = new Date()): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, keyOf(secret), {
      algorithms: ['HS256'],
      issuer: ISSUER,
      currentDate: now,
    });
    return typeof payload.sub === 'string' && payload.sub.length > 0 ? payload.sub : null;
  } catch {
    return null;
  }
}
