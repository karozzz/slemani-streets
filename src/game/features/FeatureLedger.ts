import {
  NEW_FEATURE_SAVE,
  SLICES_MAX_CHARS,
  STAT_DEFS,
  STAT_MAX,
  type FeatureSave,
  type Milestone,
  type StatId,
} from '../../content/features';

const PEAK: ReadonlySet<StatId> = new Set(STAT_DEFS.filter((d) => d.peak).map((d) => d.id));

/**
 * Working copy of the feature layer save (ADR-036): stats, unlocked milestones and found one-offs. Pure and
 * allocation-light; `version` moves on every change so the hub knows when to write the save and publish to the UI.
 */
export class FeatureLedger {
  private readonly stats = new Map<string, number>();
  private readonly milestones = new Set<string>();
  private readonly found = new Set<string>();
  /** Module save slices as loaded (unchecked: each module checks its own on read). */
  private readonly slices = new Map<string, unknown>();
  version = 0;

  constructor(save: FeatureSave | null = null) {
    const s = save ?? NEW_FEATURE_SAVE;
    for (const [id, v] of Object.entries(s.stats)) this.stats.set(id, v);
    for (const id of s.milestones) this.milestones.add(id);
    for (const id of s.found) this.found.add(id);
    for (const [id, v] of Object.entries(s.slices ?? {})) this.slices.set(id, v);
  }

  stat(id: StatId): number {
    return this.stats.get(id) ?? 0;
  }

  /** Adds to a running total (negative and non-finite amounts are ignored). */
  add(id: StatId, amount: number): void {
    if (!(amount > 0) || !Number.isFinite(amount)) return;
    if (PEAK.has(id)) {
      this.peak(id, amount);
      return;
    }
    this.stats.set(id, Math.min(STAT_MAX, this.stat(id) + amount));
    this.version++;
  }

  /** Keeps the highest value seen; true when it rose. */
  peak(id: StatId, value: number): boolean {
    if (!Number.isFinite(value) || value <= this.stat(id)) return false;
    this.stats.set(id, Math.min(STAT_MAX, value));
    this.version++;
    return true;
  }

  /** Writes a stat outright (a baseline, a bit set, a best time), clamped to 0..STAT_MAX. */
  set(id: StatId, value: number): void {
    if (!Number.isFinite(value)) return;
    const v = Math.min(STAT_MAX, Math.max(0, value));
    if (v === this.stat(id)) return;
    this.stats.set(id, v);
    this.version++;
  }

  /** A module's raw slice as saved (the module validates it). */
  slice(id: string): unknown {
    return this.slices.get(id);
  }

  /**
   * Replaces a module's slice. Throws when all slices together would pass `SLICES_MAX_CHARS`: a save that big would
   * fail the save schema on load and cost the player every stat with it.
   */
  setSlice(id: string, value: unknown): void {
    const next = new Map(this.slices).set(id, value);
    const size = JSON.stringify(Object.fromEntries(next)).length;
    if (size > SLICES_MAX_CHARS)
      throw new Error(`feature slice ${id}: slices would take ${size} > ${SLICES_MAX_CHARS} chars`);
    this.slices.set(id, value);
    this.version++;
  }

  hasFound(key: string): boolean {
    return this.found.has(key);
  }

  /** Marks a one-off (`<kind>:<id>`) as found; false when it already was. */
  markFound(key: string): boolean {
    if (this.found.has(key)) return false;
    this.found.add(key);
    this.version++;
    return true;
  }

  /** How many one-offs of a kind (`page`, `photo` …) are found. */
  foundCount(kind: string): number {
    const prefix = `${kind}:`;
    let n = 0;
    for (const k of this.found) if (k.startsWith(prefix)) n++;
    return n;
  }

  isUnlocked(id: string): boolean {
    return this.milestones.has(id);
  }

  /** Unlocks every milestone whose stat has reached its goal; returns the newly unlocked ones in list order. */
  checkMilestones(list: readonly Milestone[]): readonly Milestone[] {
    let fresh: Milestone[] | null = null;
    for (const m of list) {
      if (this.milestones.has(m.id)) continue;
      const value = m.stat !== undefined ? this.stat(m.stat) : this.foundCount(m.found ?? '');
      if (value < m.atLeast) continue;
      this.milestones.add(m.id);
      this.version++;
      (fresh ??= []).push(m);
    }
    return fresh ?? NONE;
  }

  /** A fresh save object (stats rounded to whole units; the ledger keeps its fractions). */
  toSave(): FeatureSave {
    const stats: Record<string, number> = {};
    for (const [id, v] of this.stats) stats[id] = Math.floor(v);
    const save: FeatureSave = { stats, milestones: [...this.milestones], found: [...this.found] };
    if (this.slices.size > 0) save.slices = Object.fromEntries(this.slices);
    return save;
  }

  /** Read-only views for the UI snapshot. */
  statsRecord(): Record<string, number> {
    return this.toSave().stats;
  }

  unlockedList(): string[] {
    return [...this.milestones];
  }
}

const NONE: readonly Milestone[] = [];
