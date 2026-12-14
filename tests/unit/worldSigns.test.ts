import { describe, expect, it } from 'vitest';
import { ADS, TRADES, WORLD_SIGNS, type Trade } from '../../src/content/worldSigns';
import { mulberry32 } from '../../src/game/world/dressingPlacement';
import { Matrix4, Vector3 } from 'three/webgpu';
import { FOOD_TUNING } from '../../src/content/food';
import { CROWD_MOTION } from '../../src/content/pedestrians';
import { plateFor, plateMatrix } from '../../src/game/world/TrafficPlates';
import {
  ATLAS_GUTTER_PX,
  SIGN_LAYOUT,
  atlasBytes,
  atlasItems,
  forceSigns,
  signHours,
  signOpen,
  layoutAtlas,
  pickTrade,
  plateNumber,
  signGeometry,
  tradeItem,
  uvRect,
} from '../../src/game/world/worldSigns';
import ar from '../../src/content/worldSignStrings/ar.json';
import ckb from '../../src/content/worldSignStrings/ckb.json';
import en from '../../src/content/worldSignStrings/en.json';

describe('world sign atlas layout', () => {
  it('packs every item inside the grid with no overlaps', () => {
    const items = atlasItems();
    const { cols, rows, rects } = SIGN_LAYOUT;
    expect(rects.size).toBe(items.length);
    const taken = new Set<string>();
    for (const r of rects.values()) {
      expect(r.col + r.cols).toBeLessThanOrEqual(cols);
      expect(r.row + r.rows).toBeLessThanOrEqual(rows);
      for (let c = r.col; c < r.col + r.cols; c++)
        for (let k = r.row; k < r.row + r.rows; k++) {
          expect(taken.has(`${c}:${k}`)).toBe(false);
          taken.add(`${c}:${k}`);
        }
    }
    // Billboards and plates at half the shop signs' pixel density keep the whole atlas under 4 MB.
    expect(atlasBytes().base).toBeLessThanOrEqual(4 * 1024 * 1024);
  });

  it('starts a new shelf when an item does not fit and rejects bad items', () => {
    const l = layoutAtlas(
      [
        { id: 'a', cols: 3, rows: 1 },
        { id: 'b', cols: 2, rows: 2 },
      ],
      4,
    );
    expect(l.rects.get('b')).toEqual({ col: 0, row: 1, cols: 2, rows: 2 });
    expect(l.rows).toBe(3);
    expect(() => layoutAtlas([{ id: 'x', cols: 5, rows: 1 }], 4)).toThrow();
    expect(() =>
      layoutAtlas(
        [
          { id: 'x', cols: 1, rows: 1 },
          { id: 'x', cols: 1, rows: 1 },
        ],
        4,
      ),
    ).toThrow();
  });

  it('maps an item to a UV rectangle inside the texture, top rows at high v', () => {
    const [u0, v0, u1, v1] = uvRect(SIGN_LAYOUT, 'ad:tea');
    // Inset by the gutter: 2 texels in from each edge of the region.
    const gu = ATLAS_GUTTER_PX / (SIGN_LAYOUT.cols * WORLD_SIGNS.atlas.cellPx[0]);
    const gv = ATLAS_GUTTER_PX / (SIGN_LAYOUT.rows * WORLD_SIGNS.atlas.cellPx[1]);
    expect(u0).toBeCloseTo(gu);
    expect(u1).toBeCloseTo(WORLD_SIGNS.atlas.billboardCells[0] / SIGN_LAYOUT.cols - gu);
    expect(v1).toBeCloseTo(1 - gv);
    expect(v0).toBeCloseTo(1 - WORLD_SIGNS.atlas.billboardCells[1] / SIGN_LAYOUT.rows + gv);
    const g = signGeometry(
      [{ x: 5, y: 3, z: 5, nx: 0, nz: 1, halfW: 1, halfH: 0.25, item: tradeItem('bakery', 0) }],
      0,
      0,
    );
    const uv = g?.getAttribute('uv');
    expect(uv?.count).toBe(4);
    for (let i = 0; i < (uv?.count ?? 0); i++) {
      expect(uv?.getX(i)).toBeGreaterThanOrEqual(0);
      expect(uv?.getY(i)).toBeLessThanOrEqual(1);
    }
  });
});

describe('trade picking', () => {
  it('never repeats a trade on a block until every trade has been shown', () => {
    const rnd = mulberry32(42);
    const used = new Set<Trade>();
    const first = Array.from({ length: TRADES.length }, () => pickTrade(rnd, WORLD_SIGNS.trades, used));
    expect(new Set(first).size).toBe(TRADES.length);
    pickTrade(rnd, WORLD_SIGNS.trades, used);
    expect(used.size).toBe(1);
  });

  it('follows the weights', () => {
    const rnd = mulberry32(7);
    const heavy = { ...WORLD_SIGNS.trades, pharmacy: 1000 };
    let pharmacy = 0;
    for (let i = 0; i < 200; i++) if (pickTrade(rnd, heavy, new Set()) === 'pharmacy') pharmacy++;
    expect(pharmacy).toBeGreaterThan(190);
  });
});

