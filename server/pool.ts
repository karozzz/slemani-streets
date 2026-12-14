import { z } from 'zod';
import type { Queryable } from './db.js';

export interface D1Credentials {
  readonly accountId: string;
  readonly databaseId: string;
  readonly apiToken: string;
}

const D1Response = z.object({
  success: z.boolean(),
  errors: z.array(z.object({ message: z.string() })).default([]),
  result: z
    .array(z.object({ results: z.array(z.unknown()).default([]) }))
    .nullable()
    .default([]),
});

/** Runs SQL on Cloudflare D1 through its HTTP API (used by `npm run db:migrate`; the Worker uses the binding). */
export function createD1(
  credentials: D1Credentials,
  fetcher: typeof fetch = globalThis.fetch.bind(globalThis),
): Queryable {
  const url = `https://api.cloudflare.com/client/v4/accounts/${credentials.accountId}/d1/database/${credentials.databaseId}/query`;
  return {
    async query(text, values = []) {
      const response = await fetcher(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${credentials.apiToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ sql: text, params: values }),
        signal: AbortSignal.timeout(8000),
      });
      const parsed = D1Response.safeParse(await response.json().catch(() => null));
      if (!response.ok || !parsed.success || !parsed.data.success) {
        const detail = parsed.success ? parsed.data.errors.map((e) => e.message).join('; ') : 'unreadable response';
        throw new Error(`D1 query failed (HTTP ${response.status}): ${detail}`);
      }
      return { rows: parsed.data.result?.at(-1)?.results ?? [] };
    },
  };
}

/** The slice of a Workers D1 binding the repository needs. */
export interface D1Binding {
  prepare(sql: string): { bind(...values: unknown[]): { all(): Promise<{ results: unknown[] }> } };
}

/** Runs SQL on a D1 binding (inside the Worker): no HTTP hop, no API rate limit. */
export function fromD1Binding(db: D1Binding): Queryable {
  return {
    async query(text, values = []) {
      const { results } = await db
        .prepare(text)
        .bind(...values)
        .all();
      return { rows: results };
    },
  };
}
