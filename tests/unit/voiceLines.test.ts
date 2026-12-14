import { describe, expect, it } from 'vitest';
import { CAST, GIVERS, MISSIONS } from '../../src/content/missions';
import { VOICES, VOICE_MODEL, VOICE_PLAYBACK, VoiceSchema, voiceIdFor } from '../../src/content/voices';
import {
  ManifestSchema,
  PIPELINE_VERSION,
  hashInput,
  lookupClip,
  missionPrefix,
  planEntries,
  spokenText,
  voiceTemplate,
  hasGluedPlaceholder,
  voiceHash,
} from '../../src/engine/audio/voiceLines';
import type { Manifest } from '../../src/engine/audio/voiceLines';

describe('spokenText', () => {
  it('leaves a plain line alone', () => {
    expect(spokenText('  بەخێربێیت  ')).toBe('بەخێربێیت');
  });

  it('removes the name and the punctuation around it', () => {
    expect(spokenText('{{name}}! ئەوە تۆیت؟')).toBe('ئەوە تۆیت؟');
    expect(spokenText('هەواڵی خراپ، {{name}}. کۆکەرەوەکان هاتوون.')).toBe('هەواڵی خراپ. کۆکەرەوەکان هاتوون.');
    expect(spokenText('ئەی {{name}}، وەرە')).toBe('ئەی، وەرە');
  });

  it('drops a suffix glued to the name', () => {
    expect(spokenText('ئەمە {{name}}ی بەناوبانگە')).toBe('ئەمە بەناوبانگە');
  });

  it('drops the comma and dash a removed name leaves behind', () => {
    expect(spokenText('ڕایکرد؟ هممم. وەرە خوارەوە، {{name}} — مام ڕەحیم هەواڵی هەیە.')).toBe(
      'ڕایکرد؟ هممم. وەرە خوارەوە مام ڕەحیم هەواڵی هەیە.',
    );
    expect(spokenText('وەرە، — دوو')).toBe('وەرە، — دوو');
  });

  it('collapses doubled commas and whitespace', () => {
    expect(spokenText('یەک،  {{name}}، دوو')).toBe('یەک، دوو');
    expect(spokenText('a \n b')).toBe('a b');
  });
});

describe('voiceHash', () => {
  const voice = { semitones: -3, tempo: 0.9, formant: 0.95, gainDb: 0 };

  it('matches the cross-language known vector', async () => {
    expect(hashInput('facebook/mms-tts-ckb', 'سڵاو', voice)).toBe(
      'v1\nfacebook/mms-tts-ckb\nسڵاو\n-3.00|0.900|0.950|0.0',
    );
    expect(await voiceHash('facebook/mms-tts-ckb', 'سڵاو', voice)).toBe('cd792454960eecd7');
  });

  it('changes with the text, the voice, the model and the pipeline version', async () => {
    const base = await voiceHash('m', 'a', voice);
    expect(await voiceHash('m', 'b', voice)).not.toBe(base);
    expect(await voiceHash('n', 'a', voice)).not.toBe(base);
    expect(await voiceHash('m', 'a', { ...voice, tempo: 1 })).not.toBe(base);
    expect(await voiceHash('m', 'a', { ...voice, gainDb: 1 })).not.toBe(base);
    expect(PIPELINE_VERSION).toBe(1);
  });

  it('never prints a negative zero', () => {
    expect(hashInput('m', 't', { semitones: -0, tempo: 1, formant: 1, gainDb: -0.001 })).toContain(
      '0.00|1.000|1.000|0.0',
    );
  });
});

describe('voices', () => {
  it('gives every giver and cast member a voice within range', () => {
    for (const s of [...GIVERS, ...CAST]) {
      const v = VOICES[s.id];
      expect(v, s.id).toBeDefined();
      expect(VoiceSchema.safeParse(v).success, s.id).toBe(true);
    }
    expect(VOICES.player_m).toBeDefined();
    expect(VOICES.player_f).toBeDefined();
    expect(VOICE_MODEL.lang).toBe('ckb');
    expect(VOICE_PLAYBACK.clipBase.endsWith('/')).toBe(true);
  });

  it('picks the player voice from the outfit prefix', () => {
    expect(voiceIdFor('player', 'm_formal')).toBe('player_m');
    expect(voiceIdFor('player', 'f_modern_hijab')).toBe('player_f');
    expect(voiceIdFor('player', null)).toBe('player_m');
    expect(voiceIdFor('mam_rahim', 'f_modern')).toBe('mam_rahim');
    expect(voiceIdFor('nobody', null)).toBeNull();
    expect(voiceIdFor('player_f', null)).toBeNull();
  });
});

