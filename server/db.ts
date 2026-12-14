import { z } from 'zod';
import {
  CharacterSchema,
  CheckpointSchema,
  NEW_PROGRESS,
  PROGRESS_LIMITS,
  ProgressSchema,
  salvageCharacter,
} from '../src/content/character.js';
import type { Character, Progress } from '../src/content/character.js';
import { FeatureSaveSchema } from '../src/content/features.js';

/** Runs one SQLite statement (`?1`-style params): Cloudflare D1 in production, node:sqlite in tests. */
export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
}

export interface UserRecord {
  readonly id: string;
  readonly email: string | null;
  readonly name: string | null;
  readonly picture: string | null;
}

export interface GoogleIdentity {
  readonly sub: string;
  readonly email: string | null;
  readonly name: string | null;
  readonly picture?: string | null;
}

const UserRow = z.object({
  id: z.string().min(1),
  email: z.string().nullable(),
  name: z.string().nullable(),
  picture: z.string().nullable(),
});
/** JSON columns come back from SQLite as text; unreadable text reads as null so the field's own fallback applies. */
const jsonText = z.preprocess((value) => {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}, z.unknown());

const CharacterRow = z.object({ data: jsonText });
const ProgressRow = z.object({
  cash: z.coerce.number(),
  xp: z.coerce.number(),
  completed: jsonText,
  play_seconds: z.coerce.number(),
  extras: jsonText.optional(),
  checkpoint: jsonText.optional(),
});
const SavedAtRow = z.object({ updated_at: z.string() });

function clamp(value: number, max: number): number {
  return Math.min(max, Math.max(0, Math.trunc(value)));
}

export interface Repository {
  upsertUser(identity: GoogleIdentity): Promise<UserRecord>;
  getUser(id: string): Promise<UserRecord | null>;
  getCharacter(userId: string): Promise<Character | null>;
  saveCharacter(userId: string, character: Character): Promise<Character>;
  getProgress(userId: string): Promise<Progress>;
  saveProgress(userId: string, progress: Progress): Promise<Progress>;
  /** When progress was last saved (ISO 8601), or null if it never was. */
  getSavedAt(userId: string): Promise<string | null>;
  /** Permanently removes the user and everything stored for them. */
  deleteUser(userId: string): Promise<void>;
}

function toProgress(row: z.infer<typeof ProgressRow>): Progress {
  const parsed = ProgressSchema.safeParse({
    cash: clamp(row.cash, PROGRESS_LIMITS.cash),
    xp: clamp(row.xp, PROGRESS_LIMITS.xp),
    completed: row.completed,
    playSeconds: clamp(row.play_seconds, PROGRESS_LIMITS.playSeconds),
  });
  if (!parsed.success) return NEW_PROGRESS;
  // A damaged extras block or checkpoint is dropped on its own; it never costs the player their cash or story.
  const extras = FeatureSaveSchema.safeParse(row.extras);
  const checkpoint = CheckpointSchema.safeParse(row.checkpoint);
  return {
    ...parsed.data,
    ...(extras.success ? { extras: extras.data } : {}),
    ...(checkpoint.success ? { checkpoint: checkpoint.data } : {}),
  };
}

export function createRepository(db: Queryable): Repository {
  return {
    async upsertUser(identity) {
      const result = await db.query(
        `insert into users (google_sub, email, name, picture, last_login_at)
         values (?1, ?2, ?3, ?4, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         on conflict (google_sub) do update
           set email = excluded.email, name = excluded.name, picture = excluded.picture, last_login_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         returning id, email, name, picture`,
        [identity.sub, identity.email, identity.name, identity.picture ?? null],
      );
      return UserRow.parse(result.rows[0]);
    },

    async getUser(id) {
      const result = await db.query('select id, email, name, picture from users where id = ?1', [id]);
      const row = result.rows[0];
      return row === undefined ? null : UserRow.parse(row);
    },

    /** A stored character that no longer matches the schema reads as "no character" so the player simply recreates it. */
    async getCharacter(userId) {
      const result = await db.query('select data from characters where user_id = ?1', [userId]);
      const row = result.rows[0];
      if (row === undefined) return null;
      // Field by field, like the client: a hair or outfit id this build doesn't know (a newer client saved it) falls
      // back to the default instead of losing the whole character (name and look).
      return salvageCharacter(CharacterRow.parse(row).data);
    },

    async saveCharacter(userId, character) {
      const valid = CharacterSchema.parse(character);
      await db.query(
        `insert into characters (user_id, data, updated_at)
         values (?1, ?2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         on conflict (user_id) do update set data = excluded.data, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
        [userId, JSON.stringify(valid)],
      );
      return valid;
    },

    async getProgress(userId) {
      const result = await db.query(
        'select cash, xp, completed, play_seconds, extras, checkpoint from progress where user_id = ?1',
        [userId],
      );
      const row = result.rows[0];
      return row === undefined ? NEW_PROGRESS : toProgress(ProgressRow.parse(row));
    },

    /**
     * An omitted `playSeconds` keeps the stored value (older clients never send it). The checkpoint is written as
     * sent: none means it was cleared (mission finished or abandoned).
     */
    async saveProgress(userId, progress) {
      const valid = ProgressSchema.parse(progress);
      const playSeconds =
        valid.playSeconds === undefined ? null : clamp(valid.playSeconds, PROGRESS_LIMITS.playSeconds);
      const result = await db.query(
        `insert into progress (user_id, cash, xp, completed, play_seconds, extras, checkpoint, updated_at)
         values (?1, ?2, ?3, ?4, coalesce(?5, 0), ?6, ?7, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         on conflict (user_id) do update
           set cash = excluded.cash, xp = excluded.xp, completed = excluded.completed,
               play_seconds = coalesce(?5, progress.play_seconds),
               extras = coalesce(?6, progress.extras), checkpoint = excluded.checkpoint, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         returning cash, xp, completed, play_seconds, extras, checkpoint`,
        [
          userId,
          clamp(valid.cash, PROGRESS_LIMITS.cash),
          clamp(valid.xp, PROGRESS_LIMITS.xp),
          JSON.stringify([...new Set(valid.completed)]),
          playSeconds,
          valid.extras === undefined ? null : JSON.stringify(valid.extras),
          valid.checkpoint === undefined ? null : JSON.stringify(valid.checkpoint),
        ],
      );
      return toProgress(ProgressRow.parse(result.rows[0]));
    },

    async getSavedAt(userId) {
      const result = await db.query('select updated_at from progress where user_id = ?1', [userId]);
      const row = result.rows[0];
      if (row === undefined) return null;
      const { updated_at: updatedAt } = SavedAtRow.parse(row);
      return new Date(updatedAt).toISOString();
    },

    /** One statement: characters and progress go with the user row (`on delete cascade`), all or nothing. */
    async deleteUser(userId) {
      await db.query('delete from users where id = ?1', [userId]);
    },
  };
}
