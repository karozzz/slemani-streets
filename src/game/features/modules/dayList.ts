import { createStore } from 'zustand/vanilla';
import { DAILY_POOL, DAY_LIST, WELCOME_TASKS, type ShowMe, type Task } from '../../../content/dayList';
import type { StatId } from '../../../content/features';
import { FOOD_STALLS } from '../../../content/food';
import { PICKUP_SPOTS } from '../../../content/pickups';
import { localDay, XP_AWARDS } from '../../../content/progression';
import type { MapPoint } from '../../state/GameStore';
import { allBits, pickTasks, streakOnNewDay, taskProgress } from '../dayList';
import type { ModuleHost } from '../host';
import type { FeatureModule } from '../module';
import { FEATURE_MODULE_IDS } from '../moduleIds';

/** One row of the list as the chip and the sheet show it. */
export interface ListRow {
  readonly id: string;
  /** The first counted stat (its format decides how progress reads: km or a count); null for a live task. */
  readonly stat: StatId | null;
  readonly progress: number;
  readonly amount: number;
  readonly done: boolean;
  readonly reward: number;
  readonly showMe: ShowMe | null;
}

export interface ListView {
  readonly mode: 'welcome' | 'today';
  readonly rows: readonly ListRow[];
  readonly done: number;
  /** Days in a row with the whole list done. */
  readonly streak: number;
}

/** The list for the chip and the sheet, published at most twice a second and only when it changed. */
export const listView = createStore<ListView>(() => ({ mode: 'welcome', rows: [], done: 0, streak: 0 }));

/** The sheet's and the chip's door into the module (set while bound). */
export const listCommands: { open: () => void; showMe: (kind: ShowMe) => void } = {
  open: () => undefined,
  showMe: () => undefined,
};

const BASELINES = ['d_b0', 'd_b1', 'd_b2'] as const satisfies readonly StatId[];
const CHECK_SECONDS = 0.5;

/**
 * Backlog G05: a new profile's welcome list (six first goals, one reward), then three tasks a day from a pool, a
 * bonus for all three and a count of days in a row. Progress is a stat's growth since the day began (baselines in
 * `d_b0`–`d_b2`), so it works offline and survives reloads. `now` is the wall clock (local midnight starts a day).
 */
