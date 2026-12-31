import { omit } from 'es-toolkit/object'

import type { RobloxLookValue, RobloxObjectMark } from '@open-pencil/scene-graph/plugin-data'

import { ROBLOX_ENUMS } from '#core/io/formats/roblox/file/enums'
import {
  bool,
  color,
  float,
  int,
  text,
  token,
  vector,
  type RobloxProperties,
  type RobloxValue
} from '#core/io/formats/roblox/file/values'
import { fontAsset, isRobloxFamily } from '#core/io/formats/roblox/fonts'
import { sameLook, type LayerLook, type LookPart } from '#core/io/formats/roblox/look'
import { gradientFrom, gradientProperties, WHITE } from '#core/io/formats/roblox/look/gradient'

/** A change to an object under the changed one that only holds part of its look. */
export interface ModifierChange {
  className:
    | 'UICorner'
    | 'UIStroke'
    | 'UIGradient'
    | 'UITextSizeConstraint'
    | 'UIAspectRatioConstraint'
  /** Which `UIStroke` it is where an object has one round its box and one round its letters. */
  round?: 'box' | 'text'
  /** What changes on one that is there. */
  set: RobloxProperties
  /** All of a new one, where there is none; null when none is needed. */
  create: RobloxProperties | null
  modifiers: ModifierChange[]
}

export interface LookChange {
  set: RobloxProperties
  modifiers: ModifierChange[]
}

type LookNow = LayerLook['look']

/** A layer's look now, beside the one it was read with. */
export interface Compared {
  mark: RobloxObjectMark
  now: LookNow
  /** Whether the layer is the object, not only the text or picture in its box. */
  whole: boolean
  /** Whether its box has another size than when it was read. */
  resized: boolean
  /** The shorter side of its box, in Roblox pixels. */
  shorter: number
}

const changed = ({ mark, now }: Compared, part: LookPart) =>
  !sameLook(mark.look[part] ?? null, now[part] ?? null)

const isNumbers = (value: RobloxLookValue | undefined): value is number[] =>
  Array.isArray(value) && value.every((each) => typeof each === 'number')

function rgba(value: RobloxLookValue | undefined): [number, number, number, number] | null {
  if (!Array.isArray(value)) return null
  const numbers = value.slice(0, 4)
  if (!isNumbers(numbers) || numbers.length < 4) return null
  const [r, g, b, a] = numbers
  return [r, g, b, a]
}

/** A gradient's change: a new or another one, or the old one switched off. */
export function gradientChange(value: RobloxLookValue | undefined): ModifierChange {
  const gradient = value === undefined ? null : gradientFrom(value)
  if (!gradient)
    return { className: 'UIGradient', set: { Enabled: bool(false) }, create: null, modifiers: [] }
  const all: RobloxProperties = {
    Enabled: bool(true),
    Offset: vector(0, 0),
    Scale: float(1),
    TileMode: token(ROBLOX_ENUMS.GradientTileMode.Clamp),
    ...gradientProperties(gradient)
  }
  return { className: 'UIGradient', set: all, create: all, modifiers: [] }
}

function fillChange(compared: Compared, change: LookChange): void {
  const { now, mark } = compared
  const [fill, gradient] = [changed(compared, 'fill'), changed(compared, 'gradient')]
  if (!fill && !gradient) return
  const flat = rgba(now.fill)
  if (now.gradient) {
    Object.assign(change.set, {
      BackgroundColor3: color(WHITE),
      BackgroundTransparency: float(0)
    })
  } else if (flat) {
    const [r, g, b, a] = flat
    const before = rgba(mark.look.fill)
    const sameColor = before && sameLook(before.slice(0, 3), flat.slice(0, 3))
    if (!sameColor) change.set.BackgroundColor3 = color({ r, g, b })
    if (before?.[3] !== a) change.set.BackgroundTransparency = float(1 - a)
  } else change.set.BackgroundTransparency = float(1)
  if (gradient) change.modifiers.push(gradientChange(now.gradient))
}

const CORNERS = [
  'TopLeftRadius',
  'TopRightRadius',
  'BottomRightRadius',
  'BottomLeftRadius'
] as const

