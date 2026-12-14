import { WEAPONS, type WeaponDef, type WeaponId } from '../../content/combat';

/**
 * The player's weapons state (GDD §6.4): ammo per weapon, fire rate, reloads, switching and spread bloom.
 * Pure logic, stepped with `update`; the game turns 'fired' results into shots (see Ballistics).
 */
export interface AmmoState {
  readonly mag: number;
  readonly reserve: number;
}
export type FireResult = 'none' | 'fired' | 'empty';

/** Seconds after switching weapons before the new one can fire. */
export const SWITCH_SECONDS = 0.35;
/** A semi-auto press that lands while the weapon can't fire yet (switching, cooldown) is kept this long (s). */
export const PRESS_BUFFER_SECONDS = 0.4;

interface MutableAmmo {
  mag: number;
  reserve: number;
}

export class Arsenal {
  private readonly defs = new Map<WeaponId, WeaponDef>();
  private readonly order: WeaponId[];
  private readonly rounds = new Map<WeaponId, MutableAmmo>();
  private currentId: WeaponId;
  private cooldown = 0;
  private switchLeft = 0;
  private reloadElapsed = 0;
  private isReloading = false;
  private bloom = 0;
  private prevTrigger = false;
  /** Seconds left on a buffered semi-auto press (0 = none). */
  private bufferedPress = 0;

  /** `owned` defaults to every def; each starts with a full magazine and `startReserve` spare rounds. */
  constructor(defs: readonly WeaponDef[] = WEAPONS, owned?: readonly WeaponId[]) {
    const ownedDefs = defs.filter((d) => owned === undefined || owned.includes(d.id));
    if (ownedDefs.length === 0) throw new Error('Arsenal needs at least one weapon');
    ownedDefs.sort((a, b) => a.slot - b.slot);
    for (const d of ownedDefs) {
      this.defs.set(d.id, d);
      this.rounds.set(d.id, { mag: d.magazine, reserve: d.startReserve });
    }
    this.order = ownedDefs.map((d) => d.id);
    const first = this.order[0];
    if (first === undefined) throw new Error('Arsenal needs at least one weapon');
    this.currentId = first;
  }

  get current(): WeaponDef {
    return this.def(this.currentId);
  }

  /** Owned weapons ordered by slot. */
  get owned(): readonly WeaponId[] {
    return this.order;
  }

  /** Ammo of a weapon (default: the current one); an unowned weapon has none. */
  ammo(id: WeaponId = this.currentId): AmmoState {
    const r = this.rounds.get(id);
    return r ? { mag: r.mag, reserve: r.reserve } : { mag: 0, reserve: 0 };
  }

  /** Switches weapon. False if not owned or already current. Cancels a reload; the new weapon fires after SWITCH_SECONDS. */
  select(id: WeaponId): boolean {
    if (!this.defs.has(id) || id === this.currentId) return false;
    this.currentId = id;
    this.cancelReload();
    this.switchLeft = SWITCH_SECONDS;
    this.bloom = 0;
    this.bufferedPress = 0;
    return true;
  }

  /** Drops a buffered press: the player can no longer fire (no-weapon zone, knocked out, in a car). */
  clearPress(): void {
    this.bufferedPress = 0;
  }

  /** Next (1) or previous (-1) owned weapon, wrapping around. */
  cycle(dir: 1 | -1): void {
    const n = this.order.length;
    const i = this.order.indexOf(this.currentId);
    const next = this.order[(i + dir + n) % n];
    if (next !== undefined) this.select(next);
  }