describe('plates and strings', () => {
  it('gives each plate a stable fictional number', () => {
    expect(plateNumber(3)).toBe(plateNumber(3));
    expect(plateNumber(3)).toMatch(/^\d{2} \d{5}$/);
  });

  it('has every trade, ad and the plate region word in all three languages', () => {
    for (const lng of [ckb, en, ar]) {
      for (const t of TRADES) expect(lng.worldSigns.trade[t]).toBeTruthy();
      for (const a of ADS) expect(lng.worldSigns.ad[a]).toBeTruthy();
      expect(lng.worldSigns.plateRegion).toBeTruthy();
    }
  });
});

describe('traffic plate batch', () => {
  // The crowd shader's pose (CrowdMaterial): scale, then pitch about X, then yaw about Y, then translate.
  function shaderPose(p: Vector3, x: number, y: number, z: number, yaw: number, pitch: number): Vector3 {
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const py = p.y * cp - p.z * sp;
    const pz = p.y * sp + p.z * cp;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    return new Vector3(p.x * cy + pz * sy + x, py + y, -p.x * sy + pz * cy + z);
  }

  it('puts the front and rear plates where the car body draws them', () => {
    const [x, y, z, yaw, pitch, plateY, len] = [12, 3, -40, 0.7, 0.08, 0.35, 4.6];
    const m = plateMatrix(new Matrix4(), x, y, z, yaw, pitch, 1, plateY, len);
    for (const [local, body] of [
      [new Vector3(0.2, 0.05, -0.5), new Vector3(0.2, plateY + 0.05, -len / 2)],
      [new Vector3(-0.2, -0.05, 0.5), new Vector3(-0.2, plateY - 0.05, len / 2)],
    ] as const) {
      const got = local.clone().applyMatrix4(m);
      const want = shaderPose(body, x, y, z, yaw, pitch);
      expect(got.distanceTo(want)).toBeLessThan(1e-6);
    }
  });

  it('keeps a car on one plate and spreads cars over all plates', () => {
    expect(plateFor(123456, 12)).toBe(plateFor(123456, 12));
    const seen = new Set(Array.from({ length: 400 }, (_, i) => plateFor(i * 9973, 12)));
    expect(seen.size).toBe(12);
  });
});

describe('sign lighting by opening hours', () => {
  it('lights shop signs only in shop hours, food signs across midnight, billboards always', () => {
    const [from, to] = CROWD_MOTION.shopHours;
    const shop = signHours(tradeItem('pharmacy', 1));
    expect(shop).toEqual([from, to]);
    expect(signOpen(shop, from)).toBe(true);
    expect(signOpen(shop, to)).toBe(false);
    expect(signOpen(shop, 23)).toBe(false);
    const food = signHours(tradeItem('teahouse', 0));
    expect(food).toEqual([FOOD_TUNING.opensAt, FOOD_TUNING.closedFrom]);
    expect(signOpen(food, 23.5)).toBe(true);
    expect(signOpen(food, (FOOD_TUNING.closedFrom + FOOD_TUNING.opensAt) / 2)).toBe(false);
    expect(signOpen(signHours('ad:tea'), 3)).toBe(true);
    const g = signGeometry(
      [{ x: 0, y: 3, z: 0, nx: 0, nz: 1, halfW: 1, halfH: 0.25, item: tradeItem('bakery', 0) }],
      0,
      0,
    );
    expect(g?.getAttribute('signHours').getX(0)).toBe(FOOD_TUNING.opensAt);
  });
});

describe('forced shop signs', () => {
  const spot = (x: number, z: number) => ({ x, y: 4, z, nx: 0, nz: 1, halfW: 1, halfH: 0.25, item: '' });
  it('replaces the nearest bay sign or adds one, only in the shop chunk and within reach', () => {
    const signs = [{ ...spot(10, 10), item: tradeItem('shop', 2) }];
    const bays = [
      { sign: spot(10, 10), at: 0 },
      { sign: spot(30, 10), at: -1 },
    ];
    forceSigns(signs, bays, [{ x: 12, z: 11, trade: 'barber' }], 0, 0, 100, 40);
    expect(signs).toHaveLength(1);
    expect(signs[0]?.item).toBe(tradeItem('barber', 0));
    forceSigns(signs, bays, [{ x: 29, z: 12, trade: 'tailor' }], 0, 0, 100, 40);
    expect(signs[1]?.item).toBe(tradeItem('tailor', 0));
    forceSigns(signs, bays, [{ x: 150, z: 10, trade: 'tailor' }], 0, 0, 100, 40);
    forceSigns(signs, bays, [{ x: 90, z: 90, trade: 'tailor' }], 0, 0, 100, 40);
    expect(signs).toHaveLength(2);
  });
});
