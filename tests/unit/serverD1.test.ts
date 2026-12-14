import { describe, expect, it } from 'vitest';
import { createD1 } from '../../server/pool';

const CREDENTIALS = { accountId: 'acct', databaseId: 'db-1', apiToken: 'tok' };

function fakeFetch(status: number, body: unknown, seen: Request[] = []): typeof fetch {
  return (input, init) => {
    seen.push(new Request(input, init));
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
}

describe('D1 HTTP client', () => {
  it('posts the statement with its params and returns the rows', async () => {
    const seen: Request[] = [];
    const db = createD1(
      CREDENTIALS,
      fakeFetch(200, { success: true, errors: [], result: [{ results: [{ id: 'a' }] }] }, seen),
    );
    expect(await db.query('select id from users where id = ?1', ['a'])).toEqual({ rows: [{ id: 'a' }] });
    const [request] = seen;
    expect(request?.url).toBe('https://api.cloudflare.com/client/v4/accounts/acct/d1/database/db-1/query');
    expect(request?.headers.get('authorization')).toBe('Bearer tok');
    expect(await request?.json()).toEqual({ sql: 'select id from users where id = ?1', params: ['a'] });
  });

  it('throws with the D1 error message when the query fails', async () => {
    const db = createD1(
      CREDENTIALS,
      fakeFetch(400, { success: false, errors: [{ message: 'no such table: x' }], result: null }),
    );
    await expect(db.query('select * from x')).rejects.toThrow('D1 query failed (HTTP 400): no such table: x');
  });
});
