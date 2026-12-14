/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Public contact address shown in the Privacy Policy and Terms (optional). */
  readonly VITE_CONTACT_EMAIL?: string;
  /** Base URL of the city data (the Cloudflare Worker in production, ADR-039); defaults to /city. */
  readonly VITE_CITY_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
