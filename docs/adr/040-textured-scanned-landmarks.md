# ADR-040: Textured landmarks from photogrammetry scans

Status: Superseded (2026-11-19). The engine ported from Erbil Streets has one untextured landmark material; no
Slemani landmark used a scan texture, so the texture path was dropped. Bring it back on that material if a scan lands.

## Context

Hand-built landmarks (ADR-037) are vertex-coloured: accurate in silhouette, approximate in proportion and
surface, because they are modelled from web photos. The most accurate source for a real building is a
photogrammetry scan (phone or drone photos → RealityScan / RealityCapture / Meshroom), whose detail lives in a
photo texture, which the vertex-colour pipeline would throw away.

## Decision

- **Dump and pack**: `export_landmark.py` writes UVs and the material's image (as WebP) when an exported mesh has
  an image texture; `npm run landmark` adds TEXCOORD_0 and embeds the WebP as the base colour map
  (`EXT_texture_webp`, required). Untextured landmarks pack byte-identically to before.
- **Runtime**: `loadLandmarkAsset` returns the map; a textured landmark gets its own `createLandmarkMaterial(map)`
  (texture × vertex colour, same surface/glass/emissive attributes), the others keep sharing one material. The
  procedural / block model stays the fallback.
- **Scans**: `tools/landmarks/import_scan.py` imports a scan (.glb/.gltf/.obj/.fbx/.ply), takes the ground as the
  1st height percentile, fits the minimum-area rectangle of a wall slice to the footprint's (scale, rotation,
  centre; `--flip` for a back-to-front fit, `--scale` to force metres per unit), decimates to `--tris` and exports.

## Consequences

- One texture per landmark adds a draw-call-free material switch and its texture memory: keep scans at 2048² or
  less (~0.3–1 MB WebP) and ~30k triangles.
- Google 3D Tiles and photos from image searches are not scan sources (licence terms); scans are shot by us.
- How to shoot a scan: `docs/scanning-landmarks.md`.
