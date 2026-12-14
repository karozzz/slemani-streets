/**
 * Three.js layer for objects that also draw into the far shadow cascades (see `LIGHTING.shadow.bigCastersFromCascade`).
 * Everything stays on layer 0 for the main camera; a far cascade's shadow camera only sees this layer.
 */
export const BIG_CASTER_LAYER = 3;
