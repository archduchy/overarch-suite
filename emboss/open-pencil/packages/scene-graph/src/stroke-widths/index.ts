export {
  lineNetwork,
  varyingStrokeOutline,
  widthNetwork,
  type VaryingStrokeNode,
  type VaryingStrokeOutline
} from './layer'
export {
  MAX_SIDE_WIDTH,
  MAX_WIDTH_POINTS,
  PLAIN_SIDES,
  drawnWidthPoints,
  showsVaryingStroke,
  strokeVaries,
  widestStroke,
  type StrokeSides,
  type VaryingStrokeLayer
} from './points'
export {
  canVaryWidth,
  drawnWidthProfile,
  flippedWidthPoints,
  pathWidthPoints,
  profileWidthPoints,
  refittedWidthPoints,
  widthOnSegment,
  widthPointsAlong,
  widthStops,
  WIDTH_PROFILE_STOPS,
  WIDTH_PROFILES,
  type DrawnWidthProfile,
  type PathWidth,
  type WidthProfile,
  type WidthStop
} from './profiles'
export { addWidthOutline, type WidthOutlineOptions, type WidthOutlineStyle } from './outline'
export { anchoringWidthPoints, movedWidthPoint, segmentsAlongPath } from './place'
export { sampledWidthPoints } from './sampled'
export { pointCountChanges, widthPointChanges } from './changes'
export { hasPlainOutline, isWidthShape } from './shape'
