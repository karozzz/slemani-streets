import { describe, expect, it } from 'vitest';
import {
  GoogleAuthError,
  buildAuthorizeUrl,
  createPkce,
  exchangeCode,
  pkceChallenge,
  verifyIdToken,
} from '../../server/google';
import { TEST_CLIENT_ID, createFakeGoogle, createSigningKeys } from './serverHarness';

describe('google authorize URL and PKCE', () => {
  it('builds the authorization request', () => {
    const url = new URL(
      buildAuthorizeUrl({
        clientId: 'cid',
        redirectUri: 'https://x.test/api/auth/callback',
        state: 's1',
        challenge: 'c1',
      }),
    );
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'cid',
      redirect_uri: 'https://x.test/api/auth/callback',
      response_type: 'code',
      scope: 'openid email profile',
      state: 's1',
      code_challenge: 'c1',
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
  });

  it('derives the S256 challenge from the verifier (RFC 7636 test vector)', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
    const pkce = createPkce();
    expect(pkce.verifier.length).toBeGreaterThanOrEqual(43);
    expect(pkce.challenge).toBe(pkceChallenge(pkce.verifier));
  });
});

describe('google token exchange', () => {
  const params = {
    code: 'the-code',
    clientId: TEST_CLIENT_ID,
    clientSecret: 'secret',
    redirectUri: 'https://x.test/api/auth/callback',
    verifier: 'the-verifier',
  };

  it('posts the code with the PKCE verifier and client secret', async () => {
    const google = createFakeGoogle();
    google.idToken = Promise.resolve('id.token.value');
    expect(await exchangeCode(google.fetch, params)).toBe('id.token.value');
    expect(Object.fromEntries(google.tokenRequests[0] ?? [])).toEqual({
      code: 'the-code',
      client_id: TEST_CLIENT_ID,
      client_secret: 'secret',
      redirect_uri: 'https://x.test/api/auth/callback',
      grant_type: 'authorization_code',
      code_verifier: 'the-verifier',
    });
  });

  it('fails when Google answers with an error or no id_token', async () => {
    const google = createFakeGoogle();
    google.status = 400;
    await expect(exchangeCode(google.fetch, params)).rejects.toBeInstanceOf(GoogleAuthError);
    google.status = 200;
    google.idToken = Promise.resolve('');
    await expect(exchangeCode(google.fetch, params)).rejects.toBeInstanceOf(GoogleAuthError);
  });
});

describe('google id_token verification', () => {
  const claims = { email: 'aso@example.com', email_verified: true, name: 'Aso Karim' };

  it('accepts a valid token for either issuer spelling', async () => {
    const keys = await createSigningKeys();
    const profile = await verifyIdToken(await keys.sign({ ...claims, sub: 'g-123' }), TEST_CLIENT_ID, keys.jwks);
    expect(profile).toEqual({
      sub: 'g-123',
      email: 'aso@example.com',
      name: 'Aso Karim',
      picture: null,
    });
    const bare = await keys.sign({ ...claims, sub: 'g-123' }, { issuer: 'accounts.google.com' });
    await expect(verifyIdToken(bare, TEST_CLIENT_ID, keys.jwks)).resolves.toMatchObject({ sub: 'g-123' });
  });

  it('accepts the string "true" for email_verified and a missing name', async () => {
    const keys = await createSigningKeys();
    const token = await keys.sign({ sub: 'g-1', email: 'a@example.com', email_verified: 'true' });
    expect(await verifyIdToken(token, TEST_CLIENT_ID, keys.jwks)).toEqual({
      sub: 'g-1',
      email: 'a@example.com',
      name: null,
      picture: null,
    });
  });

  it('returns the picture claim only when it is an https URL', async () => {
    const keys = await createSigningKeys();
    const read = async (picture: unknown) =>
      (await verifyIdToken(await keys.sign({ ...claims, sub: 'g-1', picture }), TEST_CLIENT_ID, keys.jwks)).picture;
    expect(await read('https://lh3.googleusercontent.com/a/abc')).toBe('https://lh3.googleusercontent.com/a/abc');
    expect(await read('http://example.com/a.png')).toBeNull();
    expect(await read('https://tracker.example/pixel.png')).toBeNull();
    expect(await read('https://googleusercontent.com.evil.example/a')).toBeNull();
    expect(await read('https://evilgoogleusercontent.com/a')).toBeNull();
    expect(await read('https://user:pw@lh3.googleusercontent.com/a')).toBeNull();
    expect(await read('https://lh3.googleusercontent.com:8443/a')).toBeNull();
    expect(await read(`https://lh3.googleusercontent.com/${'a'.repeat(1000)}`)).toBeNull();
    expect(await read('javascript:alert(1)')).toBeNull();
    expect(await read(42)).toBeNull();
  });

  it('rejects a wrong audience, a wrong issuer and an expired token', async () => {
    const keys = await createSigningKeys();
    const base = { ...claims, sub: 'g-1' };
    await expect(
      verifyIdToken(await keys.sign(base, { audience: 'someone-else' }), TEST_CLIENT_ID, keys.jwks),
    ).rejects.toBeInstanceOf(GoogleAuthError);
    await expect(
      verifyIdToken(await keys.sign(base, { issuer: 'https://evil.example' }), TEST_CLIENT_ID, keys.jwks),
    ).rejects.toBeInstanceOf(GoogleAuthError);
    await expect(
      verifyIdToken(await keys.sign(base, { expiresInSeconds: -60 }), TEST_CLIENT_ID, keys.jwks),
    ).rejects.toBeInstanceOf(GoogleAuthError);
  });

  it('rejects unverified email and missing claims', async () => {
    const keys = await createSigningKeys();
    for (const bad of [
      { sub: 'g-1', email: 'a@example.com', email_verified: false },
      { sub: 'g-1', email: 'a@example.com' },
      { email: 'a@example.com', email_verified: true },
      { sub: 'g-1', email_verified: true },
    ]) {
      await expect(verifyIdToken(await keys.sign(bad), TEST_CLIENT_ID, keys.jwks)).rejects.toBeInstanceOf(
        GoogleAuthError,
      );
    }
  });

  it('rejects a token signed by a different key', async () => {
    const trusted = await createSigningKeys();
    const attacker = await createSigningKeys();
    const forged = await attacker.sign({ ...claims, sub: 'g-1' });
    await expect(verifyIdToken(forged, TEST_CLIENT_ID, trusted.jwks)).rejects.toBeInstanceOf(GoogleAuthError);
  });
});
