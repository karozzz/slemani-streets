# ADR-020: Sorani (ckb) is the default language, then en, ar

Status: Accepted (2026-10-02)

## Context

This game is made for Slemani (Sulaymaniyah). The game should be Sorani-first. BCP-47 language code `ckb` is Central Kurdish (Sorani); `ku` refers to Kurmanji (Northern Kurdish). Slemani speaks Sorani.

## Decision

i18next default locale is `ckb` (Sorani). Secondary locales: `en` (English), `ar` (Arabic). UI, HUD, signs, barks, missions — all strings are keys. All Sorani text is drafted and proofread by G (native Slemani speaker) before each milestone closes.

## Consequences

- The game feels native to its audience (Slemani residents); foreigners get accurate cultural representation and clear English/Arabic options.
- RTL is enabled by default (Sorani is RTL); LTR kicks in for English.
- Fonts and text shaping must handle all three scripts (Arabic-script Sorani, Latin, Arabic).
- Barks and signs are Sorani-first, so audio (VO) is planned in Sorani, with optional dubs later.
- Translation workload: ckb is authoritative; en and ar are derived. All keys are Sorani-focused.
