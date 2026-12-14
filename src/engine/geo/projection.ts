/**
 * Local tangent-plane projection (ADR-010).
 * Equirectangular approximation around an origin: +X east, +Z south, metres.
 * Error ≤ 0.1 % within ~10 km of the origin, which covers every playable slice.
 */
export const EARTH_RADIUS_M = 6378137;
const DEG = Math.PI / 180;

export interface GeoOrigin {
  readonly lat: number;
  readonly lon: number;
}

export interface LocalPoint {
  readonly x: number;
  readonly z: number;
}

export interface LatLon {
  readonly lat: number;
  readonly lon: number;
}

export function makeProjection(origin: GeoOrigin) {
  const kx = Math.cos(origin.lat * DEG) * EARTH_RADIUS_M * DEG;
  const kz = EARTH_RADIUS_M * DEG;
  return {
    origin,
    toLocal(lat: number, lon: number): LocalPoint {
      return { x: (lon - origin.lon) * kx, z: (origin.lat - lat) * kz };
    },
    toGeo(x: number, z: number): LatLon {
      return { lat: origin.lat - z / kz, lon: origin.lon + x / kx };
    },
  };
}

export type Projection = ReturnType<typeof makeProjection>;

/** Great-circle distance in metres (haversine), used to check projection error. */
export function haversineM(a: LatLon, b: LatLon): number {
  const dLat = (b.lat - a.lat) * DEG;
  const dLon = (b.lon - a.lon) * DEG;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}
