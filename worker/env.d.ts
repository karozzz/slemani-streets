/** Bindings and vars from wrangler.jsonc; secrets are set with `wrangler secret put`. */
declare namespace Cloudflare {
  interface Env {
    readonly DB: D1Database;
    readonly APP_ORIGIN: string;
    readonly GOOGLE_CLIENT_ID: string;
    readonly GOOGLE_CLIENT_SECRET: string;
    readonly SESSION_SECRET: string;
  }
}
