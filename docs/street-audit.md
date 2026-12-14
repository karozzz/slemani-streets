# Street audit and junction overlay

Measured on the baked nav data (2,763 chunk files, 50,555 lane edges) with a throwaway script; widths come from
`tools/city/00-config.ts` (`ROAD_WIDTH_M`, `NAMED_ROAD_WIDTH_M`), lanes from `tools/city/10-nav.ts`.

## Lanes and widths per class (as baked)

| Class                           | Edges               | Carriageway widths (m)                       | Nav lanes per direction    | Reality in Slemani (UNVERIFIED, from the brief)             |
| ------------------------------- | ------------------- | -------------------------------------------- | -------------------------- | ----------------------------------------------------------- |
| trunk                           | 992                 | 20 (761 edges), 24 (Malik Mahmud), 8 (links) | 3 (761), 1 (links)         | 2-3 per direction, 3.3-3.5 m, medians: matches              |
| primary                         | 1,746               | 14 (most), 16 (Salim St), 24, 8 (links)      | 2 (1,513), 1 (217), 3 (16) | 2-3 per direction: matches; 14 m gives 3.5 m lanes          |
| secondary                       | 3,264               | 11, 8, 24                                    | 1 (3,189), 3 (75)          | 1-2 per direction: nav says 1, 11 m would fit 2 narrow ones |
| tertiary                        | 5,054               | 8, 16                                        | 1                          | 1 per direction: matches                                    |
| residential                     | 35,894              | 6.5                                          | 1                          | 6-8 m total, no markings                                    |
| unclassified / living / service | 1,105 / 119 / 2,381 | 6 / 5 / 4                                    | 1                          | no markings                                                 |

Sidewalks (`SIDEWALK_WIDTH`): trunk/primary/secondary 3 m, tertiary 2.5, unclassified 2, residential 1.8, living street
1.5. Reality 2-4 m, so residential is slightly narrow. Curb paint is already black/yellow 40 %, black/white 30 %, bare
30 % by area (`streetSurfaces.ts`).

## Markings drawn by RoadMaterial vs the lanes

Before: lane count in the shader was `round(width / 3.3)`, nav uses `max(2, round(width / 3.3))` total and
`floor(total / 2)` per direction.

- Residential (6.5 m) and living streets (5 m) were drawn with a dashed centre line: wrong. FIXED (no centre line
  under `asphalt.lanes.centreMinWidth` = 7.5 m).
- Odd lane counts on arterials (Salim St 16 m = 5, Malik Mahmud 24 m = 7) put the double yellow line in the middle of a
  lane and left the lane dividers at the threshold of the centre mask (flicker risk). FIXED: from 12 m the shader uses
  an even lane count (`2 * round(width / 6.6)`: 14 m = 4, 16 m = 4, 20 m = 6, 24 m = 8).
- Kept: 8-11 m roads get a dashed white centre line only (no dividers); 4+ lanes get a double yellow centre line,
  dashed white dividers and solid white edge lines; nothing inside junctions (near-junction flag).

Not fixed (listed):

- Nav `lanes` is still `floor(max(2, round(w / 3.3)) / 2)`: secondary 11 m has 1 lane per direction in traffic while
  the paint shows 3 lanes; 24 m roads have 3 per direction (nav) vs 4 painted. Changing it alters traffic behaviour.
- Edges are all two-way (no one-way data in the lane graph), so stop lines are painted on the right half of every arm.
- No medians in the lane graph: median fences come from `StreetDressing`, the paint under them is the usual centre line.
- Residential sidewalks 1.8 m vs 2-4 m in reality.

## Roundabouts

The lane graph holds no roundabout flag. Short-edge clusters (edges under 45 m joining 3-10 nodes with a cycle): 320
(by size 3: 38, 4: 56, 5: 43, 6: 58, 7: 34, 8: 44, 9: 16, 10: 31). Some are real roundabouts, some are tiny blocks or
dual-carriageway crossings. They are drawn as overlapping ribbons: no central island, no one-way circulation, traffic
treats every edge as two-way. Node statistics: 26,777 nodes with 3+ edges (23,899 with 3, 2,818 with 4, 52 with 5, 8
with 6); 419 four-way-or-more nodes touch a class 0-2 road; 11,895 junction nodes have another junction node within
25 m (staggered crossings), so overlays of neighbouring nodes overlap and use the same material.

## Junction overlay

`src/game/world/junctionGeometry.ts` (pure) lays out each node with 3+ arms: outline from the borders of neighbouring
arms with rounded corners (curb radius 2.5-6 m by class, `streetSurfaces.ts` `junctions`), capped by 45 % of the edge
length. Crosswalks (0.5 m bars, 0.5 m gaps, 3.5 m long, full carriageway) and stop lines (0.35 m, right half of the
arm) go on arms of class 0-4, 5.5 m or wider, at junctions whose best class is 0-3, beyond the rounding and only if the
edge is long enough. `Junctions.ts` builds it per owning chunk (the chunk containing the node) into two merged meshes
under a 2 ms/frame budget; `crossings()` lists the crosswalk spots for later pedestrian logic.

Bake: `CITY_BAKE_JUNCTIONS=1 npm run city` writes the same geometry as chunk meshes named `junctions` (road material,
`_ROAD` attribute) and `junction_marks`. The runtime overlay skips any chunk whose group contains a mesh named
`junctions`, so a bake never doubles up. The pipeline was not run here (no raw data).
