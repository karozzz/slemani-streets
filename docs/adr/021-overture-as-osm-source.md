# ADR-021: Overture Maps as OSM source in cloud builds

Status: Accepted (2026-10-02)

## Context

The cloud build environment's network policy blocks OSM endpoints: overpass-api.de, download.geofabrik.de, api.openstreetmap.org, and extract.bbbike.org. AWS open data services are reachable: Overture Maps release bucket (`overturemaps-us-west-2`) and Copernicus DEM bucket (`copernicus-dem-30m`).

Overture Maps (founded by Meta, Amazon, Microsoft, TomTom, Esri) publishes GeoParquet datasets derived from OpenStreetMap, Microsoft ML building footprints, and other sources. It includes roads, buildings, POIs, and land use.

## Decision

`tools/city/01-fetch-osm.ts` reads Overture Maps GeoParquet (release pinned in `tools/city/00-config.ts`) for the slice bbox + margin:

- `transportation/segment` — road network (from OSM, ODbL).
- `buildings/building` — footprints conflated from OSM and Microsoft ML building footprints (fills the patchy-coverage gap from handoff §1.4); `height` / `num_floors` replace OSM `height` / `building:levels`.
- `base/land_use`, `base/land`, `base/water`, `base/infrastructure` — landuse, water, street furniture (from OSM).
- `places/place` — POIs (Overture places, mostly from Meta and Microsoft, CDLA-Permissive-2.0 — **not** OSM). Used for landmark lookup only.

hyparquet reads only the parquet footers and the row groups whose bbox statistics intersect the slice (HTTP range requests with retries). Raw rows are cached in `data/overture/` (gitignored) and normalized by `04-normalize.ts` into typed features in local metres.

There is **no automatic Overpass/osmium path yet**. Adding one (for runs from G's machine) means writing a second fetcher that emits the same normalized features; downstream steps don't change.

## Consequences

- Attribution in-game and in `docs/CREDITS.md`: "© OpenStreetMap contributors (ODbL)", "Overture Maps Foundation", Microsoft ML building footprints (CDLA-Permissive-2.0), Overture places sources (CDLA-Permissive-2.0).
- Data is a monthly Overture snapshot, not live OSM; edits G makes to OSM show up after the next Overture release + re-bake.
- Overture's `subclass` (sidewalk, crosswalk, link, driveway…) and `road_flags` (is_bridge, is_tunnel) replace raw OSM tags in the road width rules.
- The full Overture footer scan (~800 files across themes) takes ~2 minutes; cached afterwards.
