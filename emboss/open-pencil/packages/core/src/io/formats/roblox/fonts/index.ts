import { normalizeFontFamily } from '@open-pencil/scene-graph/font-style'

import { ROBLOX_FONTS, type RobloxFontFamily, type RobloxFontMetrics } from './metrics'

export type { RobloxFontFamily } from './metrics'

/** Families whose Roblox name is not theirs, or that Roblox lacks, by the closest one it has. */
const CLOSEST: Readonly<Partial<Record<string, RobloxFontFamily>>> = {
  inter: 'BuilderSans',
  poppins: 'Montserrat',
  opensans: 'SourceSansPro',
  lato: 'SourceSansPro',
  sourcesans3: 'SourceSansPro',
  notosans: 'SourceSansPro',
  arial: 'Arimo',
  helvetica: 'Arimo',
  helveticaneue: 'Arimo',
  liberationsans: 'Arimo',
  segoeui: 'SourceSansPro',
  verdana: 'SourceSansPro',
  tahoma: 'SourceSansPro',
  outfit: 'Montserrat',
  raleway: 'Montserrat',
  quicksand: 'Nunito',
  varelaround: 'Nunito',
  nunitosans: 'Nunito',
  baloo2: 'FredokaOne',
  fredoka: 'FredokaOne',
  bebasneue: 'Oswald',
  anton: 'Oswald',
  impact: 'Oswald',
  comicneue: 'ComicNeueAngular',
  comicsansms: 'ComicNeueAngular',
  georgia: 'Merriweather',
  timesnewroman: 'Merriweather',
  playfairdisplay: 'Merriweather',
  lora: 'Merriweather',
  ptserif: 'Merriweather',
  notoserif: 'Merriweather',
  robotoserif: 'Merriweather',
  robotoslab: 'Merriweather',
  jetbrainsmono: 'RobotoMono',
  firacode: 'RobotoMono',
  sourcecodepro: 'RobotoMono',
  spacemono: 'RobotoMono',
  ibmplexmono: 'RobotoMono',
  couriernew: 'RobotoMono',
  consolas: 'Inconsolata'
}

const key = (family: string) => family.toLowerCase().replace(/[^a-z0-9]/g, '')

const BY_KEY: ReadonlyMap<string, RobloxFontFamily> = new Map(
  (Object.keys(ROBLOX_FONTS) as RobloxFontFamily[]).map((family) => [key(family), family])
)

/** A face of one of Roblox's built-in fonts, standing in for the design's. */
export interface RobloxFont {
  family: RobloxFontFamily
  weight: number
  italic: boolean
  /** The design's family, when Roblox has no font of that name. */
  replaces: string | null
  /** Whether the design's text is slanted and this family has no slanted face. */
  lostItalic: boolean
}

function closestWeight(weights: readonly number[], weight: number): number {
  return weights.reduce((best, each) =>
    Math.abs(each - weight) < Math.abs(best - weight) ? each : best
  )
}

/** The built-in Roblox font for a design's face: the same family where Roblox has it. */
export function robloxFont(designFamily: string, weight: number, italic: boolean): RobloxFont {
  const name = key(normalizeFontFamily(designFamily))
  const same = BY_KEY.get(name)
  const family = same ?? CLOSEST[name] ?? 'BuilderSans'
  const metrics: RobloxFontMetrics = ROBLOX_FONTS[family]
  return {
    family,
    weight: closestWeight(metrics.weights, weight),
    italic: italic && metrics.italic,
    replaces: same ? null : designFamily,
    lostItalic: italic && !metrics.italic
  }
}

/** A font's line, in ems: what Roblox's `TextSize` counts for a font of one em. */
export function lineRatio(family: RobloxFontFamily): number {
  return ROBLOX_FONTS[family].ascent + ROBLOX_FONTS[family].descent
}

/** How far below the top of its line a font's baseline stands, in ems. */
export function ascentRatio(family: RobloxFontFamily): number {
  return ROBLOX_FONTS[family].ascent
}

const FIRST_CHARACTER = 32
/** What a character outside the measured ones is taken to be wide: wide scripts fill an em. */
const UNKNOWN_ADVANCE = 0.62
const WIDE_CHARACTER = 0x2e80

function advanceOf(table: string, code: number): number {
  const at = (code - FIRST_CHARACTER) * 2
  if (at >= 0 && at < table.length) return Number.parseInt(table.slice(at, at + 2), 36) / 1000
  return code >= WIDE_CHARACTER ? 1 : UNKNOWN_ADVANCE
}

/** How wide Roblox draws `text` at a font size of one em, without kerning. */
export function robloxTextWidth(font: Pick<RobloxFont, 'family' | 'weight'>, text: string): number {
  const { advances }: RobloxFontMetrics = ROBLOX_FONTS[font.family]
  const measured = Object.keys(advances).map(Number)
  const table = advances[closestWeight(measured, font.weight)]
  let width = 0
  for (const character of text.normalize('NFD')) {
    // A combining accent stands on the letter before it.
    if (/\p{Mn}/u.test(character)) continue
    width += advanceOf(table, character.codePointAt(0) ?? FIRST_CHARACTER)
  }
  return width
}

/** Whether `name` is a built-in family by the name Roblox gives it. */
export const isRobloxFamily = (name: string): name is RobloxFontFamily =>
  Object.hasOwn(ROBLOX_FONTS, name)

/** The asset Studio loads a built-in family from. */
export function fontAsset(family: RobloxFontFamily): string {
  return `rbxasset://fonts/families/${family}.json`
}
