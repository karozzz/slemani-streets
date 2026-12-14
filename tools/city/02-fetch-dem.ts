import { mkdir, writeFile, access } from 'node:fs/promises';
import { DEM_URL, PATHS } from './00-config.ts';

/** Step 02 — download the Copernicus GLO-30 tile covering N35 E045 (AWS open data, no account). */
export const DEM_FILE = `${PATHS.dem}/N35_E045.tif`;

export async function fetchDem(log: (m: string) => void): Promise<void> {
  await mkdir(PATHS.dem, { recursive: true });
  try {
    await access(DEM_FILE);
    log('02 dem: cached');
    return;
  } catch {
    log(`02 dem: downloading ${DEM_URL}`);
  }
  const res = await fetch(DEM_URL);
  if (!res.ok) throw new Error(`DEM download failed: HTTP ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  await writeFile(DEM_FILE, buf);
  log(`02 dem: ${(buf.byteLength / 1e6).toFixed(1)} MB`);
}
