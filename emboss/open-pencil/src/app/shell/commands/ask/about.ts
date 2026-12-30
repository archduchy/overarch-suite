/**
 * What an answer is about: the app itself, what is drawn in it, or making something new. The words
 * for these are the same, as in "make it bigger" and "bigger menus", so an entry says which it is.
 */
import { meaningOf } from './words'

/** Answers that change how Emboss itself looks and speaks, and nothing in the design. */
const ABOUT_APP: ReadonlySet<string> = new Set([
  'settings',
  'show.app-colour',
  'show.app-size',
  'show.language',
  'show.my-name',
  'theme-auto',
  'theme-dark',
  'theme-light'
])

/** Answers that only ever add something, so never what "remove the star" asks for. */
const MAKES =
  /^(?:ask\.button|insert-icon|place|tool\.(?:TEXT|RECTANGLE|ELLIPSE|LINE|ARROW|POLYGON|STAR|PEN|PENCIL|FRAME|SECTION|STICKY|CONNECTOR|SHAPE_WITH_TEXT))$/

export const isAboutApp = (id: string): boolean => ABOUT_APP.has(id)
export const onlyMakes = (id: string): boolean => MAKES.test(id)

/** What people draw and then speak of. A screen may be the one they look at, so it is not here. */
const DRAWN: ReadonlySet<string> = new Set(
  (
    'text letter title picture icon logo button box card square rectangle circle oval triangle star ' +
    'line arrow shape object layer frame group border outline background page design drawing poster'
  )
    .split(' ')
    .map(meaningOf)
)
/** "Make it white": something that was picked, and not the app, which is called by its name. */
const POINTED_AT = / (?:make|making|made|paint|colour|color) (?:it|this|that|these|those|them) /
/** The app and its parts by name. "My app" is what somebody designs here. */
const NAMES_APP =
  /(?<! my) (?:app|apps|application|program|software|emboss|editor|interface|menus?|panels?|sidebars?|toolbars?|mode|theme) /

/** Whether a text speaks of something in the design and not of the app. */
export function isAboutDrawing(words: readonly string[]): boolean {
  const text = ` ${words.join(' ')} `
  if (NAMES_APP.test(text)) return false
  return POINTED_AT.test(text) || words.some((word) => DRAWN.has(meaningOf(word)))
}