describe('planEntries', () => {
  const getText = (key: string): string | undefined => (key.startsWith('voice.') ? undefined : `{{name}}، ${key}`);

  it('covers every talk line, with two entries for each player line', async () => {
    const plan = await planEntries(MISSIONS, {
      model: VOICE_MODEL.id,
      voices: VOICES,
      playerVoices: ['player_m', 'player_f'],
      getText,
    });
    expect(plan.missing).toEqual([]);
    expect(plan.unvoiced).toEqual([]);
    for (const m of MISSIONS) {
      for (const step of m.steps) {
        if (step.kind !== 'talk') continue;
        const voices = step.speaker === 'player' ? ['player_m', 'player_f'] : [step.speaker];
        for (const key of step.lines) {
          for (const voice of voices) {
            const e = plan.entries.find((x) => x.key === key && x.voice === voice);
            expect(e, `${key} ${voice}`).toBeDefined();
            expect(e?.text).toBe(key);
            expect(e?.file).toBe(`${e?.hash}.ogg`);
          }
        }
      }
    }
    const player = plan.entries.filter((e) => e.key === 'mission.bazaar_package.l3');
    expect(player.map((e) => e.voice).sort()).toEqual(['player_f', 'player_m']);
    expect(new Set(plan.entries.map((e) => `${e.key}|${e.voice}`)).size).toBe(plan.entries.length);
  });

  it('leaves glued-name lines unvoiced unless a voice override exists', async () => {
    const missions = [{ steps: [{ kind: 'talk', speaker: 'mam_rahim', lines: ['g', 'h', 'p'] }] }];
    const texts: Record<string, string> = {
      g: 'ئەمە {{name}}ی بەناوبانگە',
      h: 'ئەمە {{name}}ی چاکە',
      'voice.h': 'ئەمە پیاوێکی چاکە',
      p: 'سڵاو {{name}}',
    };
    const plan = await planEntries(missions, {
      model: 'm',
      voices: VOICES,
      playerVoices: [],
      getText: (k) => texts[k],
    });
    expect(plan.needsOverride).toEqual(['g']);
    expect(plan.entries.map((e) => [e.key, e.text])).toEqual([
      ['h', 'ئەمە پیاوێکی چاکە'],
      ['p', 'سڵاو'],
    ]);
  });

  it('prefers the override template over the line itself', () => {
    const texts: Record<string, string> = { a: 'own', 'voice.a': 'spoken' };
    expect(voiceTemplate('a', (k) => texts[k])).toBe('spoken');
    expect(voiceTemplate('b', (k) => ({ b: 'own' })[k])).toBe('own');
    expect(voiceTemplate('c', () => undefined)).toBeUndefined();
    expect(hasGluedPlaceholder('{{name}}ی')).toBe(true);
    expect(hasGluedPlaceholder('{{name}}، ی')).toBe(false);
  });

  it('reports missing text and unvoiced speakers', async () => {
    const plan = await planEntries(
      [
        {
          steps: [
            { kind: 'talk', speaker: 'ghost', lines: ['a'] },
            { kind: 'talk', speaker: 'mam_rahim', lines: ['b'] },
            { kind: 'goto' },
          ],
        },
      ],
      { model: 'm', voices: VOICES, playerVoices: [], getText: (k) => (k === 'a' ? 'x' : undefined) },
    );
    expect(plan.missing).toEqual(['b']);
    expect(plan.unvoiced).toEqual(['ghost']);
    expect(plan.entries).toEqual([]);
  });
});

describe('manifest', () => {
  const manifest: Manifest = ManifestSchema.parse({
    version: 1,
    model: 'm',
    lang: 'ckb',
    clips: { 'mission.a.l1': { mam_rahim: { file: '0123456789abcdef.ogg', hash: '0123456789abcdef', duration: 1.5 } } },
  });

  it('looks up clips by key and voice', () => {
    expect(lookupClip(manifest, 'mission.a.l1', 'mam_rahim')?.duration).toBe(1.5);
    expect(lookupClip(manifest, 'mission.a.l1', 'kak_azad')).toBeNull();
    expect(lookupClip(manifest, 'mission.b.l1', 'mam_rahim')).toBeNull();
    expect(lookupClip(manifest, 'constructor', 'mam_rahim')).toBeNull();
  });

  it('rejects a malformed manifest', () => {
    expect(ManifestSchema.safeParse({ version: 2, model: 'm', lang: 'ckb', clips: {} }).success).toBe(false);
    expect(ManifestSchema.safeParse({}).success).toBe(false);
  });

  it('finds the mission prefix of a key', () => {
    expect(missionPrefix('mission.ch1_homecoming.l3')).toBe('mission.ch1_homecoming.');
    expect(missionPrefix('npc.x')).toBeNull();
  });
});
