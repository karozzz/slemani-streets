import { MAP_STYLE, ROUTE } from '../../content/map';
import { carFreeMap } from './carFreeMap';
import { decodeMap, type CityMap } from '../../engine/streaming/MapFormat';
import { fetchBinary } from '../../engine/streaming/fetchBinary';
import { paintBase } from './drawMap';
import { RoadIndex } from './RoadIndex';
import { buildRouteGraph, type RouteGraph } from './RouteGraph';

export interface LoadedMap {
  readonly map: CityMap;
  /** Whole-city base image, one pixel per raster cell. */
  readonly image: CanvasImageSource;
  readonly roads: RoadIndex;
  /** GPS road graph: built in the map worker, or in an idle callback after a main-thread load. */
  readonly routeGraph: Promise<RouteGraph>;
}

type WorkerReply =
  { ok: true; map: CityMap; pixels: Uint8ClampedArray<ArrayBuffer>; graph: RouteGraph } | { ok: false; error: string };

interface Loaded {
  map: CityMap;
  image: CanvasImageSource;
  graph: RouteGraph | null;
}

/** Builds the route graph when the main thread is idle (~100 ms on the full city, never inside a frame callback). */
function graphWhenIdle(map: CityMap): Promise<RouteGraph> {
  return new Promise((resolve) => {
    const run = (): void => resolve(buildRouteGraph(map, ROUTE.classCost, ROUTE.snapM));
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 5000 });
    else setTimeout(run, 0);
  });
}

let pending: Promise<LoadedMap> | null = null;

/** A worker that hasn't answered by then (stuck fetch, unsupported module worker) falls back to the main thread. */
const WORKER_TIMEOUT_MS = 20_000;
/** Waits before the 2nd and 3rd attempt of a failed load (flaky mobile network). */
const RETRY_DELAYS_MS = [1500, 4000];

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function viaWorker(url: string): Promise<Loaded> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./mapWorker.ts', import.meta.url), { type: 'module' });
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new Error('map worker timed out'));
    }, WORKER_TIMEOUT_MS);
    worker.onmessage = (e: MessageEvent<WorkerReply>) => {
      clearTimeout(timer);
      worker.terminate();
      const reply = e.data;
      if (!reply.ok) {
        reject(new Error(reply.error));
        return;
      }
      createImageBitmap(new ImageData(reply.pixels, reply.map.width, reply.map.height))
        .then((image) => resolve({ map: reply.map, image, graph: reply.graph }))
        .catch(reject);
    };
    worker.onerror = (e) => {
      clearTimeout(timer);
      worker.terminate();
      reject(new Error(e.message || 'map worker failed'));
    };
    worker.postMessage({ url: new URL(url, location.href).href });
  });
}

async function onMainThread(url: string): Promise<Loaded> {
  const map = carFreeMap(decodeMap(await fetchBinary(url)));
  const canvas = document.createElement('canvas');
  canvas.width = map.width;
  canvas.height = map.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d context');
  paintBase(ctx, map, MAP_STYLE);
  return { map, image: canvas, graph: null };
}

async function loadOnce(url: string): Promise<Loaded> {
  const canWorker = typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined';
  return canWorker ? viaWorker(url).catch(() => onMainThread(url)) : onMainThread(url);
}

/**
 * Loads the city map once (worker + OffscreenCanvas when available, main thread otherwise), retrying a failed
 * download twice. After a final failure the next call starts over.
 */
export function loadCityMap(url: string): Promise<LoadedMap> {
  pending ??= (async () => {
    let lastError: unknown = null;
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
      if (attempt > 0) await wait(RETRY_DELAYS_MS[attempt - 1] ?? 0);
      try {
        const { map, image, graph } = await loadOnce(url);
        return {
          map,
          image,
          roads: new RoadIndex(map),
          routeGraph: graph ? Promise.resolve(graph) : graphWhenIdle(map),
        };
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('map failed to load');
  })();
  pending.catch(() => (pending = null));
  return pending;
}
