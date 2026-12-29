/**
 * Whether a question about something that is on or off asks for it to be on. Asking for a thing,
 * or saying that it is gone, wants it on; only words against it want it off.
 */
import type { Way, Ways } from './ways'

type Reader = (text: string, ways: Ways) => boolean | undefined

const isOne = (way: Way | undefined): boolean | undefined =>
  way === undefined ? undefined : way === 1

const TURNED_OFF = / (?:turn|switch|take|put|shut) (?:\w+ ){0,4}off /
/** "The grid is off" is told by who misses it. */
const IS_OFF = / (?:is|are|its|went|got) (?:\w+ )?off /
const MISSED =
  / (?:there (?:is |are )?no|theres no|why no|where|gone|missing|lost|disappeared|vanished|(?:cannot|cant|can not|dont|do not) (?:\w+ )?(?:see|find)|not (?:showing|visible|there|on)|back) /
const WISHED_GONE = / (?:want|like|need|make) (?:\w+ ){0,4}(?:gone|off|away) /
const AGAINST =
  / (?:off|stop|no|not|dont|never|without|disable|hate|annoying|annoys|distracting|distracts|away|less|fewer|too many|too much|in the way) /

/** "Why does it not save by itself" and "it never snaps" are said by who wants it on. */
const NEGATED =
  '(?:doesnt|does not|didnt|did not|isnt|is not|arent|are not|wasnt|hasnt|has not|wont|will not)'
const WHY_NOT = new RegExp(
  ` (?:why|how come) (?:\\w+ ){0,5}(?:${NEGATED}|not|no|never|dont|cant|cannot|off|stopped) `
)
const NOT_DOING = new RegExp(
  ` (?:${NEGATED} |never \\w+(?:s|ed) |not (?:saving|working|on |snapping|checking))`
)
/** "Make sure it does not" and "why can I not turn it off" want it off all the same. */
const WISHED = / (?:want|need|like|prefer|wish|sure|so|make|should) /
const REACHES_FOR_OFF =
  / (?:stop|disable|hide|remove|away|gone|disappear|(?:turn|switch|shut) (?:\w+ ){0,4}off|off (?:the|this|it)|make (?:\w+ ){1,3}not) /

/** Whether the text complains that something does not happen. */
const isMissed = (text: string): boolean =>
  !REACHES_FOR_OFF.test(text) &&
  (WHY_NOT.test(text) || (NOT_DOING.test(text) && !WISHED.test(text)))

/** What most of these follow; a question that only names the thing asks for it. */
const usual: Reader = (text, ways) => {
  if (WISHED_GONE.test(text)) return false
  const removed = ways.get('remove')
  if (TURNED_OFF.test(text)) return removed === -1
  if (IS_OFF.test(text) || MISSED.test(text) || isMissed(text)) return true
  const shown = isOne(ways.get('show'))
  if (shown !== undefined) return shown
  if (removed === 1 || ways.get('close') === 1) return false
  return removed === -1 || !AGAINST.test(text)
}

const NOT_SAVED =
  / (?:off|(?:stop|dont|do not|never|no|not|without|disable) (?:\w+ ){0,3}(?:save|saves|saving|autosave|autosaving|auto)) /
/** "I do not have to save", "without me saving", "so I never forget to save". */
const SAVES_FOR_ME =
  / (?:(?:dont|do not|not|never|without) (?:\w+ )?(?:have to|having to|need to|forget to|remember to)|without (?:me|my)|no need to) (?:\w+ ){0,2}(?:save|saving)(?! (?:automatically|by itself|on its own)) /
const TURNED_ON = /(?<! (?:not|dont|never)) (?:turn|switch|put) (?:\w+ ){0,4}on /
const ONLY_DRAWING =
  / (?:full ?screen|(?:only|just|nothing but) the (?:drawing|design|page|canvas)|distractions?|more (?:room|space)) /
const LEAVES = / (?:exit|leave|stop|end|no|not|dont|off|close|quit|get out|out of) /
const TOO_MUCH = / (?:too|so many|fewer|less|easy|easier|hide|extra|simpler|complicated|confusing) /
const NOT_SIMPLE =
  / (?:exit|leave|stop|end|no|not|dont|off|quit|disable|full|advanced|more|missing) /
const UNLOCKED =
  / (?:unlock(?:ed|ing)?|(?:not|dont|do not|isnt|stop|no|remove|without|off) (?:\w+ ){0,3}lock(?:ed|ing)?|(?:is|its|are|was|got|stays?|why) (?:\w+ ){0,2}locked|(?<!so i |so it |so that i |so that it |make sure i )(?:cannot|cant|can not|wont|will not) (?:\w+ )?(?:move|pick|select|click|drag|edit|change)|(?<!dont |do not |not |never )let me (?:move|pick|select|click|drag|edit|change)) /
const GONE_FOR_NOW = / (?:for now|out of sight|(?:put|take) (?:\w+ ){0,2}away) /
const UPRIGHT = / (?:straight|upright|normal) /
const RED_LINES = / (?:red|squiggly|wavy) /
const JUMPS = / (?:jump|jumps|jumping|sticks|sticking|pulls|pulling) /

/** The things that are spoken of in words of their own. */
const READERS: Readonly<Record<string, Reader>> = {
  autosave: (text, ways) => {
    if (TURNED_ON.test(text) || SAVES_FOR_ME.test(text)) return true
    if (!TURNED_OFF.test(text) && (IS_OFF.test(text) || isMissed(text))) return true
    return ways.get('remove') !== 1 && !NOT_SAVED.test(text)
  },
  'toggle-ui': (text, ways) => (ONLY_DRAWING.test(text) ? LEAVES.test(text) : usual(text, ways)),
  // On is the short editor, so what it hides is what "hide the extra tools" is about.
  'simple-mode': (text) => {
    if (/ simple /.test(text)) return !NOT_SIMPLE.test(text)
    return TOO_MUCH.test(text) || !NOT_SIMPLE.test(text)
  },
  'snap-objects': (text, ways) => !JUMPS.test(text) && usual(text, ways),
  'text.spell-check': (text, ways) =>
    ways.has('show') || !RED_LINES.test(text) ? usual(text, ways) : false,
  'text.bold': (text, ways) => isOne(ways.get('thick')) ?? usual(text, ways),
  'text.italic': (text, ways) => !UPRIGHT.test(text) && usual(text, ways),
  // "Stop it moving" locks a layer, and "it is locked" is said by who wants to move it.
  'selection.toggleLock': (text) => !UNLOCKED.test(text),
  // Show and hide are one command, so words for neither leave it to do the other of the two.
  'selection.toggleVisibility': (text, ways) => {
    if (GONE_FOR_NOW.test(text) || WISHED_GONE.test(text)) return false
    const shown = isOne(ways.get('show'))
    return shown ?? (MISSED.test(text) ? true : undefined)
  }
}

/** One of several, of which picking another is how to turn it off. */
export const isChoice = (id: string): boolean =>
  /^(?:theme|view-pixel-preview)-/.test(id) && id !== 'view-pixel-preview-scale'

/** Whether the words want this on; undefined when they leave it open. */
export function wantedOn(id: string, words: readonly string[], ways: Ways): boolean | undefined {
  if (isChoice(id)) return true
  return (READERS[id] ?? usual)(` ${words.join(' ')} `, ways)
}
