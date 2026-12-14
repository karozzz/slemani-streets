/** Default request timeout, milliseconds (the game passes the tuned value from `content/streaming`). */
export const DEFAULT_FETCH_TIMEOUT_MS = 20000;

/**
 * Fetches a binary city file. `.binz` / `.glbz` files are gzip-compressed by the pipeline and inflated here with the
 * browser's native DecompressionStream (meshopt + gzip is the intended combination for glTF).
 *
 * The request, including reading and inflating the body, is aborted after `timeoutMs`, so a hung connection rejects
 * and flows into the callers' retry / backoff / greybox-fallback path instead of holding a request slot forever.
 */
export async function fetchBinary(
  url: string,
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`${url}: no response after ${timeoutMs} ms`)), timeoutMs);
  // A caller's cancel (the chunk left the ring) aborts the download too, freeing the connection for wanted chunks.
  const cancel = (): void => controller.abort(signal?.reason);
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok || !res.body) throw new Error(`${url}: HTTP ${res.status}`);
    if (!url.split('?')[0]?.endsWith('z')) return await res.arrayBuffer();
    const inflated = res.body.pipeThrough(new DecompressionStream('gzip'));
    return await new Response(inflated).arrayBuffer();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}