function cornerChange(compared: Compared, change: LookChange): void {
  const { now, mark, resized, shorter } = compared
  const radii = now.corner
  if (!isNumbers(radii) || radii.length !== CORNERS.length) return
  const scaled = mark.corner === 'scale'
  const rounded = radii.some((radius) => radius > 0)
  // A corner saved as a share grows with its box, where the design kept it as it was.
  if (!changed(compared, 'corner') && !(scaled && resized && rounded)) return
  const saved = (radius: number): RobloxValue => ({
    type: 'UDim',
    value: scaled
      ? { scale: shorter > 0 ? radius / shorter : 0, offset: 0 }
      : { scale: 0, offset: radius }
  })
  const all = Object.fromEntries(CORNERS.map((name, index) => [name, saved(radii[index])]))
  change.modifiers.push({
    className: 'UICorner',
    set: all,
    create: rounded ? all : null,
    modifiers: []
  })
}

interface StrokeLook {
  paint: [number, number, number, number]
  weight: number
  join: string
  position: string
}

function strokeOf(value: RobloxLookValue | undefined): StrokeLook | null {
  const paint = rgba(value)
  if (!paint || !Array.isArray(value)) return null
  const [weight, join, position] = value.slice(4)
  if (typeof weight !== 'number' || typeof join !== 'string') return null
  return { paint, weight, join, position: typeof position === 'string' ? position : 'Outer' }
}

const numberNamed = (numbers: Readonly<Record<string, number>>, name: string) =>
  Object.hasOwn(numbers, name) ? numbers[name] : 0

/** A new outline's properties, as wide as a share of `whole` where it is given. */
function strokeProperties(
  { paint: [r, g, b, a], weight, join, position }: StrokeLook,
  round: 'box' | 'text',
  whole: number | null
): RobloxProperties {
  const { ApplyStrokeMode, BorderStrokePosition, LineJoinMode, StrokeSizingMode } = ROBLOX_ENUMS
  return {
    ApplyStrokeMode: token(round === 'box' ? ApplyStrokeMode.Border : ApplyStrokeMode.Contextual),
    ...(round === 'box' && {
      BorderStrokePosition: token(numberNamed(BorderStrokePosition, position))
    }),
    Color: color({ r, g, b }),
    Enabled: bool(true),
    LineJoinMode: token(numberNamed(LineJoinMode, join)),
    StrokeSizingMode: token(
      whole === null ? StrokeSizingMode.FixedSize : StrokeSizingMode.ScaledSize
    ),
    Thickness: float(whole ? weight / whole : weight),
    Transparency: float(1 - a)
  }
}

/** The properties an outline that was there keeps. */
function keptParts(before: StrokeLook, stroke: StrokeLook, regrown: boolean): string[] {
  const kept = ['ApplyStrokeMode', 'StrokeSizingMode', 'Enabled']
  if (sameLook(before.paint.slice(0, 3), stroke.paint.slice(0, 3))) kept.push('Color')
  if (before.paint[3] === stroke.paint[3]) kept.push('Transparency')
  if (sameLook(before.weight, stroke.weight) && !regrown) kept.push('Thickness')
  if (before.join === stroke.join) kept.push('LineJoinMode')
  if (before.position === stroke.position) kept.push('BorderStrokePosition')
  return kept
}

/** The change of an outline round a box, or round the letters of a text. */
function strokeChange(
  compared: Compared,
  part: 'stroke' | 'outline',
  whole: number,
  change: LookChange
): void {
  const { now, mark, resized } = compared
  const stroke = strokeOf(now[part])
  const before = strokeOf(mark.look[part])
  const scaled = mark.stroke === 'scaled'
  const gradient = part === 'stroke' && changed(compared, 'strokeGradient')
  if (!changed(compared, part) && !gradient && !(scaled && resized && stroke)) return
  const round = part === 'stroke' ? 'box' : 'text'
  if (mark.stroke === 'border') {
    // The plain border of a box and the old outline of a text make way for a UIStroke.
    if (part === 'stroke') change.set.BorderSizePixel = int(0)
    else change.set.TextStrokeTransparency = float(1)
  }
  if (!stroke) {
    if (mark.stroke !== 'border')
      change.modifiers.push({
        className: 'UIStroke',
        round,
        set: { Enabled: bool(false) },
        create: null,
        modifiers: []
      })
    return
  }
  const all = strokeProperties(stroke, round, scaled ? whole : null)
  const isNew = mark.stroke === 'border' || !before
  const kept = before ? keptParts(before, stroke, scaled && resized) : []
  change.modifiers.push({
    className: 'UIStroke',
    round,
    set: isNew ? all : omit(all, kept),
    create: all,
    modifiers: gradient ? [gradientChange(now.strokeGradient)] : []
  })
}

