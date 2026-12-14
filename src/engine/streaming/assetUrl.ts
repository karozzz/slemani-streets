/** Content hash of every file under `public/models` and `public/textures`, injected by vite.config.ts at build. */
declare const __ASSET_HASHES__: Readonly<Record<string, string>>;

/** Whether `path` names a file under public/models or public/textures (for optional parts that may not exist). */
export function hasAsset(path: string): boolean {
  return __ASSET_HASHES__[path] !== undefined;
}

/**
 * URL for a `/models` or `/textures` file with its content hash as `?v=`. The files are not name-hashed, so the query
 * makes them cacheable as `immutable` (vercel.json): unchanged files are never revalidated, a changed one is a new URL.
 * Every fetch of those folders goes through here (tests/unit/assetUrl.test.ts enforces it).
 */
export function assetUrl(path: string): string {
  const hash = __ASSET_HASHES__[path];
  if (hash === undefined) throw new Error(`assetUrl: ${path} is not under public/models or public/textures`);
  return `${path}?v=${hash}`;
}
