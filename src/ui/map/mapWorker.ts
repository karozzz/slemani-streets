import { MAP_STYLE, ROUTE } from '../../content/map';
import { carFreeMap } from './carFreeMap';
import { decodeMap } from '../../engine/streaming/MapFormat';
import { fetchBinary } from '../../engine/streaming/fetchBinary';
import { paintBase } from './drawMap';
import { buildRouteGraph, routeGraphBuffers } from './RouteGraph';

/**
 * Off-main-thread map preparation: fetch, inflate, decode, paint the whole-city base image (RGBA pixels) and build
 * the GPS road graph (~100 ms that would otherwise hitch a frame).
 */
self.onmessage = async (e: MessageEvent<{ url: string }>) => {
  try {
    const map = carFreeMap(decodeMap(await fetchBinary(e.data.url)));
    const canvas = new OffscreenCanvas(map.width, map.height);
    // CPU-backed canvas: the pixels go back as a plain buffer (a GPU ImageBitmap made here can go blank once the
    // worker exits).
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('no 2d context in worker');
    paintBase(ctx, map, MAP_STYLE);
    const pixels = ctx.getImageData(0, 0, map.width, map.height).data;
    const graph = buildRouteGraph(map, ROUTE.classCost, ROUTE.snapM);
    self.postMessage(
      { ok: true, map, pixels, graph },
      { transfer: [pixels.buffer, map.raster.buffer, map.points.buffer, ...routeGraphBuffers(graph)] },
    );
  } catch (err) {
    self.postMessage({ ok: false, error: String(err) });
  }
};
