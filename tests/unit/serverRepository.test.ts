import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CHARACTER, NEW_PROGRESS, PROGRESS_LIMITS } from '../../src/content/character';
import { createRepository, type Repository } from '../../server/db';
import { createTestDb } from './serverHarness';

describe('server repository (SQLite)', () => {
  let repo: Repository;
  let db: Awaited<ReturnType<typeof createTestDb>>;

  beforeEach(async () => {
    db = await createTestDb();
    repo = createRepository(db);
  });

  it('creates a user once per Google sub and refreshes its profile', async () => {
    const first = await repo.upsertUser({ sub: 'g-1', email: 'a@example.com', name: 'Aso' });
    const second = await repo.upsertUser({ sub: 'g-1', email: 'b@example.com', name: 'Aso B' });
    expect(second.id).toBe(first.id);
    expect(second).toMatchObject({ email: 'b@example.com', name: 'Aso B' });
    const other = await repo.upsertUser({ sub: 'g-2', email: null, name: null });
    expect(other.id).not.toBe(first.id);
    expect(await repo.getUser(first.id)).toEqual(second);
    expect(second.picture).toBeNull();
    expect(await repo.getUser('00000000000040008000000000000000')).toBeNull();
  });

  it('returns no character until one is saved, then upserts it', async () => {
    const user = await repo.upsertUser({ sub: 'g-1', email: null, name: null });
    expect(await repo.getCharacter(user.id)).toBeNull();
    await repo.saveCharacter(user.id, DEFAULT_CHARACTER);
    expect(await repo.getCharacter(user.id)).toEqual(DEFAULT_CHARACTER);
    const renamed = { ...DEFAULT_CHARACTER, name: 'Shene', moustache: true };
    await repo.saveCharacter(user.id, renamed);
    expect(await repo.getCharacter(user.id)).toEqual(renamed);
  });

  it('reads a stored character that no longer matches the schema as null', async () => {
    const user = await repo.upsertUser({ sub: 'g-1', email: null, name: null });
    await db.query('insert into characters (user_id, data) values (?1, ?2)', [user.id, '{"name":"x"}']);
    expect(await repo.getCharacter(user.id)).toBeNull();
  });

  it('defaults progress to a new game and upserts it', async () => {
    const user = await repo.upsertUser({ sub: 'g-1', email: null, name: null });
    expect(await repo.getProgress(user.id)).toEqual(NEW_PROGRESS);
    const saved = { cash: 12345, xp: 99, completed: ['taxi_run', 'tea_delivery'] };
    const expected = { ...saved, playSeconds: 0 };
    expect(await repo.saveProgress(user.id, saved)).toEqual(expected);
    expect(await repo.getProgress(user.id)).toEqual(expected);
    await repo.saveProgress(user.id, { cash: 1, xp: 2, completed: [] });
    expect(await repo.getProgress(user.id)).toEqual({ cash: 1, xp: 2, completed: [], playSeconds: 0 });
  });

  it('stores feature extras, keeps them when a save omits them and drops a damaged stored block', async () => {
    const user = await repo.upsertUser({ sub: 'g-1', email: null, name: null });
    const extras = { stats: { walkedM: 120 }, milestones: ['first_tea'], found: ['page:nali'] };
    expect((await repo.saveProgress(user.id, { cash: 1, xp: 1, completed: [], extras })).extras).toEqual(extras);
    expect((await repo.getProgress(user.id)).extras).toEqual(extras);
    expect((await repo.saveProgress(user.id, { cash: 2, xp: 1, completed: [] })).extras).toEqual(extras);
    await db.query(`update progress set extras = '{"stats":{"walkedM":-5}}' where user_id = ?1`, [user.id]);
    const read = await repo.getProgress(user.id);
    expect(read.extras).toBeUndefined();
    expect(read.cash).toBe(2);
  });

  it('stores the Google picture and refreshes it on login', async () => {
    const first = await repo.upsertUser({ sub: 'g-1', email: null, name: null, picture: 'https://x.test/a.png' });
    expect(first.picture).toBe('https://x.test/a.png');
    const again = await repo.upsertUser({ sub: 'g-1', email: null, name: null, picture: null });
    expect(again.picture).toBeNull();
    expect((await repo.getUser(first.id))?.picture).toBeNull();
  });

  it('keeps stored play time when a save omits it and clamps it when present', async () => {
    const user = await repo.upsertUser({ sub: 'g-1', email: null, name: null });
    await repo.saveProgress(user.id, { cash: 1, xp: 1, completed: [], playSeconds: 3600 });
    expect((await repo.getProgress(user.id)).playSeconds).toBe(3600);
    const kept = await repo.saveProgress(user.id, { cash: 2, xp: 1, completed: [] });
    expect(kept.playSeconds).toBe(3600);
    expect((await repo.getProgress(user.id)).playSeconds).toBe(3600);
    await repo.saveProgress(user.id, { cash: 2, xp: 1, completed: [], playSeconds: 0 });
    expect((await repo.getProgress(user.id)).playSeconds).toBe(0);
    await expect(
      repo.saveProgress(user.id, { cash: 0, xp: 0, completed: [], playSeconds: PROGRESS_LIMITS.playSeconds + 1 }),
    ).rejects.toThrow();
  });

  it('stores the mission checkpoint, clears it when a save has none and drops a damaged one', async () => {
    const user = await repo.upsertUser({ sub: 'g-1', email: null, name: null });
    const checkpoint = { mission: 'ch2_errand', step: 3 };
    expect((await repo.saveProgress(user.id, { cash: 1, xp: 1, completed: [], checkpoint })).checkpoint).toEqual(
      checkpoint,
    );
    expect((await repo.getProgress(user.id)).checkpoint).toEqual(checkpoint);
    await repo.saveProgress(user.id, { cash: 1, xp: 1, completed: [] });
    expect((await repo.getProgress(user.id)).checkpoint).toBeUndefined();
    await db.query(`update progress set checkpoint = '{"mission":"Bad Id!","step":1}' where user_id = ?1`, [user.id]);
    expect(await repo.getProgress(user.id)).toMatchObject({ cash: 1, xp: 1 });
    expect((await repo.getProgress(user.id)).checkpoint).toBeUndefined();
  });

  it('deletes the user with their character and progress', async () => {
    const user = await repo.upsertUser({ sub: 'g-9', email: null, name: null });
    await repo.saveCharacter(user.id, DEFAULT_CHARACTER);
    await repo.saveProgress(user.id, { cash: 5, xp: 5, completed: [] });
    await repo.deleteUser(user.id);
    expect((await db.query('select 1 from characters where user_id = ?1', [user.id])).rows).toHaveLength(0);
    expect((await db.query('select 1 from progress where user_id = ?1', [user.id])).rows).toHaveLength(0);
  });

  it('reports when progress was saved', async () => {
    const user = await repo.upsertUser({ sub: 'g-1', email: null, name: null });
    expect(await repo.getSavedAt(user.id)).toBeNull();
    await repo.saveProgress(user.id, { cash: 1, xp: 1, completed: [] });
    const savedAt = await repo.getSavedAt(user.id);
    expect(savedAt).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
    expect(Math.abs(Date.now() - new Date(savedAt ?? '').getTime())).toBeLessThan(60_000);
  });

  it('deletes the user with its character and progress, leaving other users alone', async () => {
    const gone = await repo.upsertUser({ sub: 'g-1', email: 'a@x.test', name: 'A' });
    const kept = await repo.upsertUser({ sub: 'g-2', email: 'b@x.test', name: 'B' });
    for (const user of [gone, kept]) {
      await repo.saveCharacter(user.id, DEFAULT_CHARACTER);
      await repo.saveProgress(user.id, { cash: 5, xp: 5, completed: [] });
    }
    await repo.deleteUser(gone.id);
    expect(await repo.getUser(gone.id)).toBeNull();
    expect(await repo.getCharacter(gone.id)).toBeNull();
    expect(await repo.getSavedAt(gone.id)).toBeNull();
    expect(await repo.getUser(kept.id)).not.toBeNull();
    expect(await repo.getCharacter(kept.id)).toEqual(DEFAULT_CHARACTER);
    await expect(repo.deleteUser(gone.id)).resolves.toBeUndefined();
  });

  it('rejects progress above the limits before touching the database', async () => {
    const user = await repo.upsertUser({ sub: 'g-1', email: null, name: null });
    await expect(
      repo.saveProgress(user.id, { cash: PROGRESS_LIMITS.cash + 1, xp: 0, completed: [] }),
    ).rejects.toThrow();
    expect(await repo.getProgress(user.id)).toEqual(NEW_PROGRESS);
  });

  it('clamps out-of-range values already stored when reading', async () => {
    const user = await repo.upsertUser({ sub: 'g-1', email: null, name: null });
    await db.query('insert into progress (user_id, cash, xp, completed) values (?1, ?2, ?3, ?4)', [
      user.id,
      PROGRESS_LIMITS.cash * 5,
      7,
      '[]',
    ]);
    expect(await repo.getProgress(user.id)).toEqual({
      cash: PROGRESS_LIMITS.cash,
      xp: 7,
      completed: [],
      playSeconds: 0,
    });
  });
});
