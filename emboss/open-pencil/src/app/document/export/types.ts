export type ExportOptions = {
  scale?: number
  quality?: number
  /** A slice: leave out what lies in its region outside the frame around it (default true). */
  contentsOnly?: boolean
  /** PNG: colour under the see-through pixels, for games (default false). */
  bleedEdges?: boolean
}
