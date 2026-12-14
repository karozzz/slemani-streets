/**
 * Builds the voice generation plan: every dialogue line of every mission, the voice that speaks it and the hash of
 * (model, spoken text, voice settings). `tools/voice/generate.py` reads the plan and renders what changed.
 *
 *   tsx tools/voice/plan.ts [--out tools/voice/.plan.json]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MISSIONS } from '../../src/content/missions';
import { VOICES, VOICE_MODEL } from '../../src/content/voices';
import { PIPELINE_VERSION, planEntries } from '../../src/engine/audio/voiceLines';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT_DIR = 'public/voice/ckb';

function flatten(node: unknown, prefix: string, out: Map<string, string>): void {
  if (typeof node === 'string') {
    out.set(prefix, node);
    return;
  }
  if (node === null || typeof node !== 'object') return;
  for (const [k, v] of Object.entries(node)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
}

function outPath(argv: readonly string[]): string {
  const i = argv.indexOf('--out');
  const given = i >= 0 ? argv[i + 1] : undefined;
  return resolve(ROOT, given ?? 'tools/voice/.plan.json');
}

async function main(): Promise<void> {
  const texts = new Map<string, string>();
  flatten(JSON.parse(readFileSync(resolve(ROOT, 'public/locales/ckb/common.json'), 'utf8')), '', texts);
  const plan = await planEntries(MISSIONS, {
    model: VOICE_MODEL.id,
    voices: VOICES,
    playerVoices: ['player_m', 'player_f'],
    getText: (key) => texts.get(key),
  });
  if (plan.missing.length || plan.unvoiced.length) {
    for (const key of plan.missing) console.error(`missing ckb text: ${key}`);
    for (const id of plan.unvoiced) console.error(`speaker without a voice: ${id}`);
    process.exitCode = 1;
    return;
  }
  if (plan.needsOverride.length) {
    console.warn(
      `warning: ${plan.needsOverride.length} line(s) have a name glued to letters and no voice override; they stay unvoiced (browser fallback). Add ckb "voice.<key>" strings for:`,
    );
    for (const key of plan.needsOverride) console.warn(`  needs override: ${key}`);
  }
  const file = outPath(process.argv.slice(2));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    `${JSON.stringify(
      {
        model: VOICE_MODEL.id,
        lang: VOICE_MODEL.lang,
        pipelineVersion: PIPELINE_VERSION,
        outDir: OUT_DIR,
        entries: plan.entries,
      },
      null,
      2,
    )}\n`,
  );
  const chars = plan.entries.reduce((n, e) => n + [...e.text].length, 0);
  console.log(`voice plan: ${plan.entries.length} entries, ${chars} characters, 0 skipped keys -> ${file}`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
