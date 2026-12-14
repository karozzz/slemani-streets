# ADR-018: World signage rendered from text at runtime (canvas → texture atlas)

Status: Accepted (2026-10-02)

## Context

Slemani signage is everywhere: shop names (Sorani-script), street names, banners. Baking text into textures is brittle (fonts, sizes, RTL shaping must be pre-decided). The browser's text engine handles RTL, Sorani shaping, and font fallback correctly.

## Decision

SignTextureFactory renders strings at runtime using canvas (ctx.direction = 'rtl' for Sorani, 'ltr' for English/Arabic). Rendered glyphs are packed into a texture atlas (one atlas per style preset: shop board, LED, street plate, banner). Atlases are cached by (key, style); reused across many signs.

## Consequences

- Correct RTL text shaping and Sorani rendering without offline pre-baking.
- Translatable: shop names can be switched via i18n keys without re-baking.
- One-time rendering cost per unique string + style; subsequent uses are cached.
- Texture memory usage grows with unique signs (typically 1–2 atlases of 2048×2048); capped by re-using similar styles.
- Font licensing: self-hosted Noto Sans Arabic (covers Sorani letters) + a custom display font for titles.
