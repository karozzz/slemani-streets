# ADR-031: Post-processing output stage (anti-aliasing + colour grade)

Status: Accepted

## Context

Only the High tier had MSAA (a canvas option); Medium and Low had no anti-aliasing, so facades, curbs and window
frames shimmered. The look also needed a small warm grade.

## Decision

The scene renders through three's `RenderPipeline` (`engine/render/PostFX.ts`). One TSL function grades linear scene
colour (contrast about mid grey, saturation, shadow/highlight split tint, lift, vignette), then `renderOutput` applies
tone mapping and the sRGB transform. High uses a 4x multisampled scene target (no FXAA); Medium and Low run FXAA on
the tone-mapped output (`outputColorTransform = false`, as in three's FXAA example). The canvas itself no longer
requests MSAA. Tunables live in `content/postfx.ts` (zod-validated); the grade maths has a CPU twin
(`ColorGrade.ts`) that the unit tests cover. The node graph is rebuilt only when a tier switch changes the AA mode.

## Consequences

One extra full-screen pass on every tier (two with FXAA); the pipeline reads the drawing-buffer size each frame, so
resize and the dynamic pixel ratio need no extra code. `QualityTier.antialias` is gone.
