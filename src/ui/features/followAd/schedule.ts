import type { FeatureSnapshot } from '../../../game/features/featureStore';
import type { GameSnapshot } from '../../../game/state/GameStore';

/** First card after 2 minutes of play, then every 5 minutes (paused time does not count). */
export const FIRST_AD_SEC = 2 * 60;
export const AD_EVERY_SEC = 5 * 60;
/** The card shows a "loading" bar this long, then closes by itself. */
export const AD_LOCK_SEC = 10;

export function followAdDue(playedSec: number, shown: number): boolean {
  return playedSec >= FIRST_AD_SEC + shown * AD_EVERY_SEC;
}

export type AdKind = 'video' | 'card';

/** Ads take turns: the promo video first, then the follow card, and so on. */
export function adKind(shown: number): AdKind {
  return shown % 2 === 0 ? 'video' : 'card';
}

type FreePlayGame = Pick<
  GameSnapshot,
  | 'session'
  | 'phase'
  | 'intro'
  | 'curtain'
  | 'mapOpen'
  | 'settingsOpen'
  | 'travel'
  | 'dialogue'
  | 'chapterCard'
  | 'combat'
>;
type FreePlayFeatures = Pick<
  FeatureSnapshot,
  'photoMode' | 'phoneOpen' | 'dominoesOpen' | 'followAdOpen' | 'shopOpen' | 'panel'
>;

/**
 * Plain free play: unpaused, no menu, no mission conversation, not knocked out. Only then does play time count
 * towards the next card, and only then may it open. `otherHold` covers the workshop dialog and the rotate card.
 */
export function freePlay(g: FreePlayGame, f: FreePlayFeatures, otherHold: boolean): boolean {
  return (
    g.session === 'playing' &&
    g.phase === 'ready' &&
    g.intro === null &&
    !g.curtain &&
    !g.mapOpen &&
    !g.settingsOpen &&
    g.travel === 'idle' &&
    g.dialogue === null &&
    g.chapterCard === null &&
    !(g.combat?.knockedOut ?? false) &&
    !f.photoMode &&
    !f.phoneOpen &&
    !f.dominoesOpen &&
    !f.followAdOpen &&
    f.shopOpen === null &&
    f.panel === null &&
    !otherHold
  );
}
