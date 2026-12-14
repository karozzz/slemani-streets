import { HEAT_RULES, type Crime, type HeatRules } from '../../content/combat';

/**
 * Wanted level ("heat", GDD §6.5), levels 0–5. Crimes witnessed by someone add points and raise the level; once the
 * police lose sight of the player a search phase starts around the last seen position, and staying unseen long enough
 * (faster outside the search circle) clears the heat. Pure logic, unit-tested.
 */
export type HeatEvent = 'none' | 'raised' | 'cleared';

const MAX_LEVEL = 5;

/** Per-level rule value for a level in 1..5. */
function atLevel(values: readonly number[], level: number): number {
  return values[level - 1] ?? 0;
}

export class Heat {
  private _level = 0;
  private _points = 0;
  private lost = false;
  private timer = 0;
  private seenX = 0;
  private seenZ = 0;

  constructor(private readonly rules: HeatRules = HEAT_RULES) {}

  /** Wanted level, 0..5. */
  get level(): number {
    return this._level;
  }

  get points(): number {
    return this._points;
  }

  /** True while level > 0 and police have lost sight of the player (search phase). */
  get searching(): boolean {
    return this._level > 0 && this.lost;
  }

  /** Centre and radius of the search circle (last seen position), null when not searching. */
  get searchArea(): { x: number; z: number; radius: number } | null {
    if (!this.searching) return null;
    return { x: this.seenX, z: this.seenZ, radius: atLevel(this.rules.searchRadius, this._level) };
  }

  /** 0..1 progress of the escape timer while searching. */
  get escapeProgress(): number {
    if (!this.searching) return 0;
    return Math.min(1, this.timer / atLevel(this.rules.escapeSeconds, this._level));
  }

  /**
   * A crime at (x, z). Unwitnessed crimes add nothing. Witnessed: points += rules.points[crime]; the level becomes the
   * highest of the threshold level, the crime's minimum level and the current level (it never lowers). Resets the escape
   * timer and the last seen position. Returns 'raised' if the level went up.
   */
  report(crime: Crime, witnessed: boolean, x: number, z: number): HeatEvent {
    if (!witnessed) return 'none';
    this._points += this.rules.points[crime];
    let fromPoints = 0;
    for (const threshold of this.rules.thresholds) {
      if (this._points >= threshold) fromPoints++;
    }
    const before = this._level;
    this._level = Math.min(MAX_LEVEL, Math.max(fromPoints, this.rules.minLevel[crime], before));
    this.timer = 0;
    this.lost = false;
    this.seenX = x;
    this.seenZ = z;
    return this._level > before ? 'raised' : 'none';
  }

  /**
   * Call every step with whether any officer currently sees the player at (px, pz). While seen the escape timer is 0
   * and the last seen position follows the player. Unseen, the timer runs (`outsideFactor` faster outside the search circle) and
   * after rules.escapeSeconds[level - 1] the heat clears.
   */
  update(dt: number, seenByPolice: boolean, px: number, pz: number): HeatEvent {
    if (this._level === 0) return 'none';
    if (seenByPolice) {
      this.timer = 0;
      this.lost = false;
      this.seenX = px;
      this.seenZ = pz;
      return 'none';
    }
    this.lost = true;
    const outside = Math.hypot(px - this.seenX, pz - this.seenZ) > atLevel(this.rules.searchRadius, this._level);
    this.timer += dt * (outside ? this.rules.outsideFactor : 1);
    if (this.timer >= atLevel(this.rules.escapeSeconds, this._level)) {
      this.clear();
      return 'cleared';
    }
    return 'none';
  }

  /**
   * Puts the heat at `level` or more (a story beat: "the police were tipped off"), as if just seen at (x, z): points
   * rise to that level's threshold and the escape timer restarts. Never lowers the level.
   */
  raiseTo(level: number, x: number, z: number): HeatEvent {
    const target = Math.max(0, Math.min(MAX_LEVEL, Math.round(level)));
    if (target <= this._level) return 'none';
    this._level = target;
    this._points = Math.max(this._points, this.rules.thresholds[target - 1] ?? 0);
    this.timer = 0;
    this.lost = false;
    this.seenX = x;
    this.seenZ = z;
    return 'raised';
  }

  clear(): void {
    this._level = 0;
    this._points = 0;
    this.lost = false;
    this.timer = 0;
  }
}
