# ADR-035: Pre-generated Sorani voice clips (offline VITS / MMS-TTS), browser speech as fallback

Status: Accepted (2026-10-11). Generation is blocked on the model question below. Amends the TTS note in ADR-027.

## Context

G wants mission characters to speak Sorani. Today `Speech.ts` uses the browser's `speechSynthesis` and falls back
Sorani → Kurdish → Persian → Arabic. Almost no device has a Sorani voice, so most lines are silent or are read in
another language. CLAUDE.md forbids running generators from the browser and calling 3D/AI services at runtime.
G named Meta's MMS-TTS (VITS models, one per language, single speaker).

## Decision

- **Generate offline, ship clips.** `npm run voice` runs `tools/voice/plan.ts` (TS: which lines, which voice, hash),
  then `tools/voice/generate.py` (Python venv: VITS → WORLD voice transform → trim → −16 LUFS → Opus/OGG mono
  40 kbps). Output goes to `public/voice/ckb/<hash>.ogg` plus `manifest.json`. Runs are incremental: a clip is
  regenerated only when its hash changes (line text, voice settings, model id or pipeline version).
- **One base speaker, many characters.** MMS has one speaker per language, so each character's voice is a
  transform: pitch in semitones, a formant (spectral envelope) warp and a tempo factor. pyworld keeps formants
  when the pitch moves, so voices don't sound like chipmunks. Settings live in `src/content/voices.ts` (zod).
- **Exact match or fallback.** The runtime recomputes the hash from the current ckb text and voice. If the manifest
  agrees, the clip plays on a new `voice` bus (volume setting) and ambience ducks while it plays. Otherwise
  (no clip, stale clip, decode failure, audio locked, other language) it falls back to browser speech, so a stale
  clip never speaks an outdated line. Subtitles always show.
- **Lazy loading.** The manifest loads on the first spoken line. Clips load per line, and the rest of that
  mission's clips are prefetched. Nothing is fetched at boot. Budget: under 15 MB total.
- **Player name.** `{{name}}` is never voiced: it is removed from the spoken text, and the subtitle still shows it.
- **No dialect substitution.** The generator refuses any model that isn't Sorani (`ckb`). Kurmanji (`kmr`) is a
  different dialect and is not an acceptable stand-in.

## Open question (blocks generation)

The official MMS-TTS list appears to have Northern Kurdish (`kmr-script_*`) and **no `ckb`**. That can't be
verified from the build environment (Meta and Hugging Face hosts are blocked). A community VITS checkpoint
`razhan/mms-tts-ckb` exists, but its license and data are unconfirmed. G decides the model (`VOICE_MODEL.id`).
Until then no clips ship and behaviour is unchanged.

## Consequences

- MMS-TTS weights are CC-BY-NC 4.0. Generated clips inherit the non-commercial restriction. That's fine for this
  non-monetized game, but it must be revisited before any commercial use.
- Changing a line or a voice changes its hash. Until `npm run voice` is rerun, that line uses browser speech.
- A Python toolchain (torch, transformers, pyworld, pyloudnorm, ffmpeg) is needed only on the machine that
  generates clips, never in CI or the browser.
