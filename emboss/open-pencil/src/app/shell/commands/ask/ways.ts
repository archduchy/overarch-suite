/**
 * Which way a text goes on something that has two: undo or redo, show or hide, in or out. The
 * words of both ways are often the same but for one, so matching words alone cannot tell them
 * apart.
 */

/** 1 for the first way of a pair, -1 for the other. */
export type Way = 1 | -1

/** For each pair a text says something about, which of the two it means. */
export type Ways = ReadonlyMap<string, Way>

interface Pair {
  name: string
  /** Looked for first; what it finds says nothing more about the other way. */
  one: RegExp
  other: RegExp
}

/** What turns the next word into its opposite: "not bold", "don't hide it", "too dark". */
const REVERSED = String.raw`(?:(?:not|dont|do not|doesnt|isnt|never|stop|stopped|without|too|less|no|remove|turn off|switch off|get rid of) (?:(?:want|need|like|to|be|being|it|this|the|my|a|so|that|them|these|those|from|any|way) ){0,3})?`

/** The cues as whole words, with what turns them around in front. */
const cue = (words: string): RegExp => new RegExp(` (${REVERSED})(?:${words})(?= )`, 'g')

const PLACE_TO_KEEP = '(?:computer|laptop|pc|desktop|phone|device|usb|folder|gallery|camera)'
const PICTURE = '(?:picture|pic|image|photo|png|jpe?g|pdf|svg|file)'

const PAIRS: readonly Pair[] = [
  {
    name: 'undo',
    other: cue('undo|undoing|revert|reverse'),
    one: cue(
      'redo|redoing|undone|undid|undo (?:(?:the|my|that|last|an) )*undo|undo (?:it )?too (?:much|many|far|often)|undo one too many'
    )
  },
  {
    name: 'show',
    one: cue('show|shows|showing|unhide|reveal|visible|bring back|get back'),
    other: cue('hide|hides|hiding|invisible')
  },
  {
    name: 'bring in',
    one: cue(
      `import|importing|upload|uploading|insert|place|from (?:(?:my|the|a) )?${PLACE_TO_KEEP}|(?:in|on)to (?:here|this|my (?:design|page|drawing)|the (?:design|page|canvas|drawing|app))`
    ),
    other: cue(
      `export|exporting|exports|download|downloading|(?:on|onto|to) (?:(?:my|the|a) )?${PLACE_TO_KEEP}|(?:as|into) (?:(?:a|an) )?${PICTURE}`
    )
  },
  {
    name: 'big',
    one: cue(
      'big|bigger|biggest|large|larger|enlarge|enlarged|grow|huge|increase|increased|raise|higher'
    ),
    other: cue(
      'small|smaller|smallest|shrink|shrunk|tiny|tinier|reduce|reduced|decrease|decreased|lower'
    )
  },
  {
    name: 'thick',
    one: cue('bold|bolder|thick|thicker|fat|fatter|heavier|chunky|chunkier'),
    other: cue('thin|thinner|unbold|slimmer|skinny|skinnier')
  },
  {
    name: 'front',
    // Something that is behind should come to the front, and what covers something should go back.
    one: cue(
      'to (?:the )?(?:very )?(?:front|top)|(?<!(?:is|its) )(?:in front|on top)|frontmost|forward|forwards|above|(?:is|its|hiding|hidden|hides|stuck|lost|went|gone) (?:behind|under|underneath|beneath)|covered'
    ),
    other: cue(
      '(?:is|its) (?:in front|on top)|behind|to (?:the )?(?:very )?(?:back|bottom)|in the back|at the back|under|underneath|beneath|below|backward|backwards|backmost|covering|covers'
    )
  },
  {
    name: 'closer',
    one: cue(
      'zoom out too (?:much|far)|too far (?:away|out)|zoom (?:\\w+ )?in|closer|nearer|magnify'
    ),
    other: cue(
      'zoom (?:\\w+ )?out|zoomed (?:\\w+ )?in|too far in|close up|further|farther|further away|far out|close'
    )
  },
  {
    name: 'dark',
    one: cue('dark|darker|night'),
    other: cue('light|lighter|bright|brighter')
  },
  {
    name: 'left',
    one: cue('left'),
    other: cue('right(?! (?:now|click|way|size|thing|place))')
  },
  {
    name: 'top',
    one: cue('(?:top|tops)(?! of)'),
    other: cue('bottom|bottoms')
  },
  {
    name: 'across',
    one: cue('horizontal|horizontally|sideways|side by side|across|left to right'),
    other: cue(
      'vertical|vertically|upside down|on its head|up and down|top to bottom|above and below'
    )
  },
  {
    name: 'next',
    one: cue('next'),
    other: cue('previous|prev|last (?:page|tab|frame)|(?:page|tab) before')
  },
  {
    name: 'apart',
    one: cue(
      'ungroup|ungrouping|ungrouped|take (?:\\w+ ){0,3}apart|split (?:\\w+ ){0,2}group|(?:break|split|pull) (?:\\w+ ){0,2}(?:up|apart)|separate|stuck (?:together|as one)|remove (?:the |this |a )?group'
    ),
    other: cue('group|grouped|grouping|together|join|combine|glue|as one|merge')
  },
  {
    name: 'remove',
    one: cue(
      'remove|removing|delete|deleting|erase|get rid|rid of|take (?:\\w+ ){0,3}(?:off|away)|turn (?:\\w+ ){0,3}off|turn off|switch off|no more|without'
    ),
    other: cue('add|adding|put|insert|new|create|draw|give|another|start')
  },
  {
    name: 'save',
    // Colours that are kept in a list, and not to be thrown away with the changes.
    one: cue('save|saves|saving|saved colou?rs?'),
    other: cue('discard|discarding')
  },
  {
    name: 'solid',
    one: cue('solid|opaque'),
    other: cue('see through|seethrough|transparent|translucent|faded|fainter')
  },
  {
    name: 'close',
    one: cue('close|shut|exit|quit'),
    other: cue('open|opening|reopen|load')
  },
  {
    name: 'paste',
    one: cue('paste|pasting|put (?:\\w+ ){0,3}copied'),
    other: cue('copy|copying')
  }
]

