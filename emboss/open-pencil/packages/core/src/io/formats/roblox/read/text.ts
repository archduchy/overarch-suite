import type { SceneNode } from '@open-pencil/scene-graph'
import type { RobloxObjectMark } from '@open-pencil/scene-graph/plugin-data'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import { ROBLOX_ENUMS } from '#core/io/formats/roblox/file/enums'
import type { RobloxColor } from '#core/io/formats/roblox/file/values'
import { withSoftBreaks } from '#core/io/formats/roblox/fitting'
import { lineRatio, robloxFont, type RobloxFont } from '#core/io/formats/roblox/fonts'
import { fittedTextSize } from '#core/io/formats/roblox/fonts/fit'
import { robloxLines, TALLEST_TEXT } from '#core/io/formats/roblox/fonts/wrap'

import { LeftOut } from './notes'
import { childOf, numberOf, TEXT_CLASSES, valueOf, type ReadObject } from './objects'
import {
  activeModifier,
  opacityOf,
  paintUnder,
  strokeFrom,
  strokeObject,
  type ReadStroke
} from './paint'

const PLAIN_TEXT_COLOR = { r: 27 / 255, g: 42 / 255, b: 53 / 255 }
const PLAIN_SIZE = 8
/** Families a file names as Roblox no longer calls them, by the one it draws now. */
const RENAMED_FAMILIES: Readonly<Record<string, string>> = {
  LegacyArial: 'Arimo',
  Arial: 'Arimo',
  GothamSSm: 'Montserrat'
}

const HORIZONTAL: Readonly<Record<number, 'LEFT' | 'CENTER' | 'RIGHT'>> = {
  [ROBLOX_ENUMS.TextXAlignment.Left]: 'LEFT',
  [ROBLOX_ENUMS.TextXAlignment.Center]: 'CENTER',
  [ROBLOX_ENUMS.TextXAlignment.Right]: 'RIGHT'
}
const VERTICAL: Readonly<Record<number, 'TOP' | 'CENTER' | 'BOTTOM'>> = {
  [ROBLOX_ENUMS.TextYAlignment.Top]: 'TOP',
  [ROBLOX_ENUMS.TextYAlignment.Center]: 'CENTER',
  [ROBLOX_ENUMS.TextYAlignment.Bottom]: 'BOTTOM'
}
const SHARES = { LEFT: 0, CENTER: 0.5, RIGHT: 1 } as const

/** A family's name as fonts are sold under it: `SourceSansPro` is Source Sans Pro. */
const spaced = (family: string) => family.replace(/([a-z])([A-Z0-9])/g, '$1 $2')

interface ReadFace {
  font: RobloxFont
  /** The family a design's text is set in. */
  family: string
}

function faceOf(object: ReadObject, leftOut: LeftOut): ReadFace {
  const saved = valueOf(object, 'FontFace', 'Font')
  const file = /\/([^/]+)\.json$/.exec(saved?.asset ?? '')?.[1]
  if (saved && !file && saved.asset !== '')
    leftOut.add('A font of the game itself is shown as Builder Sans', object)
  if (!saved && object.properties.has('Font'))
    leftOut.add('A font saved the old way is shown as Arimo', object)
  let family = 'Arimo'
  if (file) family = RENAMED_FAMILIES[file] ?? file
  else if (saved && saved.asset !== '') family = 'BuilderSans'
  const font = robloxFont(family, saved?.weight ?? 400, saved?.italic ?? false)
  if (font.replaces !== null)
    leftOut.add(`${spaced(family)} is shown as ${spaced(font.family)}`, object)
  return { font, family: spaced(font.family) }
}

/** The text without the tags of Roblox's rich text. */
function withoutTags(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<!--[\s\S]*?-->|<\/?[a-z][^<>]*>/gi, '')
    .replace(/&(lt|gt|quot|apos|amp);/g, (_, name: string) => ENTITIES[name])
}

const ENTITIES: Readonly<Record<string, string>> = {
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  amp: '&'
}

/** What an object writes: its text, or the hint an empty box shows. */
export function shownText(object: ReadObject): string {
  const saved = valueOf(object, 'Text', 'string') ?? TEXT_CLASSES[object.className] ?? ''
  const plain = valueOf(object, 'RichText', 'bool') === true ? withoutTags(saved) : saved
  return plain.replace(/\r\n?/g, '\n')
}

/** The hint of an empty text box, which is shown in place of its text. */
const hintOf = (object: ReadObject) =>
  object.className === 'TextBox' && shownText(object) === ''
    ? (valueOf(object, 'PlaceholderText', 'string') ?? '')
    : ''

export interface ReadText {
  props: Partial<SceneNode>
  box: Rect
  stroke: ReadStroke['saved']
  saved: NonNullable<RobloxObjectMark['text']>
}

/** Whether the words shown are not all the object's text says, which is named. */
function isPartial(object: ReadObject, own: string, hint: string, leftOut: LeftOut): boolean {
  const rich =
    valueOf(object, 'RichText', 'bool') === true &&
    own !== (valueOf(object, 'Text', 'string') ?? own)
  if (rich) leftOut.add('Styles inside a text are not shown, only its words', object)
  if (hint) leftOut.add('An empty text box is shown with its hint', object)
  return rich || hint !== ''
}

