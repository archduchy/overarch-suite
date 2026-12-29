// Ends a Firefox without a window. Nothing steers it from outside, since that would take an open port
// that any program could use. So its page holds a line to the server, and closes itself, which ends
// Firefox, when the server says so on that line, or when the line stays gone.
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'

/** How often the page looks at its line, and how many looks without one it takes. */
const LOOK_MS = 2_000
const LOOKS = 5

/** `address` is where the page holds its line, on this origin; `who` tells several apart. */
export function createFarewell(address) {
  /** Of this server alone: a page of the one before it has to go. */
  const id = randomBytes(16).toString('hex')
  const lines = new Map()
  const linkTo = (who) => `${address}?for=${id}.${who}`
  return {
    /** The script a page runs for it, for inside its HTML. */
    script: (who) => `<script>(() => {
  let line, missed = 0
  const hold = () => {
    line = new EventSource(${JSON.stringify(linkTo(who))})
    line.addEventListener('end', () => window.close())
  }
  hold()
  setInterval(() => {
    if (line.readyState === EventSource.OPEN) return void (missed = 0)
    if (++missed >= ${LOOKS}) return window.close()
    if (line.readyState === EventSource.CLOSED) hold()
  }, ${LOOK_MS})
})()</script>`,
    /** Who the line is from, or null when it is not one of this server's pages. */
    readLine(query) {
      const [given, who] = (new URLSearchParams(query).get('for') ?? '').split('.')
      return given === id && /^[a-z]+$/.test(who ?? '') ? who : null
    },
    hold(who, response) {
      response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
      response.write('retry: 1000\n\n')
      lines.set(response, who)
      const ping = setInterval(() => response.write(':\n\n'), 15_000)
      response.once('close', () => {
        clearInterval(ping)
        lines.delete(response)
      })
    },
    sayGoodbye(who) {
      for (const [response, whose] of lines) if (whose === who) response.write('event: end\ndata: {}\n\n')
    }
  }
}

/** The editor's page with that script first in it. */
export function pageWith(path, script) {
  const page = readFileSync(path, 'utf8')
  const head = /<head(\s[^>]*)?>/i
  return head.test(page) ? page.replace(head, (tag) => tag + script) : script + page
}
