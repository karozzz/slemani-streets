import { describe, expect, it } from 'vitest';
import {
  aiMove,
  deal,
  drawOrPass,
  ends,
  fullSet,
  handPips,
  legalMoves,
  placements,
  play,
  roundPoints,
  type DominoState,
  type Tile,
} from '../../src/game/features/dominoes';

function key(t: Tile): string {
  return t[0] <= t[1] ? `${t[0]}${t[1]}` : `${t[1]}${t[0]}`;
}

function allTiles(s: DominoState): string[] {
  return [...s.hands[0], ...s.hands[1], ...s.boneyard, ...s.line].map(key).sort();
}

function connected(line: readonly Tile[]): boolean {
  for (let i = 1; i < line.length; i++) if (line[i - 1]?.[1] !== line[i]?.[0]) return false;
  return true;
}

/** Both seats played by the AI until the round ends. */
function playOut(seed: number): { state: DominoState; turns: number } {
  let s = deal(seed);
  let turns = 0;
  const start = allTiles(s);
  while (s.winner === null && turns < 500) {
    const m = aiMove(s, s.turn);
    s = m ? play(s, m) : drawOrPass(s);
    expect(allTiles(s)).toEqual(start);
    expect(connected(s.line)).toBe(true);
    turns++;
  }
  return { state: s, turns };
}

describe('dominoes rules', () => {
  it('has 28 distinct tiles and deals 7 + 7 + 14', () => {
    expect(new Set(fullSet().map(key)).size).toBe(28);
    const s = deal(1);
    expect([s.hands[0].length, s.hands[1].length, s.boneyard.length, s.line.length]).toEqual([7, 7, 14, 0]);
  });

  it('is deterministic per seed', () => {
    expect(deal(42)).toEqual(deal(42));
    expect(deal(42)).not.toEqual(deal(43));
  });

  it('places tiles only on matching ends and orients them', () => {
    const base: DominoState = {
      ...deal(3),
      line: [[2, 5]],
      turn: 0,
      hands: [
        [
          [5, 1],
          [3, 2],
          [4, 4],
        ],
        [],
      ],
    };
    expect(placements(base.line, [5, 1])).toEqual(['right']);
    expect(placements(base.line, [3, 2])).toEqual(['left']);
    expect(placements(base.line, [4, 4])).toEqual([]);
    const after = play(base, { tile: [5, 1], end: 'right' });
    expect(after.line).toEqual([
      [2, 5],
      [5, 1],
    ]);
    expect(ends(after.line)).toEqual({ left: 2, right: 1 });
    expect(after.turn).toBe(1);
    expect(() => play(after, { tile: [4, 4], end: 'left' })).toThrow();
  });

  it('a lone double offers one placement, not two identical ones', () => {
    expect(placements([[6, 6]], [6, 2])).toEqual(['left']);
  });

  it('draws when stuck, refuses to draw when a move exists', () => {
    const s: DominoState = {
      ...deal(5),
      line: [[6, 6]],
      turn: 0,
      hands: [[[1, 2]], [[0, 0]]],
      boneyard: [[6, 3]],
      passes: 0,
    };
    const drawn = drawOrPass(s);
    expect(drawn.hands[0]).toHaveLength(2);
    expect(legalMoves(drawn, 0)).toHaveLength(1);
    expect(() => drawOrPass(drawn)).toThrow();
  });

  it('a blocked round goes to the lighter hand and scores the difference', () => {
    const s: DominoState = {
      hands: [[[1, 2]], [[3, 4]]],
      boneyard: [],
      line: [[6, 6]],
      turn: 0,
      passes: 0,
      winner: null,
      blocked: false,
    };
    const end = drawOrPass(drawOrPass(s));
    expect(end).toMatchObject({ winner: 0, blocked: true });
    expect(roundPoints(end)).toBe(4);
  });

  it('every simulated round ends with a winner, conserving tiles', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const { state } = playOut(seed);
      expect(state.winner).not.toBeNull();
      if (!state.blocked) expect(state.hands[state.winner ?? 0]).toHaveLength(0);
      expect(roundPoints(state)).toBeGreaterThanOrEqual(state.blocked ? 1 : 0);
    }
  });

  it('the AI prefers a fitting double', () => {
    const s: DominoState = {
      ...deal(9),
      line: [[3, 5]],
      turn: 1,
      hands: [
        [],
        [
          [5, 6],
          [5, 5],
        ],
      ],
    };
    expect(aiMove(s, 1)?.tile).toEqual([5, 5]);
    expect(
      handPips([
        [5, 6],
        [5, 5],
      ]),
    ).toBe(21);
  });
});
