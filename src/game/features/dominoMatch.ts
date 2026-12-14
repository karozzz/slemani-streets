import { createStore } from 'zustand/vanilla';
import { aiMove, deal, drawOrPass, play, roundPoints, type DominoState, type Move, type Seat } from './dominoes';

/** First to this many points wins the match. */
export const MATCH_POINTS = 30;

/** A friendly dominoes match at the teahouse (no money at stake). The UI renders it; the rules live in dominoes.ts. */
export interface MatchSnapshot {
  readonly round: DominoState;
  readonly score: readonly [number, number];
  /** Points of the round that just ended (0 while playing). */
  readonly lastPoints: number;
  readonly matchWinner: Seat | null;
  /** The elder is thinking (his move is applied after a short pause). */
  readonly thinking: boolean;
}

let seed = 1;

function fresh(): MatchSnapshot {
  return { round: deal(seed++), score: [0, 0], lastPoints: 0, matchWinner: null, thinking: false };
}

export const dominoMatch = createStore<MatchSnapshot>(fresh);

/** Starts a new match (seeded from the clock so every visit differs). */
export function newMatch(clockSeed: number): void {
  seed = clockSeed >>> 0 || 1;
  dominoMatch.setState(fresh());
}

function settle(round: DominoState): void {
  const s = dominoMatch.getState();
  if (round.winner === null) {
    dominoMatch.setState({ round, lastPoints: 0 });
    return;
  }
  const points = roundPoints(round);
  const score: [number, number] = [s.score[0], s.score[1]];
  score[round.winner] += points;
  const matchWinner = score[round.winner] >= MATCH_POINTS ? round.winner : null;
  dominoMatch.setState({ round, score, lastPoints: points, matchWinner });
}

/** The player's move (ignored when it isn't their turn). */
export function playerMove(move: Move): void {
  const { round, thinking } = dominoMatch.getState();
  if (round.turn !== 0 || round.winner !== null || thinking) return;
  settle(play(round, move));
}

/** The player has no move: draw a tile or pass. */
export function playerDraw(): void {
  const { round, thinking } = dominoMatch.getState();
  if (round.turn !== 0 || round.winner !== null || thinking) return;
  settle(drawOrPass(round));
}

/** One step of the elder's turn (a play, a draw or a pass); the UI calls it on a timer while it's his turn. */
export function elderStep(): void {
  const { round } = dominoMatch.getState();
  if (round.turn !== 1 || round.winner !== null) return;
  const m = aiMove(round, 1);
  settle(m ? play(round, m) : drawOrPass(round));
}

export function setThinking(thinking: boolean): void {
  dominoMatch.setState({ thinking });
}

/** Next round after one ended (same match). */
export function nextRound(): void {
  const s = dominoMatch.getState();
  if (s.round.winner === null || s.matchWinner !== null) return;
  dominoMatch.setState({ round: deal(seed++), lastPoints: 0 });
}
