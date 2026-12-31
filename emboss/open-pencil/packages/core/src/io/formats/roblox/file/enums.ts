/**
 * The numbers Roblox's enums are saved as, each checked against Roblox's published engine
 * reference or a file Studio saved. A place file holds the number alone, so a wrong one shows as
 * a wrong setting, not as an error.
 */
export const ROBLOX_ENUMS = {
  ApplyStrokeMode: { Contextual: 0, Border: 1 },
  ApplyShadowMode: { Shape: 0, Text: 1 },
  AspectType: { FitWithinMaxSize: 0, ScaleWithParentSize: 1 },
  BorderStrokePosition: { Outer: 0, Center: 1, Inner: 2 },
  DominantAxis: { Width: 0, Height: 1 },
  FillDirection: { Horizontal: 0, Vertical: 1 },
  GradientTileMode: { Clamp: 0 },
  GradientType: { Linear: 0, Radial: 1, Conical: 2, Elliptical: 3 },
  HorizontalAlignment: { Center: 0, Left: 1, Right: 2 },
  ItemLineAlignment: { Automatic: 0, Start: 1, Center: 2, End: 3, Stretch: 4 },
  LineJoinMode: { Round: 0, Bevel: 1, Miter: 2 },
  ScaleType: { Stretch: 0, Slice: 1, Tile: 2, Fit: 3, Crop: 4 },
  ScreenInsets: { None: 0, DeviceSafeInsets: 1, CoreUISafeInsets: 2, TopbarSafeInsets: 3 },
  ScrollingDirection: { X: 1, Y: 2, XY: 4 },
  SortOrder: { Name: 0, Custom: 1, LayoutOrder: 2 },
  StrokeSizingMode: { FixedSize: 0, ScaledSize: 1 },
  TextXAlignment: { Left: 0, Right: 1, Center: 2 },
  TextYAlignment: { Top: 0, Center: 1, Bottom: 2 },
  UIFlexAlignment: { None: 0, Fill: 1, SpaceAround: 2, SpaceBetween: 3, SpaceEvenly: 4 },
  UIFlexMode: { None: 0, Grow: 1, Shrink: 2, Fill: 3, Custom: 4 },
  VerticalAlignment: { Center: 0, Top: 1, Bottom: 2 },
  ZIndexBehavior: { Global: 0, Sibling: 1 }
} as const
