// Who may talk to the local servers. Pure checks, so the tests can cover them one by one.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

/** A page reached under any other name (DNS rebinding) carries that name here. */
export function hostAllowed(host, port) {
  return host === `127.0.0.1:${port}`
}

/**
 * Whether a browser request comes from the app's own page or from the person opening it. Browsers
 * set these headers themselves, so a website cannot leave them out or fake them.
 */
export function fetchSiteAllowed(headers, origin) {
  const site = headers['sec-fetch-site']
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return false
  return headers.origin === undefined || headers.origin === origin
}

/**
 * The two things a page of another origin may load, neither of them secret: the editor's own
 * script files, which the code panel's sandbox frame (an origin of its own) runs, and the page a
 * sign-in the person started returns to.
 */
export function openToOtherOrigins(url, headers) {
  const path = url.split(/[?#]/, 1)[0]
  const asScript = headers['sec-fetch-dest'] === 'script' && headers['sec-fetch-mode'] === 'no-cors'
  if (/^\/assets\/[\w.-]+\.js$/.test(path)) return asScript
  return (
    /^\/oauth\/[\w-]+\.html$/.test(path) &&
    headers['sec-fetch-mode'] === 'navigate' &&
    headers['sec-fetch-dest'] === 'document'
  )
}

/**
 * The stricter check for the token: no other website's script passes. A program can write any
 * headers it likes, so this comes on top of the window's pass, never instead of it.
 */
export function ownPageOnly(headers, origin) {
  return (
    headers['sec-fetch-site'] === 'same-origin' &&
    headers.origin === origin &&
    /^application\/json\b/.test(headers['content-type'] ?? '')
  )
}

export function secretsMatch(given, expected) {
  const digest = (text) => createHmac('sha256', 'compare').update(String(text)).digest()
  return timingSafeEqual(digest(given), digest(expected))
}

/** What the server answers to prove it is ours, before anyone sends it the token. */
export function helloProof(token, nonce) {
  return createHmac('sha256', token).update(`emboss-hello:${nonce}`).digest('hex')
}

/**
 * How the window, the launcher and Claude's connector show that they hold the secret, and the server
 * that it does, without either ever sending it. Whoever asks says hello first; the answer carries a
 * seal over the port, the asker's own number and the run, which is new with each start. Only then comes
 * the request, signed for this port, run, method and address; and its answer is signed too. So what
 * another program on the port gets to see opens nothing: not here, and not after the next start.
 * The window has the same in `launcher/window/proof.cjs`.
 */
export const PROOF_HEADER = 'x-emboss-proof'
/** What the window sends to the MCP port in place of the token its page put there. */
export const TOKEN_LEFT_OUT = 'Bearer left-out'

/** What the window signs with. It gets this in its order, and it opens nothing of the launcher's. */
export const windowKey = (token) => createHmac('sha256', token).update('emboss-window-key').digest('hex')
/** What the launcher and the connector sign with. */
export const launcherKey = (token) => createHmac('sha256', token).update('emboss-launcher-key').digest('hex')

const sign = (key, ...parts) => createHmac('sha256', key).update(parts.join('\n')).digest('hex')
export const newRun = () => randomBytes(16).toString('hex')
export const helloSeal = (key, port, nonce, run) => sign(key, 'hello', port, nonce, run)
export const signAsk = (key, { port, run, nonce, method, path }) =>
  `${run}.${nonce}.${sign(key, 'ask', port, run, nonce, method, path)}`
export const signAnswer = (key, { port, nonce, path }) => `${nonce}.${sign(key, 'answer', port, nonce, path)}`

/**
 * Who signed a request, by `keys` (`{ window, launcher }`): `{ by, answer, isOld }`, or null when
 * nobody did. `answer` belongs on the answer; `isOld` says it was meant for a run before this one.
 */
export function readAsk(keys, { headers, method, url }, port, run) {
  const given = headers[PROOF_HEADER]
  const [, itsRun, nonce] = /^([0-9a-f]{32})\.([0-9a-f]{32})\.[0-9a-f]{64}$/.exec(given ?? '') ?? []
  if (!nonce) return null
  const ask = { port, run: itsRun, nonce, method, path: url }
  const by = Object.keys(keys).find((name) => secretsMatch(given, signAsk(keys[name], ask)))
  return by ? { by, answer: signAnswer(keys[by], ask), isOld: itsRun !== run } : null
}

const TOOL_NAME = /^[a-z0-9_:-]{1,128}$/

/** The page's tool settings, or null when they are not exactly that. */
export function parseMCPSettings(value) {
  if (typeof value !== 'object' || value === null) return null
  const { disabledTools, scope } = value
  if (scope !== 'document' && scope !== 'selection') return null
  if (!Array.isArray(disabledTools) || disabledTools.length > 512) return null
  if (!disabledTools.every((name) => typeof name === 'string' && TOOL_NAME.test(name))) return null
  return { disabledTools: [...new Set(disabledTools)].sort(), scope }
}

const TICKET_MS = 120_000

/**
 * One-time tickets for the pages this account opens, for a window or for the editor without one:
 * each works once, within two minutes.
 */
export function createTickets(now = Date.now) {
  const open = new Map()
  const forgetOld = () => {
    for (const [ticket, { until }] of open) if (until <= now()) open.delete(ticket)
  }
  return {
    issue(kind) {
      forgetOld()
      const ticket = randomBytes(32).toString('hex')
      open.set(ticket, { kind, until: now() + TICKET_MS })
      return ticket
    },
    /** What the ticket was issued for, or null when it is not valid any more. */
    redeem(ticket) {
      forgetOld()
      const kind = open.get(ticket)?.kind ?? null
      open.delete(ticket)
      return kind
    }
  }
}

const PASS_COOKIE = 'emboss-window'

/**
 * What a window keeps after its ticket, made from the token so that it outlives a restart of the
 * server. Page scripts cannot read it, and the browser sends it nowhere but to `path`.
 */
const windowPass = (token) => createHmac('sha256', token).update('emboss-window').digest('hex')

export function passCookie(token, path) {
  const days = 400
  return `${PASS_COOKIE}=${windowPass(token)}; Path=${path}; Max-Age=${days * 86_400}; HttpOnly; SameSite=Strict`
}

const pageProof = (token, page) => createHmac('sha256', token).update(`emboss-page:${page}`).digest('hex')

/**
 * What the one page that is the editor shows with everything it asks. Made from the token, so that
 * a window goes on when the server ended and another started.
 */
export const pagePass = (token, page) => `${page}.${pageProof(token, page)}`

/** The page a pass was made for, or null. */
export function passedPage(token, pass) {
  const [page, proof] = String(pass ?? '').split('.')
  return isPageId(page) && secretsMatch(proof ?? '', pageProof(token, page)) ? page : null
}
export const isPageId = (value) => typeof value === 'string' && /^[\w-]{8,64}$/.test(value)

const cookiesOf = (headers) => (headers.cookie ?? '').split(';').map((cookie) => cookie.trim())

/**
 * Tells the page, and the server with each of its requests, whether it runs without a window. It
 * guards nothing; the editor reads it (`runsHidden`). It lasts as long as that browser runs.
 */
export const editorCookie = (isHidden) =>
  `emboss_editor=${isHidden ? 'hidden' : 'window'}; Path=/; SameSite=Strict`
export const isHiddenEditor = (headers) => cookiesOf(headers).includes('emboss_editor=hidden')

export function holdsPass(headers, token) {
  const given = cookiesOf(headers).filter((cookie) => cookie.startsWith(`${PASS_COOKIE}=`))
  return given.some((cookie) => secretsMatch(cookie.slice(PASS_COOKIE.length + 1), windowPass(token)))
}
