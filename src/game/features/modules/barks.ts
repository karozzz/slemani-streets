import { createStore } from 'zustand/vanilla';
import { BARKS } from '../../../content/barks';
import type { NearPerson } from '../../systems/WalkerCrowd';
import { GiftLogSchema, HOSPITALITY, giftFor, giftsToday, without, type GiftLog } from '../../../content/hospitality';
import { localDay } from '../../../content/progression';
import { carriedGoods } from './bazaarShop';
import { awardXp } from './xp';
import { activeEvents, currentDay, isActive } from '../cityCalendar';
import { Cooldowns, complainer, greetLine, greetTarget, teaDirection, type TeaDir } from '../barks';
import type { ModuleHost } from '../host';
import type { FeatureModule } from '../module';
import type { FeatureWorld } from '../FeatureHub';

/** The line showing in the speech bubble (`barks` namespace key and params); null when none. Changes per line only. */
export const barkLine = createStore<{
  line: { id: number; key: string; dir: TeaDir | null; m: number } | null;
}>(() => ({ line: null }));

/** Where the bubble sits on screen (0..1, y down) and its opacity, written every frame (not store state). */
export const liveBubble = { x: 0, y: 0, alpha: 0, onScreen: false };

const KMH = 1 / 3.6;
const PEOPLE = 24;

/**
 * Street greetings: F greets the adult in front, people greet a player standing by, fast drivers hear about it. B gives
 * the adult in front a gift of tea or spices while any are carried (a few a day earn XP).
 */
