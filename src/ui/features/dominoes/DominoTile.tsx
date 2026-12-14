import type { Tile } from '../../../game/features/dominoes';

/** Pip positions on a 3 × 3 grid for 0–6. */
const PIPS: Readonly<Record<number, ReadonlyArray<readonly [number, number]>>> = {
  0: [],
  1: [[1, 1]],
  2: [
    [0, 0],
    [2, 2],
  ],
  3: [
    [0, 0],
    [1, 1],
    [2, 2],
  ],
  4: [
    [0, 0],
    [2, 0],
    [0, 2],
    [2, 2],
  ],
  5: [
    [0, 0],
    [2, 0],
    [1, 1],
    [0, 2],
    [2, 2],
  ],
  6: [
    [0, 0],
    [0, 1],
    [0, 2],
    [2, 0],
    [2, 1],
    [2, 2],
  ],
};

function Half({ n, x }: { n: number; x: number }) {
  return (
    <>
      {(PIPS[n] ?? []).map(([cx, cy], i) => (
        <circle key={i} cx={x + 6 + cx * 9} cy={6 + cy * 9} r={2.6} />
      ))}
    </>
  );
}

/** A domino drawn in SVG (horizontal: 60 × 30, or vertical for doubles in the line). Always LTR inside. */
export function DominoTile({ tile, vertical = false }: { tile: Tile; vertical?: boolean }) {
  const w = vertical ? 30 : 60;
  const h = vertical ? 60 : 30;
  return (
    <svg className="domino" width={w} height={h} viewBox={vertical ? '0 0 30 60' : '0 0 60 30'} aria-hidden="true">
      <g transform={vertical ? 'rotate(90 15 15)' : undefined}>
        <rect x={0.5} y={0.5} width={59} height={29} rx={5} className="domino-face" />
        <line x1={30} y1={4} x2={30} y2={26} className="domino-bar" />
        <g className="domino-pips">
          <Half n={tile[0]} x={0} />
          <Half n={tile[1]} x={30} />
        </g>
      </g>
    </svg>
  );
}
