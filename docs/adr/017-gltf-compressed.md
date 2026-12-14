# ADR-017: glTF/GLB only, compressed (Meshopt + KTX2)

Status: Accepted (2026-10-02)

## Context

Asset delivery bandwidth is critical on mobile. Raw glTF is text-based (large); binary GLB is smaller but still uncompressed. Meshopt compresses meshes by ~70 %; KTX2 compresses textures via BasisU (10× smaller than PNG, GPU-decodable).

## Decision

All 3D models and textures are glTF/GLB format. Client-side assets (vehicles, weapons, props, landmarks) are Meshopt-compressed GLBs. Textures are KTX2. The gltf-transform CLI does this compression in the build pipeline (tools/optimize-assets.mjs). No other model formats (FBX, OBJ, USD) are shipped to the browser.

## Consequences

- Small downloads and fast decode on mobile.
- One asset format across all 3D content; no format conversions at runtime.
- Compressed assets are immutable (no runtime modifications to mesh geometry or textures).
- Fallback for unsupported formats: greybox (Kenney default models) or procedural gen.
- BasisU decode is fast (GPU-accelerated on WebGPU, software on WebGL2); no loading stalls.
