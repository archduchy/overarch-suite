/** What one call may ask for, checked before any memory is taken for it. */
export const MAX_STROKES = 64
export const MAX_STROKE_POINTS = 2000
export const MAX_POINTS = 10_000
export const MAX_POLYGON_POINTS = 1000
export const MAX_BRUSH_SIZE = 2000
/** The dabs of all strokes of one call, and the pixels those dabs go over together. */
export const MAX_DABS = 200_000
export const MAX_DAB_PIXELS = 4_000_000_000
export const MAX_RADIUS = 250
/** Pixels `read_pixels` writes out one by one, and pixels it averages over. */
export const MAX_LISTED_PIXELS = 1024
export const MAX_AVERAGED_PIXELS = 16_000_000
/** How far outside a picture a point may lie. */
export const MAX_COORDINATE = 100_000
