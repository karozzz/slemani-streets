import { describe, expect, it } from 'vitest';
import { SignJWT } from 'jose';
import { SESSION_TTL_SECONDS, signSession, verifySession } from '../../server/session';

const SECRET = 'a-session-secret-that-is-long-enough-for-hs256';
const USER = '3f1d9a52-8c0e-4b7e-9a55-0c1f2d3e4a5b';

describe('server session tokens', () => {
  it('round-trips the user id', async () => {
    const token = await signSession(USER, SECRET);
    expect(await verifySession(token, SECRET)).toBe(USER);
  });

  it('expires after 30 days', async () => {
    const issued = new Date('2026-10-03T00:00:00Z');
    const token = await signSession(USER, SECRET, issued);
    const justBefore = new Date(issued.getTime() + (SESSION_TTL_SECONDS - 5) * 1000);
    const justAfter = new Date(issued.getTime() + (SESSION_TTL_SECONDS + 5) * 1000);
    expect(await verifySession(token, SECRET, justBefore)).toBe(USER);
    expect(await verifySession(token, SECRET, justAfter)).toBeNull();
  });

  it('rejects a different secret and tampered payloads', async () => {
    const token = await signSession(USER, SECRET);
    expect(await verifySession(token, 'another-secret-that-is-also-long-enough-123')).toBeNull();
    const [header = '', , signature = ''] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ iss: 'shar', sub: 'someone-else', exp: 4_102_444_800 })).toString(
      'base64url',
    );
    expect(await verifySession(`${header}.${forged}.${signature}`, SECRET)).toBeNull();
  });

  it('rejects garbage, empty tokens, alg none and foreign issuers', async () => {
    expect(await verifySession('', SECRET)).toBeNull();
    expect(await verifySession('not.a.jwt', SECRET)).toBeNull();
    const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(`{"iss":"shar","sub":"${USER}"}`).toString('base64url')}.`;
    expect(await verifySession(none, SECRET)).toBeNull();
    const foreign = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('someone')
      .setSubject(USER)
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(SECRET));
    expect(await verifySession(foreign, SECRET)).toBeNull();
  });
});
