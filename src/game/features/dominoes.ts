/**
 * Double-six dominoes, "draw" game for two (FEATURE_GAP #11): 7 tiles each, the rest is the boneyard. On your turn
 * play a tile matching either open end; if you can't, draw until you can (or the boneyard is empty), then pass. The
 * round ends when a hand is empty, or blocked when nobody can move and the boneyard is empty (lower pip count wins).
 * Pure and deterministic for a given seed. A friendly game: no money is ever at stake.
 */

export type Tile = readonly [number, number];
export type Seat = 0 | 1;
export type End = 'left' | 'right';

export interface DominoState {
  readonly hands: readonly [readonly Tile[], readonly Tile[]];
  readonly boneyard: readonly Tile[];
  /** Tiles on the table, left to right, each oriented so neighbours touch. */
  readonly line: readonly Tile[];
  readonly turn: Seat;
  /** Consecutive passes (2 with an empty boneyard = blocked). */
  readonly passes: number;
  readonly winner: Seat | null;
  /** True when the round ended blocked rather than by an empty hand. */
  readonly blocked: boolean;
}

export interface Move {
  readonly tile: Tile;
  readonly end: End;
}

/** Every tile of a double-six set (28). */
export function fullSet(): Tile[] {
  const out: Tile[] = [];
  for (let a = 0; a <= 6; a++) for (let b = a; b <= 6; b++) out.push([a, b]);
  return out;
}

/** Small seeded PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pips(t: Tile): number {
  return t[0] + t[1];
}

export function handPips(hand: readonly Tile[]): number {
  let n = 0;
  for (const t of hand) n += pips(t);
  return n;
}

function sameTile(a: Tile, b: Tile): boolean {
  return (a[0] === b[0] && a[1] === b[1]) || (a[0] === b[1] && a[1] === b[0]);
}

/** Open ends of the line (null when the table is empty). */
export function ends(line: readonly Tile[]): { left: number; right: number } | null {
  const first = line[0];
  const last = line[line.length - 1];
  return first && last ? { left: first[0], right: last[1] } : null;
}

/** Where a tile can go: both ends on an empty table count as one ('right'). */
export function placements(line: readonly Tile[], tile: Tile): End[] {
  const e = ends(line);
  if (!e) return ['right'];
  const out: End[] = [];
  if (tile[0] === e.left || tile[1] === e.left) out.push('left');
  if ((tile[0] === e.right || tile[1] === e.right) && !(e.left === e.right && out.length > 0 && line.length === 1)) {
    out.push('right');
  }
  return out;
}

export function legalMoves(state: DominoState, seat: Seat): Move[] {
  const out: Move[] = [];
  for (const tile of state.hands[seat]) for (const end of placements(state.line, tile)) out.push({ tile, end });
  return out;
}

/** Deals a new round; the holder of the highest double (else highest tile) leads. */
export function deal(seed: number): DominoState {
  const r = rng(seed);
  const set = fullSet();
  for (let i = set.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    const a = set[i] as Tile;
    set[i] = set[j] as Tile;
    set[j] = a;
  }
  const hands: [Tile[], Tile[]] = [set.slice(0, 7), set.slice(7, 14)];
  const rank = (t: Tile): number => (t[0] === t[1] ? 100 + t[0] : pips(t));
  const best = (h: readonly Tile[]): number => Math.max(...h.map(rank));
  const turn: Seat = best(hands[0]) >= best(hands[1]) ? 0 : 1;
  return { hands, boneyard: set.slice(14), line: [], turn, passes: 0, winner: null, blocked: false };
}

function orient(line: readonly Tile[], tile: Tile, end: End): Tile {
  const e = ends(line);
  if (!e) return tile;
  if (end === 'left') return tile[1] === e.left ? tile : [tile[1], tile[0]];
  return tile[0] === e.right ? tile : [tile[1], tile[0]];
}

function other(seat: Seat): Seat {
  return seat === 0 ? 1 : 0;
}

/** Plays a move for the seat whose turn it is; throws on an illegal move (the UI only offers legal ones). */
export function play(state: DominoState, move: Move): DominoState {
  if (state.winner !== null) throw new Error('round is over');
  const seat = state.turn;
  const hand = state.hands[seat];
  const index = hand.findIndex((t) => sameTile(t, move.tile));
  if (index < 0 || !placements(state.line, move.tile).includes(move.end)) throw new Error('illegal move');
  const placed = orient(state.line, move.tile, move.end);
  const line = move.end === 'left' ? [placed, ...state.line] : [...state.line, placed];
  const nextHand = hand.filter((_, i) => i !== index);
  const hands: [readonly Tile[], readonly Tile[]] =
    seat === 0 ? [nextHand, state.hands[1]] : [state.hands[0], nextHand];
  const won = nextHand.length === 0;
  return { ...state, hands, line, turn: won ? seat : other(seat), passes: 0, winner: won ? seat : null };
}

/** The seat to move can't play: draw one tile, or pass when the boneyard is empty (which may block the round). */
export function drawOrPass(state: DominoState): DominoState {
  if (state.winner !== null) throw new Error('round is over');
  if (legalMoves(state, state.turn).length > 0) throw new Error('a move is available');
  const seat = state.turn;
  const top = state.boneyard[0];
  if (top) {
    const hand = [...state.hands[seat], top];
    const hands: [readonly Tile[], readonly Tile[]] = seat === 0 ? [hand, state.hands[1]] : [state.hands[0], hand];
    return { ...state, hands, boneyard: state.boneyard.slice(1) };
  }
  const passes = state.passes + 1;
  if (passes < 2) return { ...state, turn: other(seat), passes };
  const a = handPips(state.hands[0]);
  const b = handPips(state.hands[1]);
  // Blocked: the lighter hand wins; a tie goes to the host (seat 1, the teahouse elder).
  const winner: Seat = a < b ? 0 : 1;
  return { ...state, passes, winner, blocked: true };
}

/** Points for the winner: the loser's pips (blocked: the difference, at least 1). */
export function roundPoints(state: DominoState): number {
  if (state.winner === null) return 0;
  const loser = handPips(state.hands[other(state.winner)]);
  if (!state.blocked) return loser;
  return Math.max(1, loser - handPips(state.hands[state.winner]));
}

/**
 * The teahouse elder's move: a double if one fits, else the heaviest tile, preferring the end that leaves him a
 * number he still holds. Null when he must draw or pass.
 */
export function aiMove(state: DominoState, seat: Seat): Move | null {
  const moves = legalMoves(state, seat);
  if (moves.length === 0) return null;
  const hand = state.hands[seat];
  const score = (m: Move): number => {
    const placed = orient(state.line, m.tile, m.end);
    const open = m.end === 'left' ? placed[0] : placed[1];
    const keeps = hand.some((t) => !sameTile(t, m.tile) && (t[0] === open || t[1] === open)) ? 3 : 0;
    return pips(m.tile) + (m.tile[0] === m.tile[1] ? 6 : 0) + keeps;
  };
  let best = moves[0] as Move;
  for (const m of moves) if (score(m) > score(best)) best = m;
  return best;
}
