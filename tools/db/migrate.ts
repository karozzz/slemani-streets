import { existsSync, readFileSync } from 'node:fs';
import { createD1 } from '../../server/pool.js';

/** Applies db/schema.sql to the Cloudflare D1 database (credentials from the environment or .env.local). Idempotent. */
async function main(): Promise<void> {
  if (existsSync('.env.local')) process.loadEnvFile('.env.local');
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const databaseId = process.env.D1_DATABASE_ID?.trim();
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (!accountId || !databaseId || !apiToken) {
    console.error(
      'CLOUDFLARE_ACCOUNT_ID, D1_DATABASE_ID and CLOUDFLARE_API_TOKEN must be set (export them or use .env.local).',
    );
    process.exitCode = 1;
    return;
  }
  const db = createD1({ accountId, databaseId, apiToken });
  const sql = readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8');
  // The schema has no semicolons inside statements, so splitting on them is safe.
  const statements = sql
    .replace(/--.*$/gm, '')
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean);
  for (const statement of statements) await db.query(statement);
  console.log('db:migrate done (users, characters, progress)');
}

main().catch((error: unknown) => {
  console.error('db:migrate failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