  /**
   * Call every step. `trigger` is the held state; presses are detected inside (semi-auto fires once per press).
   * Returns 'fired' when a round goes off, 'empty' on a press with nothing left to fire (at most once per press),
   * else 'none'. An empty magazine with reserve starts a reload automatically.
   */
  update(dt: number, trigger: boolean): FireResult {
    const def = this.current;
    const fresh = trigger && !this.prevTrigger;
    this.prevTrigger = trigger;
    this.bufferedPress = fresh ? PRESS_BUFFER_SECONDS : Math.max(0, this.bufferedPress - dt);
    const press = this.bufferedPress > 0;

    this.cooldown -= dt;
    this.switchLeft = Math.max(0, this.switchLeft - dt);
    this.bloom = Math.max(0, this.bloom - def.bloomRecoverDegPerSec * dt);
    if (this.isReloading) {
      this.reloadElapsed += dt;
      if (this.reloadElapsed >= def.reloadSeconds) this.finishReload();
    }
    const wantsFire = def.auto ? trigger : press;
    if (def.melee) {
      // Fists: no ammo, no reload — just the punch rate.
      if (!wantsFire || this.switchLeft > 0 || this.cooldown > 0) {
        this.cooldown = Math.max(0, this.cooldown);
        return 'none';
      }
      this.cooldown = 60 / def.rpm;
      this.bufferedPress = 0;
      return 'fired';
    }
    const ammo = this.ammoOf(this.currentId);
    if (ammo.mag === 0 && ammo.reserve > 0 && !this.isReloading) this.startReload();

    if (!wantsFire || this.isReloading || this.switchLeft > 0) {
      this.cooldown = Math.max(0, this.cooldown);
      return 'none';
    }
    if (ammo.mag === 0) {
      this.cooldown = Math.max(0, this.cooldown);
      if (!fresh) return 'none';
      this.bufferedPress = 0;
      return 'empty';
    }
    if (this.cooldown > 0) return 'none';

    ammo.mag--;
    this.bufferedPress = 0;
    // Carry the overshoot into the next interval so the fire rate stays exact across frames.
    this.cooldown = Math.max(0, this.cooldown + 60 / def.rpm);
    this.bloom = Math.min(def.maxBloomDeg, this.bloom + def.bloomPerShotDeg);
    return 'fired';
  }

  /** Starts a reload if the magazine is not full and there is reserve ammo. */
  reload(): boolean {
    if (this.current.melee) return false;
    const ammo = this.ammoOf(this.currentId);
    if (this.isReloading || ammo.mag >= this.current.magazine || ammo.reserve <= 0) return false;
    this.startReload();
    return true;
  }

  get reloading(): boolean {
    return this.isReloading;
  }

  /** 0..1 progress of the running reload, 0 when not reloading. */
  get reloadProgress(): number {
    if (!this.isReloading) return 0;
    return Math.min(1, this.reloadElapsed / this.current.reloadSeconds);
  }

  /** Current cone half-angle in degrees: (aiming ? aim : hip) + (moving ? move : 0) + bloom. */
  spreadDeg(aiming: boolean, moving: boolean): number {
    const d = this.current;
    return (aiming ? d.spreadAimDeg : d.spreadHipDeg) + (moving ? d.spreadMoveDeg : 0) + this.bloom;
  }

  /** Adds spare rounds to an owned weapon, clamped to its `maxReserve`. */
  addAmmo(id: WeaponId, rounds: number): void {
    const r = this.rounds.get(id);
    if (!r) return;
    r.reserve = Math.min(this.def(id).maxReserve, r.reserve + rounds);
  }

  private def(id: WeaponId): WeaponDef {
    const d = this.defs.get(id);
    if (!d) throw new Error(`weapon ${id} not in arsenal`);
    return d;
  }

  private ammoOf(id: WeaponId): MutableAmmo {
    const r = this.rounds.get(id);
    if (!r) throw new Error(`weapon ${id} not in arsenal`);
    return r;
  }

  private startReload(): void {
    this.isReloading = true;
    this.reloadElapsed = 0;
  }

  private cancelReload(): void {
    this.isReloading = false;
    this.reloadElapsed = 0;
  }

  private finishReload(): void {
    const ammo = this.ammoOf(this.currentId);
    const moved = Math.min(this.current.magazine - ammo.mag, ammo.reserve);
    ammo.mag += moved;
    ammo.reserve -= moved;
    this.cancelReload();
  }
}
