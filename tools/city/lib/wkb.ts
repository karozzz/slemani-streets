/** Minimal WKB → GeoJSON-like geometry decoder (2D; Z/M ordinates are skipped). */
export type Position = [number, number];
export type Geometry =
  | { type: 'Point'; coordinates: Position }
  | { type: 'LineString'; coordinates: Position[] }
  | { type: 'Polygon'; coordinates: Position[][] }
  | { type: 'MultiPoint'; coordinates: Position[] }
  | { type: 'MultiLineString'; coordinates: Position[][] }
  | { type: 'MultiPolygon'; coordinates: Position[][][] };

export function decodeWkb(bytes: Uint8Array): Geometry {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 0;

  function readGeom(): Geometry {
    const little = view.getUint8(off) === 1;
    off += 1;
    const rawType = view.getUint32(off, little);
    off += 4;
    const iso = rawType % 1000;
    const isoDims = Math.floor(rawType / 1000);
    const ewkbZ = (rawType & 0x80000000) !== 0;
    const ewkbM = (rawType & 0x40000000) !== 0;
    const ewkbSrid = (rawType & 0x20000000) !== 0;
    const type = rawType > 0xffff ? rawType & 0xff : iso;
    let dims = 2;
    if (rawType > 0xffff) dims = 2 + (ewkbZ ? 1 : 0) + (ewkbM ? 1 : 0);
    else if (isoDims === 1 || isoDims === 2) dims = 3;
    else if (isoDims === 3) dims = 4;
    if (ewkbSrid && rawType > 0xffff) off += 4;

    const u32 = (): number => {
      const v = view.getUint32(off, little);
      off += 4;
      return v;
    };
    const pt = (): Position => {
      const x = view.getFloat64(off, little);
      const y = view.getFloat64(off + 8, little);
      off += dims * 8;
      return [x, y];
    };
    const pts = (): Position[] => {
      const n = u32();
      const out: Position[] = new Array<Position>(n);
      for (let i = 0; i < n; i++) out[i] = pt();
      return out;
    };
    const rings = (): Position[][] => {
      const n = u32();
      const out: Position[][] = [];
      for (let i = 0; i < n; i++) out.push(pts());
      return out;
    };

    switch (type) {
      case 1:
        return { type: 'Point', coordinates: pt() };
      case 2:
        return { type: 'LineString', coordinates: pts() };
      case 3:
        return { type: 'Polygon', coordinates: rings() };
      case 4: {
        const n = u32();
        const out: Position[] = [];
        for (let i = 0; i < n; i++) {
          const g = readGeom();
          if (g.type === 'Point') out.push(g.coordinates);
        }
        return { type: 'MultiPoint', coordinates: out };
      }
      case 5: {
        const n = u32();
        const out: Position[][] = [];
        for (let i = 0; i < n; i++) {
          const g = readGeom();
          if (g.type === 'LineString') out.push(g.coordinates);
        }
        return { type: 'MultiLineString', coordinates: out };
      }
      case 6: {
        const n = u32();
        const out: Position[][][] = [];
        for (let i = 0; i < n; i++) {
          const g = readGeom();
          if (g.type === 'Polygon') out.push(g.coordinates);
        }
        return { type: 'MultiPolygon', coordinates: out };
      }
      default:
        throw new Error(`WKB: unsupported geometry type ${rawType}`);
    }
  }

  return readGeom();
}
