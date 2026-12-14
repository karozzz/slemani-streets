# Scanning a landmark for the game

1. **Shoot** (overcast day, no harsh shadows): walk all the way round the building, a photo every 1–2 steps,
   ~70 % overlap, from 2–3 heights (eye level, raised arms, and further back for the upper floors). 150–300 photos.
   A drone orbit at 2 heights covers roofs and domes. Avoid people and cars in frame where you can.
2. **Reconstruct**: RealityScan (free phone app) or RealityCapture / Meshroom on a computer. Export a textured
   mesh (`.glb`, or `.obj` + `.mtl` + image), texture 2048–4096 px.
3. **Send / put it in** `~/Documents/SlemaniLandmarks/scans/<landmark>/`.
4. **Import** (Claude runs this):
   `Blender -b --factory-startup -P tools/landmarks/import_scan.py -- <id> <scan> <frame.json> --tris 30000 --preview out.png`
   then `npm run landmark <id>` and point the landmark's `asset.url` at `/models/<id>.glbz`.
   If the preview shows it back to front, re-run with `--flip`.