export default function createBarks(): FeatureModule<GiftLog> {
  let host: ModuleHost<GiftLog> | null = null;
  const people: NearPerson[] = Array.from({ length: PEOPLE }, () => ({
    uid: 0,
    x: 0,
    y: 0,
    z: 0,
    child: false,
    follower: false,
    calm: false,
    scared: false,
    shop: false,
  }));
  const cooldowns = new Cooldowns();
  let now = 0;
  let still = 0;
  let lastAmbient = -Infinity;
  let lastDrive = -Infinity;
  /** Index in `people` (this step's list) of the person the prompt offers to greet, or −1. */
  let target = -1;
  let lineId = 0;
  let bubbleAge = Infinity;
  const anchor = { x: 0, y: 0, z: 0 };
  let speaker = 0;
  /** The speaker answered a greeting (a gift can follow while the bubble shows), not a gift or a complaint. */
  let greeted = false;
  /** Index in `people` of who a gift would go to: the greet target, else the person still answering a greeting. */
  let giftee = -1;

  const say = (p: NearPerson, key: string, dir: TeaDir | null, m: number): void => {
    speaker = p.uid;
    greeted = false;
    bubbleAge = 0;
    barkLine.setState({ line: { id: ++lineId, key, dir, m } });
  };
  const hide = (): void => {
    bubbleAge = Infinity;
    liveBubble.alpha = 0;
    if (barkLine.getState().line) barkLine.setState({ line: null });
  };

  /** A greeting from `p` (either way): they stop, face the player and answer for the context. */
  const reply = (h: ModuleHost<GiftLog>, p: NearPerson, w: Readonly<FeatureWorld>): void => {
    h.greetPerson(p.uid, BARKS.holdSeconds);
    cooldowns.start(p.uid, now, BARKS.personCooldownSeconds);
    const tea = p.shop ? null : h.openTeaNear(w.x, w.z, BARKS.teaRadius);
    const dir = tea ? teaDirection(w.x, w.z, w.yaw, tea.x, tea.z) : null;
    const bazaar = h.zones().some((zn) => zn.flags.includes('vendorHub') && Math.hypot(zn.x - w.x, zn.z - w.z) < zn.r);
    const newroz = isActive(activeEvents(currentDay(), w.hour), 'newroz');
    const key = greetLine({ hour: w.hour, shopkeeper: p.shop, bazaar, tea: dir, newroz }, BARKS, Math.random);
    const m = tea ? Math.max(5, Math.round(Math.hypot(tea.x - w.x, tea.z - w.z) / 5) * 5) : 0;
    say(p, key, key.startsWith('barks.tea.') ? dir : null, m);
    greeted = true;
    h.record('greetings', 1);
  };

  const idle = (w: Readonly<FeatureWorld>): boolean => w.knockedOut || w.travelling || w.indoors;

  return {
    id: 'barks',
    save: { schema: GiftLogSchema, initial: { day: 0, count: 0 } },
    placeLast: true,
    bind(h) {
      host = h;
      cooldowns.clear();
      target = -1;
      hide();
    },
    step(dt, w) {
      now += dt;
      const h = host;
      target = -1;
      giftee = -1;
      if (!h || idle(w)) return;
      if (w.mode === 'foot') {
        const n = h.peopleNear(w.x, w.z, Math.max(BARKS.greetRadius, BARKS.greetFirstRadius), people);
        const i = greetTarget(people, n, w.x, w.z, w.yaw, BARKS.greetRadius, BARKS.greetConeCos, cooldowns, now);
        target = i;
        giftee = i;
        if (giftee < 0 && greeted && bubbleAge < BARKS.bubbleSeconds) {
          for (let k = 0; k < n; k++) if ((people[k] as NearPerson).uid === speaker) giftee = k;
        }
        still = w.speed <= BARKS.standMaxSpeed ? still + dt : 0;
        if (
          still >= BARKS.standSeconds &&
          now - lastAmbient >= BARKS.ambientGapSeconds &&
          Math.random() < BARKS.greetFirstChance * dt
        ) {
          const j = greetTarget(people, n, w.x, w.z, w.yaw, BARKS.greetFirstRadius, -1, cooldowns, now);
          if (j >= 0) {
            lastAmbient = now;
            reply(h, people[j] as NearPerson, w);
          }
        }
      } else if (
        w.mode === 'drive' &&
        w.carSpeed > BARKS.driveKmh * KMH &&
        now - lastDrive >= BARKS.driveGapSeconds &&
        now - lastAmbient >= BARKS.ambientGapSeconds
      ) {
        const n = h.peopleNear(w.x, w.z, BARKS.driveRadius, people);
        const i = complainer(people, n);
        if (i >= 0) {
          lastDrive = lastAmbient = now;
          say(
            people[i] as NearPerson,
            BARKS.lines.drive[Math.floor(Math.random() * BARKS.lines.drive.length)] as string,
            null,
            0,
          );
        }
      }
    },
    render(dt) {
      if (bubbleAge === Infinity || !host) return;
      bubbleAge += dt;
      if (bubbleAge >= BARKS.bubbleSeconds || !host.personAt(speaker, anchor)) {
        hide();
        return;
      }
      liveBubble.onScreen = host.project(anchor.x, anchor.y + BARKS.headHeight, anchor.z, liveBubble);
      liveBubble.alpha = Math.min(1, (BARKS.bubbleSeconds - bubbleAge) / BARKS.fadeSeconds);
    },
    prompt(w) {
      return target >= 0 && w.mode === 'foot' && !idle(w) ? { labelKey: 'barks.prompt', beforeCar: false } : null;
    },
    interact(w) {
      const h = host;
      if (!h || target < 0) return false;
      const p = people[target] as NearPerson;
      h.wave(BARKS.waveSeconds);
      reply(h, p, w);
      target = -1;
      return true;
    },
    place(w) {
      const h = host;
      if (!h || giftee < 0 || w.mode !== 'foot' || idle(w)) return null;
      const p = people[giftee] as NearPerson;
      return giftFor(p, carriedGoods.held(), h.slice(), localDay()) ? { kind: 'gift', labelKey: 'barks.gift' } : null;
    },
    usePlace() {
      const h = host;
      if (!h || giftee < 0) return;
      const p = people[giftee] as NearPerson;
      const day = localDay();
      const log = h.slice();
      const held = carriedGoods.held();
      const good = giftFor(p, held, log, day);
      if (!good) return;
      carriedGoods.set(without(held, good));
      h.setSlice({ day, count: giftsToday(log, day) + 1 });
      h.greetPerson(p.uid, BARKS.holdSeconds);
      cooldowns.start(p.uid, now, BARKS.personCooldownSeconds);
      h.wave(BARKS.waveSeconds);
      const lines = BARKS.lines.gift;
      say(p, lines[Math.floor(Math.random() * lines.length)] as string, null, 0);
      awardXp(h, HOSPITALITY.giftXp);
      h.notify(`barks.gifted.${good}`, { xp: HOSPITALITY.giftXp });
      target = giftee = -1;
    },
    sync() {
      cooldowns.clear();
      hide();
    },
    dispose: hide,
  };
}
