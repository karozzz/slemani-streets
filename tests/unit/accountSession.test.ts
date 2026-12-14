import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CHARACTER, NEW_PROGRESS } from '../../src/content/character';
import {
  LocalBackend,
  beginGoogleLogin,
  resolveImport,
  resolveSession,
  safePictureUrl,
  takeAuthNotice,
} from '../../src/game/state/Account';
import { decidedFor, fingerprint } from '../../src/game/state/guestImport';

const PLAYED = { cash: 4200, xp: 900, completed: ['ch1_homecoming'], playSeconds: 3700 };

class MemoryStorage {
  readonly items = new Map<string, string>();
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
}

type Route = (init: RequestInit | undefined) => Response | Promise<Response>;

function stubFetch(routes: Record<string, Route>) {
  const fn = vi.fn((url: string, init?: RequestInit) => {
    const route = routes[url];
    return route ? Promise.resolve(route(init)) : Promise.resolve(new Response('not found', { status: 404 }));
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

let store: MemoryStorage;

beforeEach(() => {
  store = new MemoryStorage();
  vi.stubGlobal('localStorage', store);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function session(local = new LocalBackend(false)) {
  const onImportOffer = vi.fn();
  return { promise: resolveSession({ local, notice: null, onImportOffer }), onImportOffer };
}

describe('takeAuthNotice', () => {
  function withUrl(href: string) {
    const replaceState = vi.fn();
    vi.stubGlobal('location', { href });
    vi.stubGlobal('history', { state: null, replaceState });
    return replaceState;
  }

  it('maps known values and cleans the URL', () => {
    const replaceState = withUrl('https://game.example/?auth=ok&x=1#h');
    expect(takeAuthNotice()).toBe('signedIn');
    expect(replaceState).toHaveBeenCalledWith(null, '', '/?x=1#h');
  });

  it('ignores unknown values, including inherited object keys', () => {
    for (const value of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'nope', '']) {
      const replaceState = withUrl(`https://game.example/?auth=${value}`);
      expect(takeAuthNotice(), value).toBeNull();
      expect(replaceState).toHaveBeenCalled();
    }
  });
});

describe('safePictureUrl', () => {
  it('accepts only https Google photo hosts', () => {
    expect(safePictureUrl('https://lh3.googleusercontent.com/a/x')).toBe('https://lh3.googleusercontent.com/a/x');
    for (const bad of [
      'http://lh3.googleusercontent.com/a',
      'https://tracker.example/p.png',
      'https://googleusercontent.com.evil.example/a',
      'https://user@lh3.googleusercontent.com/a',
      'javascript:alert(1)',
      'not a url',
      42,
      null,
    ]) {
      expect(safePictureUrl(bad), String(bad)).toBeNull();
    }
  });
});

describe('resolveSession fallbacks', () => {
  it('plays as a guest without sign-in UI when /api answers with an SPA HTML page', async () => {
    stubFetch({ '/api/auth/config': () => new Response('<!doctype html><title>x</title>', { status: 200 }) });
    const result = await session().promise;
    expect(result.accounts).toBe('none');
    expect(result.backend.online).toBe(false);
  });

  it('plays as a guest with a notice when /api/me answers HTML, a 500, or an unexpected shape', async () => {
    const bodies: Route[] = [
      () => new Response('<!doctype html>', { status: 200 }),
      () => new Response('{"error":"internal"}', { status: 500 }),
      () => Response.json(null),
      () => Response.json([1, 2]),
      () => Response.json({ user: 'u1' }),
      () => Response.json({ user: { id: 7 } }),
    ];
    for (const me of bodies) {
      stubFetch({ '/api/auth/config': () => Response.json({ enabled: true }), '/api/me': me });
      const result = await session().promise;
      expect(result.backend.online).toBe(false);
      expect(result.accounts).toBe('error');
      expect(result.notice).toBe('cloudDown');
    }
  });

  it('drops a non-Google picture from /api/me', async () => {
    stubFetch({
      '/api/auth/config': () => Response.json({ enabled: true }),
      '/api/me': () => Response.json({ user: { id: 'u1', picture: 'https://tracker.example/p.png' } }),
    });
    const result = await session().promise;
    expect((await result.backend.load()).user).toEqual({ id: 'u1', email: null, name: null, picture: null });
  });

  it('gives up on a server that sends headers and then stalls the body', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            init?.signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')));
          },
        });
        return Promise.resolve(new Response(stream, { status: 200 }));
      }),
    );
    const pending = session().promise;
    await vi.advanceTimersByTimeAsync(7000);
    const result = await pending;
    expect(result.accounts).toBe('error');
    expect(result.backend.online).toBe(false);
  });
});