/** Words for taking something away, as a wish and as what has happened. */
const TAKE_AWAY =
  '(?:delete|remove|erase|discard|clear|cut|bin|wipe|get rid|throw (?:\\w+ )?away|take (?:\\w+ )?away|rub (?:\\w+ )?out)'
const TAKEN_AWAY =
  '(?:deleted|removed|erased|discarded|cleared|binned|trashed|wiped|got rid|(?:threw|thrown) (?:\\w+ )?away|(?:took|taken) (?:\\w+ )?away|rubbed (?:\\w+ )?out)'
/** "I want it deleted" and "it should be deleted" are wishes all the same. */
const STILL_WISHED = String.raw`(?<! be)(?<! (?:want|need|like|get|have) (?:it|this|that|them|these|those|all|everything|(?:the|my) \w+))`
/** "I deleted something", "my text got deleted", "I did not mean to delete it". */
const REPORT = new RegExp(
  `${STILL_WISHED} ${TAKEN_AWAY} | i (?:(?:just|accidentally|have|did) )*cut |(?: by (?:accident|mistake) | accidentally | (?:didnt|did not) (?:mean|want) )`
)
const WISH = new RegExp(` ${TAKE_AWAY} `)
const SPEAKS_OF_IT = new RegExp(` (?:${TAKE_AWAY}|${TAKEN_AWAY}) `)

/**
 * Whether taking away is asked for or told of. Who tells that something was deleted wants it back,
 * and must not be led to deleting more.
 */
function wayOfTakingAway(text: string): Way | undefined {
  if (REPORT.test(text) && SPEAKS_OF_IT.test(text)) return -1
  return WISH.test(text) ? 1 : undefined
}

/** Reads which way a text goes, from its words with one space between them. */
export function waysOf(words: readonly string[]): Ways {
  const ways = new Map<string, Way>()
  if (words.length === 0) return ways
  const text = ` ${words.join(' ')} `
  for (const { name, one, other } of PAIRS) {
    const said = new Set<Way>()
    const heard = (way: Way, not: Way) => (_: string, reversed: string) => {
      said.add(reversed === '' ? way : not)
      return ' '
    }
    text.replace(one, heard(1, -1)).replace(other, heard(-1, 1))
    const [way] = said
    if (said.size === 1) ways.set(name, way)
  }
  const takingAway = wayOfTakingAway(text)
  if (takingAway) ways.set('take away', takingAway)
  return ways
}

/** Whether two texts go opposite ways on anything both speak of. */
export function goAgainst(a: Ways, b: Ways): boolean {
  for (const [name, way] of a) {
    const theirs = b.get(name)
    if (theirs !== undefined && theirs !== way) return true
  }
  return false
}

/** Whether some of these go opposite ways on something that what was typed leaves open. */
export function goBothWays(answers: readonly Ways[], typed: Ways): boolean {
  const seen = new Map<string, Way>()
  return answers.some((ways) =>
    [...ways].some(([name, way]) => {
      if (typed.has(name)) return false
      const before = seen.get(name)
      seen.set(name, way)
      return before !== undefined && before !== way
    })
  )
}
