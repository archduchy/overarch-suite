export interface SnappingPreferences {
  geometry: boolean
  objects: boolean
  pixelGrid: boolean
}

export const DEFAULT_SNAPPING_PREFERENCES: Readonly<SnappingPreferences> = {
  geometry: true,
  objects: true,
  pixelGrid: true
}

/** How far the arrow keys move layers, in canvas units: alone, and with Shift. */
export interface NudgeAmounts {
  small: number
  big: number
}

export const DEFAULT_NUDGE_AMOUNTS: Readonly<NudgeAmounts> = { small: 1, big: 10 }
