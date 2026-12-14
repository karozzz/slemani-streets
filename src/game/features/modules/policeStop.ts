import { createStore } from 'zustand/vanilla';
import { ARREST } from '../../../content/arrest';
import type { ModuleHost } from '../host';
import type { FeatureModule } from '../module';
import { fineFor, liveStop } from '../policeStop';

/** What the stop card shows: nothing, the officers' call (with the waiting progress in fifths), or the paid fine. */
export type StopCard =
  | { readonly kind: 'idle' }
  | { readonly kind: 'call'; readonly inCar: boolean; readonly fifths: number }
  | { readonly kind: 'fined'; readonly amount: number };

/** The HUD slot's state (`src/ui/features/policeStop/slot.tsx`); written only when the card changes. */
export const stopCard = createStore<{ card: StopCard }>(() => ({ card: { kind: 'idle' } }));

const IDLE: StopCard = { kind: 'idle' };

/**
 * Backlog G15: at heat level one the police call a stop instead of opening fire (`PoliceSystem`, `liveStop`). This
 * module tells the police where the player is, shows the call, and when the player waited it out charges the fine
 * and clears the heat (the officers have stood down, so `clearHeatIfUnseen` holds).
 */
export default function createPoliceStop(): FeatureModule {
  let host: ModuleHost | null = null;
  let paid = false;
  let cardLeft = 0;
  const show = (card: StopCard): void => {
    const now = stopCard.getState().card;
    if (
      now.kind === card.kind &&
      (card.kind !== 'call' || (now.kind === 'call' && now.inCar === card.inCar && now.fifths === card.fifths))
    ) {
      return;
    }
    stopCard.setState({ card });
  };
  const reset = (): void => {
    paid = false;
    cardLeft = 0;
    show(IDLE);
  };
  return {
    id: 'policeStop',
    bind(h) {
      host = h;
      liveStop.enabled = true;
      reset();
    },
    step(dt) {
      if (!host) return;
      const p = host.player();
      liveStop.inCar = p.mode === 'drive';
      liveStop.quiet = host.quietAt(p.x, p.z);
      if (cardLeft > 0) {
        cardLeft -= dt;
        if (cardLeft <= 0) show(IDLE);
      }
      const phase = liveStop.phase;
      if (phase === 'none') paid = false;
      if (phase === 'complied' && !paid) {
        // The police report the stand-down a step before the heat sees it: try again next step until it holds.
        if (!host.clearHeatIfUnseen()) return;
        paid = true;
        const amount = fineFor(host.cash(), ARREST);
        if (amount > 0 && !host.spend(amount)) throw new Error(`policeStop: could not charge a fine of ${amount}`);
        if (amount > 0) host.sound('coin');
        cardLeft = ARREST.cardSeconds;
        show({ kind: 'fined', amount });
        return;
      }
      if (cardLeft > 0) return;
      show(
        phase === 'offered' ? { kind: 'call', inCar: liveStop.inCar, fifths: Math.floor(liveStop.progress * 5) } : IDLE,
      );
    },
    sync: reset,
    dispose() {
      liveStop.enabled = false;
      reset();
      host = null;
    },
  };
}
