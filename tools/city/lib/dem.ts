import { fromFile } from 'geotiff';

/** A window of a lat/lon elevation raster with bilinear sampling. */
export class DemWindow {
  constructor(
    readonly west: number,
    readonly north: number,
    readonly resLon: number,
    readonly resLat: number,
    readonly width: number,
    readonly height: number,
    readonly data: Float32Array,
  ) {}

  private at(c: number, r: number): number {
    const cc = Math.max(0, Math.min(this.width - 1, c));
    const rr = Math.max(0, Math.min(this.height - 1, r));
    return this.data[rr * this.width + cc] ?? 0;
  }

  /** Bilinear sample at lat/lon; pixel values are treated as pixel-centre samples. */
  sample(lat: number, lon: number): number {
    const fc = (lon - this.west) / this.resLon - 0.5;
    const fr = (this.north - lat) / this.resLat - 0.5;
    const c0 = Math.floor(fc);
    const r0 = Math.floor(fr);
    const tx = fc - c0;
    const tz = fr - r0;
    const a = this.at(c0, r0);
    const b = this.at(c0 + 1, r0);
    const c = this.at(c0, r0 + 1);
    const d = this.at(c0 + 1, r0 + 1);
    return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
  }

  /** Separable square min/max filter of radius r (pixels). */
  private filtered(r: number, pick: (a: number, b: number) => number): DemWindow {
    const w = this.width;
    const h = this.height;
    const tmp = new Float32Array(w * h);
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let v = this.data[y * w + x] ?? 0;
        for (let k = -r; k <= r; k++) v = pick(v, this.data[y * w + Math.max(0, Math.min(w - 1, x + k))] ?? v);
        tmp[y * w + x] = v;
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let v = tmp[y * w + x] ?? 0;
        for (let k = -r; k <= r; k++) v = pick(v, tmp[Math.max(0, Math.min(h - 1, y + k)) * w + x] ?? v);
        out[y * w + x] = v;
      }
    }
    return new DemWindow(this.west, this.north, this.resLon, this.resLat, w, h, out);
  }

  private boxBlur(r: number): DemWindow {
    const w = this.width;
    const h = this.height;
    const tmp = new Float32Array(w * h);
    const out = new Float32Array(w * h);
    const n = 2 * r + 1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) s += this.data[y * w + Math.max(0, Math.min(w - 1, x + k))] ?? 0;
        tmp[y * w + x] = s / n;
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) s += tmp[Math.max(0, Math.min(h - 1, y + k)) * w + x] ?? 0;
        out[y * w + x] = s / n;
      }
    }
    return new DemWindow(this.west, this.north, this.resLon, this.resLat, w, h, out);
  }

  /**
   * Bare-ground estimate from a surface model: morphological opening (min then max filter)
   * removes rooftops/trees narrower than the window while keeping hills; then a light blur.
   */
  groundEstimate(openRadius: number, blurRadius: number): DemWindow {
    return this.filtered(openRadius, Math.min).filtered(openRadius, Math.max).boxBlur(blurRadius);
  }
}

export async function loadDemWindow(
  file: string,
  bbox: { minLat: number; minLon: number; maxLat: number; maxLon: number },
): Promise<DemWindow> {
  const tiff = await fromFile(file);
  const image = await tiff.getImage();
  const [west, north] = image.getOrigin();
  const [resLon, resLatNeg] = image.getResolution();
  if (west === undefined || north === undefined || resLon === undefined || resLatNeg === undefined) {
    throw new Error('DEM: missing georeferencing');
  }
  const resLat = Math.abs(resLatNeg);
  const W = image.getWidth();
  const H = image.getHeight();
  const c0 = Math.max(0, Math.floor((bbox.minLon - west) / resLon) - 2);
  const c1 = Math.min(W, Math.ceil((bbox.maxLon - west) / resLon) + 2);
  const r0 = Math.max(0, Math.floor((north - bbox.maxLat) / resLat) - 2);
  const r1 = Math.min(H, Math.ceil((north - bbox.minLat) / resLat) + 2);
  const rasters = await image.readRasters({ window: [c0, r0, c1, r1], samples: [0] });
  const band = rasters[0];
  if (!band || typeof band === 'number') throw new Error('DEM: no raster band');
  const data = Float32Array.from(band as ArrayLike<number>);
  return new DemWindow(west + c0 * resLon, north - r0 * resLat, resLon, resLat, c1 - c0, r1 - r0, data);
}