const X_ALIGNMENTS = { LEFT: 'Left', CENTER: 'Center', RIGHT: 'Right' } as const
const Y_ALIGNMENTS = { TOP: 'Top', CENTER: 'Center', BOTTOM: 'Bottom' } as const

function letterSizeChange(compared: Compared, { set, modifiers }: LookChange): void {
  const { now, mark } = compared
  if (!changed(compared, 'textSize') || typeof now.textSize !== 'number') return
  if (!mark.text?.fits) {
    set.TextSize = float(now.textSize)
    return
  }
  const most: RobloxProperties = { MaxTextSize: int(Math.round(now.textSize)) }
  modifiers.push({ className: 'UITextSizeConstraint', set: most, create: most, modifiers: [] })
}

function letterPaintChange(compared: Compared, { set, modifiers }: LookChange): void {
  const { now } = compared
  const flat = rgba(now.textColor)
  if (changed(compared, 'textColor') && !now.gradient) {
    if (flat) set.TextColor3 = color({ r: flat[0], g: flat[1], b: flat[2] })
    set.TextTransparency = float(flat ? 1 - flat[3] : 1)
  }
  if (!changed(compared, 'gradient')) return
  if (now.gradient) {
    set.TextColor3 = color(WHITE)
    set.TextTransparency = float(0)
  }
  modifiers.push(gradientChange(now.gradient))
}

function alignmentChange(compared: Compared, { set }: LookChange): void {
  const { align } = compared.now
  if (!changed(compared, 'align') || !Array.isArray(align)) return
  const [across, down] = align
  if (typeof across === 'string' && across in X_ALIGNMENTS)
    set.TextXAlignment = token(
      ROBLOX_ENUMS.TextXAlignment[X_ALIGNMENTS[across as keyof typeof X_ALIGNMENTS]]
    )
  if (typeof down === 'string' && down in Y_ALIGNMENTS)
    set.TextYAlignment = token(
      ROBLOX_ENUMS.TextYAlignment[Y_ALIGNMENTS[down as keyof typeof Y_ALIGNMENTS]]
    )
}

function textChange(compared: Compared, change: LookChange): void {
  const { now } = compared
  const { set } = change
  if (changed(compared, 'text') && typeof now.text === 'string') set.Text = text(now.text)
  letterSizeChange(compared, change)
  if (changed(compared, 'lineHeight') && typeof now.lineHeight === 'number')
    set.LineHeight = float(now.lineHeight)
  letterPaintChange(compared, change)
  if (changed(compared, 'font') && Array.isArray(now.font)) {
    const [family, weight, italic] = now.font
    if (typeof family === 'string' && isRobloxFamily(family) && typeof weight === 'number')
      set.FontFace = {
        type: 'Font',
        value: { asset: fontAsset(family), weight, italic: italic === true }
      }
  }
  alignmentChange(compared, change)
  strokeChange(compared, 'outline', typeof now.textSize === 'number' ? now.textSize : 0, change)
}

/** What of a layer's look changed since it was read, as the properties that say it in Roblox. */
export function lookChange(compared: Compared): LookChange {
  const { now, mark, whole } = compared
  const change: LookChange = { set: {}, modifiers: [] }
  if (whole && changed(compared, 'visible')) change.set.Visible = bool(now.visible === true)
  if (whole && changed(compared, 'rotation') && typeof now.rotation === 'number')
    change.set.Rotation = float(now.rotation)
  if (mark.part === 'text') textChange(compared, change)
  if (mark.part !== 'box') return change
  if (changed(compared, 'clip')) change.set.ClipsDescendants = bool(now.clip === true)
  if (
    changed(compared, 'opacity') &&
    typeof now.opacity === 'number' &&
    mark.className === 'CanvasGroup'
  )
    change.set.GroupTransparency = float(1 - now.opacity)
  fillChange(compared, change)
  cornerChange(compared, change)
  strokeChange(compared, 'stroke', compared.shorter, change)
  return change
}
