import { compact } from 'es-toolkit'

/** Words that say nothing about what is wanted, as in "how do I make the ... please". */
export const FILLER: ReadonlySet<string> = new Set(
  (
    'a an the this that these those it its i im id me my mine we you your he she they them ' +
    'is am are was be been do does did doing how can could would should will may to of for with and ' +
    'or so then just not dont didnt isnt their his her still each while two exactly own bit bits part ' +
    'please pls plz thanks thank hi hello hey want wants wanna need needs like ' +
    'make makes making let get gets put puts set give want try trying some any thing things ' +
    'something stuff there here now really very little have has got where which what when why if ' +
    'add create creates at by from as about gonna able possible way also too ' +
    'ive youve youre theyre hes shes thats whats lets theres ill'
  ).split(' ')
)

/** Filler that tells nothing even where the rest of the filler counts. */
export const NOISE: ReadonlySet<string> = new Set(
  'a an the this that these those it its i im my mine me please pls plz hi hello hey'.split(' ')
)

/** Words for what the app does not have, so that none is taken for a slip of another word. */
export const NOT_HERE: ReadonlySet<string> = new Set(
  'print printer printing sound sounds music song video film email mail table tables chart charts'.split(
    ' '
  )
)

/**
 * Words that mean the same here, each list under the word it stands for. The first is the word
 * phrases are matched by; it may appear in only one list, and so may every other.
 */
export const SAME_WORDS: readonly string[] = [
  'colour color colors colours coloured colored colouring coloring paint tint hue dye ' +
    'red blue green yellow orange purple pink brown grey gray turquoise gold silver',
  'recolour recolor',
  'picture pictures pic pics image images img photo photos photograph foto selfie',
  'delete remove erase trash bin discard rid',
  'round rounded rounder rounding curvy soft softer smooth smoother',
  'corner corners',
  'shadow shadows shade',
  'transparent transparant translucent seethrough',
  'big bigger biggest larger large enlarge grow huge increase',
  'small smaller smallest shrink tiny reduce decrease',
  'size sizes dimensions',
  'resize resizing',
  'centre center centred centered centering centring',
  'middle mid',
  'border borders edging',
  'outline outlines contour',
  'text texts word words writing sentence paragraph caption',
  'write type typing',
  'letter letters character characters',
  'circle circles',
  'square squares',
  'rotate rotated rotating rotation',
  'turn turned turning',
  'copy copied copying',
  'duplicate clone replicate',
  'line lines',
  'thick thicker thickness fat fatter chunky chunkier',
  'space spacing room gap gaps distance',
  'close closing shut',
  'undo undoing revert',
  'mistake error accident accidentally',
  'together',
  'screen screens display',
  'page pages',
  'background backdrop backgrounds',
  'friend friends mate classmate colleague colleagues someone somebody partner team others people sister brother mum mom dad',
  'button buttons btn',
  'icon icons',
  'move moving moved shift drag',
  'behind underneath below beneath under',
  'cover covers covered covering',
  'title titles heading headings headline',
  'share shares shared sharing',
  'top above',
  'everything all whole',
  'cannot cant unable',
  'find search searching',
  'lost gone disappeared vanished missing',
  'spelling spell typos typo',
  'keyboard keys key',
  'animate animated animating animation animations',
  'click clicked clicking clicks tap tapped tapping press pressed',
  'link links hyperlink',
  'language languages english spanish german french dutch',
  'tidy tidier neat neater',
  'organise organize',
  'equal equally even evenly same identical',
  'capitals capital caps uppercase',
  'slanted slanting lean leans leaning',
  'mirror mirrored',
  'name names',
  'version versions',
  'comment comments',
  'blurry blur blurred blurring',
  'dark darker',
  'light lighter bright brighter',
  'download downloading export exporting',
  'computer pc laptop desktop device',
  'draw drawing drawn',
  'lock locked',
  'hide hidden hiding',
  'show shown showing',
  'phone mobile smartphone',
  'squashed squash squished crammed cramped squeezed',
  'start begin beginning started',
  'jumble jumbled messy mess chaos',
  'wiggle wobble shake jump bounce',
  'smiley emoji emoticon',
  'through thru',
  'app program software',
  'sidebar sidebars panel panels bars',
  'yesterday monday tuesday wednesday thursday friday saturday sunday',
  'website web site webpage',
  'twin twins',
  'glue glued stick'
]

/** Endings a word may lose to be recognised, longest first. */
const ENDINGS = ['ings', 'ing', 'ies', 'ed', 'es', 's'] as const
const SHORTEST_STEM = 3

/** The word without a simple ending, so "shadows" and "shadow" are one: rough, but on both sides. */
export function stem(word: string): string {
  const ending = ENDINGS.find(
    (end) => word.endsWith(end) && word.length - end.length >= SHORTEST_STEM && !word.endsWith('ss')
  )
  if (!ending) return word.length > SHORTEST_STEM ? word.replace(/e$/, '') : word
  const base = word.slice(0, -ending.length)
  if (ending === 'ies') return `${base}y`
  // "cropped" and "crop", "flipping" and "flip".
  const doubled = ending !== 's' && ending !== 'es' && base.at(-1) === base.at(-2)
  return doubled ? base.slice(0, -1) : base.replace(/e$/, '')
}

const MEANINGS: ReadonlyMap<string, string> = new Map(
  SAME_WORDS.flatMap((line) => {
    const words = line.split(' ')
    return words.map((word) => [word, words[0]] as const)
  })
)

/** The same by their stems, so "removed" is "remove" without being listed. */
const STEMS: ReadonlyMap<string, string> = new Map(
  [...MEANINGS].toReversed().map(([word, meaning]) => [stem(word), meaning])
)

/** The word a typed one stands for, or its stem when it has no other. */
export function meaningOf(word: string): string {
  return MEANINGS.get(word) ?? STEMS.get(stem(word)) ?? stem(word)
}

/** Every spelling that has a meaning, for finding the one a slip of the fingers was aimed at. */
export const KNOWN_SPELLINGS: readonly string[] = [...MEANINGS.keys()]

/** The words of a text in lower case, without accents, signs, or the marks in "can't". */
export function wordsOf(text: string): string[] {
  const plain = text
    .normalize('NFKD')
    .replace(/\p{M}|['’`]/gu, '')
    .toLowerCase()
  return compact(plain.split(/[^\p{L}\p{N}%]+/u))
}

/** The words that carry meaning; all of them when a text is made of filler alone. */
export function tellingWords(text: string): string[] {
  const words = wordsOf(text)
  return words.filter((word) => !FILLER.has(word))
}