/** The size Roblox gives text that fits its box. */
function fittedSize(
  object: ReadObject,
  font: RobloxFont,
  text: string,
  room: Rect,
  unit: number
): number {
  const limits = childOf(object, 'UITextSizeConstraint')
  return fittedTextSize(font, text, {
    width: room.width / unit,
    height: room.height / unit,
    spacing: numberOf(object, 'LineHeight') ?? 1,
    least: (limits && numberOf(limits, 'MinTextSize')) ?? 1,
    most: (limits && numberOf(limits, 'MaxTextSize')) ?? TALLEST_TEXT
  })
}

const tintOf = (object: ReadObject, isHint: boolean): RobloxColor =>
  isHint
    ? (valueOf(object, 'PlaceholderColor3', 'Color3') ?? { r: 0.5, g: 0.5, b: 0.5 })
    : (valueOf(object, 'TextColor3', 'Color3') ?? PLAIN_TEXT_COLOR)

/** An object's text as a design's, in the area `room` of the object, its lines broken as Roblox does. */
export function textOf(
  object: ReadObject,
  room: Rect,
  unit: number,
  leftOut: LeftOut
): ReadText | null {
  const own = shownText(object)
  const hint = hintOf(object)
  const text = own || hint
  if (text === '') return null
  const { font, family } = faceOf(object, leftOut)
  const partial = isPartial(object, own, hint, leftOut)
  const spacing = numberOf(object, 'LineHeight') ?? 1
  const scaled = valueOf(object, 'TextScaled', 'bool') === true
  const size = scaled
    ? fittedSize(object, font, text, room, unit)
    : Math.min(TALLEST_TEXT, numberOf(object, 'TextSize') ?? PLAIN_SIZE)
  const ratio = lineRatio(font.family)
  const letters = (size * unit) / ratio
  const wrapped = scaled || valueOf(object, 'TextWrapped', 'bool') === true
  const lines = robloxLines(font, text, wrapped ? room.width / letters : Infinity)
  const widest = lines.reduce((most, line) => Math.max(most, line.width), 0) * letters
  const align = HORIZONTAL[valueOf(object, 'TextXAlignment', 'token') ?? 2] ?? 'CENTER'
  // Text that is not wrapped runs out of its box, by its alignment, where a design would break it.
  const width = wrapped ? room.width : Math.max(room.width, Math.ceil(widest) + 1)
  if ((valueOf(object, 'TextTruncate', 'token') ?? 0) !== 0 && widest > room.width)
    leftOut.add('Text that is cut short is shown whole', object)
  const tint = tintOf(object, hint !== '')
  const opacity = opacityOf(object, 'TextTransparency')
  const stroke = strokeObject(object, 'text')
  const outline = stroke
    ? strokeFrom(stroke, { size: room, whole: size * unit, unit, leftOut })
    : legacyOutline(object, unit)
  return {
    box: {
      x: room.x - (width - room.width) * SHARES[align],
      y: room.y,
      width,
      height: room.height
    },
    stroke: outline.saved,
    // A hint, or a text whose tags are not shown, has no text to go back.
    saved: { fits: scaled, wraps: wrapped, partial },
    props: {
      text: withSoftBreaks(text, lines),
      fontFamily: family,
      fontWeight: font.weight,
      italic: font.italic,
      fontSize: letters,
      lineHeight: { value: size * unit * spacing, unit: 'PIXELS' },
      textAlignHorizontal: align,
      textAlignVertical: VERTICAL[valueOf(object, 'TextYAlignment', 'token') ?? 1] ?? 'CENTER',
      textAutoResize: 'NONE',
      fills:
        opacity > 0
          ? [paintUnder(activeModifier(object, 'UIGradient'), tint, opacity, room, leftOut)]
          : [],
      // Roblox puts the outline outside the letters whatever its setting says.
      strokes: outline.strokes.map((each) => ({ ...each, align: 'OUTSIDE' }))
    }
  }
}

/** The one-pixel outline a text had before `UIStroke`. */
function legacyOutline(object: ReadObject, unit: number): ReadStroke {
  const opacity = opacityOf(object, 'TextStrokeTransparency', 1)
  if (opacity <= 0) return { strokes: [], saved: 'fixed' }
  const { r, g, b } = valueOf(object, 'TextStrokeColor3', 'Color3') ?? { r: 0, g: 0, b: 0 }
  return {
    strokes: [
      {
        type: 'SOLID',
        color: { r, g, b, a: 1 },
        opacity,
        visible: true,
        weight: unit,
        align: 'OUTSIDE',
        join: 'ROUND'
      }
    ],
    saved: 'border'
  }
}

/** How much room an object's text takes, for one that is as large as it. */
export function textRoom(object: ReadObject, widest: number): { width: number; height: number } {
  const text = shownText(object) || hintOf(object)
  if (text === '') return { width: 0, height: 0 }
  const { font } = faceOf(object, new LeftOut())
  const size = Math.min(TALLEST_TEXT, numberOf(object, 'TextSize') ?? PLAIN_SIZE)
  const letters = size / lineRatio(font.family)
  const wrapped = valueOf(object, 'TextWrapped', 'bool') === true
  const lines = robloxLines(font, text, wrapped ? widest / letters : Infinity)
  return {
    width: Math.ceil(lines.reduce((most, { width }) => Math.max(most, width), 0) * letters),
    height: Math.ceil(lines.length * size * (numberOf(object, 'LineHeight') ?? 1))
  }
}
