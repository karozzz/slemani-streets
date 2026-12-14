import { createHandlers, type DepsProvider, type RouteName } from './handlers.js';
import { requestUrl, sendJson, type Handler } from './http.js';

/** Dispatches `/api/<route>` to the same handlers the Vercel files export (used by the local harness and tests). */
export function createRouter(provider: DepsProvider): Handler {
  const handlers = createHandlers(provider);
  return async (req, res) => {
    const name = requestUrl(req)
      .pathname.replace(/^\/api\//, '')
      .replace(/\/$/, '');
    if (Object.hasOwn(handlers, name)) {
      await handlers[name as RouteName](req, res);
      return;
    }
    sendJson(res, 404, { error: 'not_found' });
  };
}