describe('guest import', () => {
  async function guestWithProgress(): Promise<LocalBackend> {
    const local = new LocalBackend();
    await local.saveCharacter(DEFAULT_CHARACTER);
    await local.saveProgress(PLAYED);
    return local;
  }

  function cloud(putStatus: number) {
    return stubFetch({
      '/api/auth/config': () => Response.json({ enabled: true }),
      '/api/me': () => Response.json({ user: { id: 'u1' }, character: null, progress: NEW_PROGRESS }),
      '/api/character': () => new Response(null, { status: putStatus }),
      '/api/progress': () => new Response(null, { status: putStatus }),
    });
  }

  it('keeping the account uploads a newer unconfirmed local copy right away', async () => {
    const fetchFn = cloud(200);
    const local = await guestWithProgress();
    const newer = { ...NEW_PROGRESS, cash: 4321 };
    store.setItem(
      'shar.cloud.v1',
      JSON.stringify({ userId: 'u1', progress: newer, savedAt: Date.now(), pending: true }),
    );
    const { promise, onImportOffer } = session(local);
    await vi.waitFor(() => expect(onImportOffer).toHaveBeenCalled());
    resolveImport('cloud');
    const result = await promise;
    expect(result.notice).toBe('newerLocal');
    const put = fetchFn.mock.calls.find(([url]) => url === '/api/progress');
    expect(JSON.parse(String(put?.[1]?.body))).toEqual(newer);
    expect(JSON.parse(store.getItem('shar.cloud.v1') ?? '{}').pending).toBe(false);
  });

  it('remembers the decision only once the guest save is uploaded', async () => {
    cloud(200);
    const local = await guestWithProgress();
    const { promise, onImportOffer } = session(local);
    await vi.waitFor(() => expect(onImportOffer).toHaveBeenCalled());
    resolveImport('guest');
    const result = await promise;
    expect(result.notice).toBe('imported');
    const guest = await local.load();
    expect(decidedFor('u1')).toBe(fingerprint(guest));
  });

  it('keeps playing the chosen guest save, keeps it in the browser and asks again when the upload fails', async () => {
    cloud(503);
    const local = await guestWithProgress();
    const { promise, onImportOffer } = session(local);
    await vi.waitFor(() => expect(onImportOffer).toHaveBeenCalled());
    resolveImport('guest');
    const result = await promise;
    expect(result.notice).toBe('cloudDown');
    expect(result.backend.online).toBe(true);
    expect((await result.backend.load()).progress).toEqual(PLAYED);
    expect(decidedFor('u1')).toBeNull();
    expect((await new LocalBackend().load()).progress).toEqual(PLAYED);
  });

  it('backs up a newer unsent account copy before a guest upload that fails replaces it', async () => {
    cloud(503);
    const local = await guestWithProgress();
    const newer = { ...NEW_PROGRESS, cash: 4321 };
    store.setItem(
      'shar.cloud.v1',
      JSON.stringify({ userId: 'u1', progress: newer, savedAt: Date.now(), pending: true }),
    );
    const { promise, onImportOffer } = session(local);
    await vi.waitFor(() => expect(onImportOffer).toHaveBeenCalled());
    resolveImport('guest');
    expect((await promise).notice).toBe('cloudDown');
    expect(JSON.parse(store.getItem('shar.cloud.v1.bak') ?? '{}').progress).toEqual(newer);
  });

  it('remembers a choice to keep the account save without uploading anything', async () => {
    const fetchFn = cloud(200);
    const local = await guestWithProgress();
    const { promise, onImportOffer } = session(local);
    await vi.waitFor(() => expect(onImportOffer).toHaveBeenCalled());
    resolveImport('cloud');
    await promise;
    expect(fetchFn.mock.calls.some(([url]) => url === '/api/progress')).toBe(false);
    expect(decidedFor('u1')).not.toBeNull();
    expect((await new LocalBackend().load()).progress).toEqual(PLAYED);
  });
});

describe('beginGoogleLogin', () => {
  it('starts one flow for a double click', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { assign });
    const fetchFn = stubFetch({ '/api/auth/config': () => Response.json({ enabled: true }) });
    const [a, b] = await Promise.all([beginGoogleLogin(), beginGoogleLogin()]);
    expect(a).toBe('redirecting');
    expect(b).toBe('redirecting');
    expect(assign).toHaveBeenCalledTimes(1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