export default function createDayList(now: () => number = Date.now): FeatureModule {
  let host: ModuleHost | null = null;
  let pool: Task[] = [];
  let today: Task[] = [];
  let todayFor = -1;
  let checkIn = 0;
  let sawDrive = false;
  /** The waypoint "Show me" set, so it does not count as the player setting one. */
  let shown: MapPoint | null = null;
  let published = '';

  // A task whose feature is absent from this build is left out (welcome: counted as done, so it never blocks).
  const available = (t: Task): boolean => t.requires === undefined || FEATURE_MODULE_IDS.has(t.requires);

  const sum = (h: ModuleHost, t: Task): number => {
    let n = 0;
    for (const s of t.stats) n += h.stat(s);
    return n;
  };

  const dayNow = (): number => {
    return localDay(now());
  };

  const tasksFor = (day: number): Task[] => {
    if (todayFor !== day) {
      today = pickTasks(day, DAY_LIST.seed, pool, DAY_LIST.tasksPerDay);
      todayFor = day;
    }
    return today;
  };

  const pay = (h: ModuleHost, amount: number): void => {
    if (amount <= 0) return;
    h.addCash(amount);
    h.record('cashEarned', amount);
  };

  const startDay = (h: ModuleHost, day: number): void => {
    const prev = { day: h.stat('d_day'), done: h.stat('d_done'), streak: h.stat('d_streak') };
    const list = tasksFor(day);
    for (let i = 0; i < BASELINES.length; i++) {
      const t = list[i];
      h.setStat(BASELINES[i] as StatId, t ? sum(h, t) : 0);
    }
    h.setStat('d_streak', streakOnNewDay(prev, day, list.length));
    h.setStat('d_done', 0);
    h.setStat('d_day', day);
  };

  const welcomeDone = (h: ModuleHost, t: Task): boolean => {
    if (t.live === 'drive') return sawDrive;
    if (t.live === 'waypoint') {
      const wp = h.waypoint();
      return wp !== null && (shown === null || wp.x !== shown.x || wp.z !== shown.z);
    }
    return sum(h, t) >= t.amount;
  };

  const checkWelcome = (h: ModuleHost): void => {
    const before = h.stat('welcome');
    let bits = before;
    for (let i = 0; i < WELCOME_TASKS.length; i++) {
      const t = WELCOME_TASKS[i] as Task;
      const bit = 1 << i;
      if (bits & bit) continue;
      if (!available(t)) bits |= bit;
      else if (welcomeDone(h, t)) {
        bits |= bit;
        h.addXp(XP_AWARDS.listTask);
      }
    }
    if (bits === before) return;
    h.setStat('welcome', bits);
    if (bits === allBits(WELCOME_TASKS.length)) {
      pay(h, DAY_LIST.welcomeReward);
      startDay(h, dayNow());
    }
  };

  const checkToday = (h: ModuleHost): void => {
    const day = dayNow();
    if (h.stat('d_day') !== day) startDay(h, day);
    const list = tasksFor(day);
    const full = allBits(list.length);
    const before = h.stat('d_done');
    if (before === full) return;
    let done = before;
    for (let i = 0; i < list.length; i++) {
      const t = list[i] as Task;
      const bit = 1 << i;
      if (done & bit || taskProgress(sum(h, t), h.stat(BASELINES[i] as StatId)) < t.amount) continue;
      done |= bit;
      pay(h, t.reward);
      h.addXp(XP_AWARDS.listTask);
    }
    if (done === before) return;
    h.setStat('d_done', done);
    if (done === full) {
      pay(h, DAY_LIST.allDoneBonus);
      h.setStat('d_streak', h.stat('d_streak') + 1);
    }
  };

  const publish = (h: ModuleHost): void => {
    const welcome = h.stat('welcome') !== allBits(WELCOME_TASKS.length);
    const rows: ListRow[] = [];
    if (welcome) {
      const bits = h.stat('welcome');
      WELCOME_TASKS.forEach((t, i) => {
        if (!available(t)) return;
        const done = (bits & (1 << i)) !== 0;
        const progress = done ? t.amount : t.live ? 0 : Math.min(t.amount, sum(h, t));
        rows.push(row(t, progress, done));
      });
    } else {
      const bits = h.stat('d_done');
      tasksFor(h.stat('d_day')).forEach((t, i) => {
        const done = (bits & (1 << i)) !== 0;
        const p = taskProgress(sum(h, t), h.stat(BASELINES[i] as StatId));
        rows.push(row(t, done ? t.amount : Math.min(t.amount, p), done));
      });
    }
    const view: ListView = {
      mode: welcome ? 'welcome' : 'today',
      rows,
      done: rows.filter((r) => r.done).length,
      streak: h.stat('d_streak'),
    };
    const key = JSON.stringify(view);
    if (key === published) return;
    published = key;
    listView.setState(view);
  };

  const target = (h: ModuleHost, kind: ShowMe): MapPoint | null => {
    const at = h.player();
    const spots =
      kind === 'tea'
        ? PICKUP_SPOTS.filter((s) => s.kind === 'tea')
        : kind === 'food'
          ? FOOD_STALLS
          : [DAY_LIST.citadelView];
    let best: MapPoint | null = null;
    for (const s of spots) {
      const p = h.toWorld(s.lat, s.lon);
      if (kind === 'food' && h.quietAt(p.x, p.z)) continue;
      if (!best || Math.hypot(p.x - at.x, p.z - at.z) < Math.hypot(best.x - at.x, best.z - at.z)) best = p;
    }
    return best;
  };

  return {
    id: 'dayList',
    bind(h) {
      host = h;
      pool = DAILY_POOL.filter(available);
      todayFor = -1;
      published = '';
      listCommands.open = () => h.openPanel('list');
      listCommands.showMe = (kind) => {
        const p = target(h, kind);
        if (!p) return;
        shown = { x: p.x, z: p.z };
        h.setWaypoint(shown);
        h.closePanel();
      };
      publish(h);
    },
    step(dt, w) {
      if (w.mode === 'drive') sawDrive = true;
      checkIn -= dt;
      if (!host || checkIn > 0) return;
      checkIn = CHECK_SECONDS;
      if (host.stat('welcome') !== allBits(WELCOME_TASKS.length)) checkWelcome(host);
      else checkToday(host);
      publish(host);
    },
    onAction(action) {
      if (action !== 'list' || !host) return false;
      host.openPanel('list');
      return true;
    },
    sync() {
      sawDrive = false;
      shown = null;
      todayFor = -1;
      published = '';
      if (host) publish(host);
    },
    dispose() {
      host = null;
      listCommands.open = () => undefined;
      listCommands.showMe = () => undefined;
    },
  };
}

function row(t: Task, progress: number, done: boolean): ListRow {
  return {
    id: t.id,
    stat: t.stats[0] ?? null,
    progress,
    amount: t.amount,
    done,
    reward: t.reward,
    showMe: t.showMe ?? null,
  };
}
