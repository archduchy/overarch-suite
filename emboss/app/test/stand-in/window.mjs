// Stands in for Emboss's own window. It reads its order with the window's own `order.cjs`, holds the
// profile the same way, and does what the file `mode` beside its program says, a word for each start:
// `ready`, `fail`, `die`, `busy` (profile in use), `hang` or `linger` (lets go of the profile,
// then of its database, and is gone some seconds later); the last word goes on. With a window it
// stays until there is a file `close`.
import { appendFileSync, closeSync, constants, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const { EXIT, check, readLine, say, whenServerIsGone } = createRequire(import.meta.url)('../../launcher/window/order.cjs')
/** Of libuv: nobody else may open it, and Windows deletes it with the program. */
const [ALONE, TEMPORARY] = [0x10000000, 0x40]
const at = (name) => join(dirname(process.env.STAND_IN_FOR), name)
const args = process.argv.slice(2)
const note = (said) => appendFileSync(at('starts'), `${JSON.stringify(said)}\n`)

const [mode, ...later] = readFileSync(at('mode'), 'utf8').split(' ')
if (later.length > 0) writeFileSync(at('mode'), later.join(' '))
const line = readLine()
const order = check(line)
const strange = Object.keys(process.env).filter((name) => /^(ELECTRON_|NODE_OPTIONS$)/i.test(name))
note({ mode, pid: process.pid, args, order: JSON.parse(line), strange })

say('')
if (mode === 'die') process.exit(5)
if (mode === 'busy') process.exit(EXIT.inUse)
if (mode === 'hang') setTimeout(() => {}, 60_000)
else if (mode === 'fail') {
  say('failed no screen é')
  process.exitCode = EXIT.broken
} else open()

function open() {
  const profile = args.find((arg) => arg.startsWith('--user-data-dir=')).split('=')[1]
  let lock
  try {
    lock = openSync(join(profile, 'lockfile'), constants.O_CREAT | constants.O_RDWR | ALONE | TEMPORARY)
  } catch {
    process.exit(EXIT.inUse)
  }
  const database = join(profile, 'Default', 'Local Storage', 'leveldb')
  mkdirSync(database, { recursive: true })
  const data = openSync(join(database, 'LOCK'), constants.O_CREAT | constants.O_RDWR | ALONE)
  say(`ready ${process.pid}`)
  const end = () => {
    note({ mode: 'closed' })
    if (mode !== 'linger') process.exit(EXIT.usual)
    closeSync(lock)
    setTimeout(() => {
      note({ mode: 'let go' })
      closeSync(data)
    }, 1_000)
    setTimeout(() => process.exit(EXIT.usual), 5_000)
  }
  if (order.isHidden) whenServerIsGone(end)
  else setInterval(() => existsSync(at('close')) && end(), 50)
  // Never left behind by a test that failed.
  setTimeout(end, 60_000)
}
