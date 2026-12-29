/**
 * Scores plain-background removal on the test pictures and prints a table. From packages/core:
 * `bun tests/images/background/score.ts [--aside | --second | --third] [--save <folder>] [name...]`. Pictures kept aside
 * are scored only with `--aside`, the second such set only with `--second`, and the scenes only with `--third`; tuning on them would
 * make their score worthless. `--save` writes
 * each picture before and after, side by side, and with its holes cleared too when it has any.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { removePlainBackground } from '#core/images/background/plain'

import { sheet } from './draw'
import { measure, passes, type Score } from './measure'
import { NEAR_COLOUR_PICTURES } from './near-colour'
import { makePicture, PICTURES } from './pictures'
import { SCENE_PICTURES } from './scenes'

const args = process.argv.slice(2)
const aside = args.includes('--aside')
const second = args.includes('--second')
const third = args.includes('--third')
const folder = args.includes('--save') ? args[args.indexOf('--save') + 1] : null
const names = args.filter((arg, index) => !arg.startsWith('--') && args[index - 1] !== '--save')

const print = (line: string) => process.stdout.write(`${line}\n`)
const percent = (share: number) => (share * 100).toFixed(2).padStart(6)
const shown = (score: Score | null) =>
  score
    ? `${percent(score.inside)} ${percent(score.outside)} ${percent(score.edge)} ${score.fringe.toFixed(1).padStart(5)}`
    : ' '.repeat(26)

const counts = { right: 0, all: 0, falseRefusals: 0, missedRefusals: 0, scenesAsked: 0 }
if (folder) mkdirSync(folder, { recursive: true })
print(
  `${'picture'.padEnd(28)}answer          inside outside  edge fringe  | holes too            ms`
)
for (const definition of [...PICTURES, ...NEAR_COLOUR_PICTURES, ...SCENE_PICTURES]) {
  if (Boolean(definition.aside) !== aside || Boolean(definition.second) !== second) continue
  if (Boolean(definition.third) !== third) continue
  if (names.length > 0 && !names.includes(definition.name)) continue
  const { picture, subject } = makePicture(definition)
  const start = performance.now()
  const result = removePlainBackground(picture)
  const time = performance.now() - start
  const done = result.status === 'done' ? result : null
  const score = done && measure(done.image, picture, subject, false)
  const cleared = done?.holes
    ? removePlainBackground(picture, { strength: 0.5, holes: true })
    : null
  const holes = cleared?.status === 'done' ? measure(cleared.image, picture, subject, true) : null
  const asks = done?.doubt !== null
  const good = score !== null && passes(score)
  let right = asks
  if (definition.expected === 'do') right = !asks && good
  if (definition.expected === 'careful') right = asks || good
  counts.all++
  if (right) counts.right++
  if (definition.expected === 'do' && asks) counts.falseRefusals++
  if (definition.expected === 'refuse' && !asks) counts.missedRefusals++
  if (definition.scene && done) counts.scenesAsked++
  let answer = 'done'
  if (result.status === 'refused') answer = `no:${result.reason}`
  else if (result.doubt) answer = `ask:${result.doubt}`
  print(
    `${right ? 'ok ' : 'BAD'} ${definition.name.padEnd(25)}${answer.padEnd(14)}${shown(score)}  | ${shown(holes)} ${Math.round(time)}`
  )

  if (folder) {
    const pictures = [picture, ...(done ? [done.image] : [])]
    if (cleared?.status === 'done') pictures.push(cleared.image)
    const suffix = done ? '' : '-refused'
    writeFileSync(join(folder, `${definition.name}${suffix}.png`), sheet(pictures))
  }
}
print(JSON.stringify(counts))
