// Emboss's server: the built editor, the project's MCP server beside it, and the rule for
// when both stop. It listens on 127.0.0.1 only and is started by `open.mjs`.
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

import { createCarryOver } from './carry-over.mjs'
import {
  APP_DIR, config, currentBuild, DATA_DIR, ensureDataDir, HOW_TO_ADD_A_FOLDER, moreFolders, ORIGIN, paths
} from './config.mjs'
import { createEditor } from './editor.mjs'
import { NeedsWindow, StartError, WindowFailed } from './errors.mjs'
import { createFarewell, pageWith } from './farewell.mjs'
import { createGivenFiles } from './given.mjs'
import {
  createTickets,
  editorCookie,
  fetchSiteAllowed,
  helloProof,
  helloSeal,
  holdsPass,
  hostAllowed,
  isHiddenEditor,
  isPageId,
  launcherKey,
  newRun,
  openToOtherOrigins,
  ownPageOnly,
  parseMCPSettings,
  pagePass,
  passCookie,
  passedPage,
  PROOF_HEADER,
  readAsk,
  secretsMatch,
  TOKEN_LEFT_OUT,
  windowKey
} from './guard.mjs'
import { startHidden } from './hidden.mjs'
import { createLinkBox } from './link.mjs'
import { lastFailure } from './own-window.mjs'
import { findFile, listFiles, sendFile } from './static-files.mjs'

const MAX_BODY = 70_000
/** The list of open documents, with their paths. */
const MAX_LIST = 2_000_000
const PRESENCE_PING_MS = 15_000
const SHUTDOWN_DEADLINE_MS = 8_000
/** With an editor to close first, which writes down what it has open. */
const LONG_SHUTDOWN_MS = 110_000
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Content-Security-Policy': "frame-ancestors 'self'; base-uri 'self'; object-src 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'Referrer-Policy': 'no-referrer'
}

const log = (text) => console.log(`${new Date().toISOString()} ${text}`)

function readToken() {
  if (existsSync(paths.token)) {
    const saved = readFileSync(paths.token, 'utf8').trim()
    if (/^[0-9a-f]{64}$/.test(saved)) return saved
  }
  // Kept between runs, so a window left open connects again after a restart.
  const token = randomBytes(32).toString('hex')
  writeFileSync(paths.token, token, { mode: 0o600 })
  return token
}

function readSettings() {
  try {
    const saved = parseMCPSettings(JSON.parse(readFileSync(paths.mcpSettings, 'utf8')))
    if (saved) return saved
    log('The saved tool settings are damaged, so every tool is on')
  } catch (error) {
    if (error.code !== 'ENOENT') log(`The saved tool settings could not be read, so every tool is on: ${error.message}`)
  }
  return { disabledTools: [], scope: 'document' }
}

ensureDataDir()
const build = currentBuild()
if (!build) {
  console.error('There is no build yet. Run: node build.mjs')
  process.exit(4)
}
const token = readToken()
const keys = { window: windowKey(token), launcher: launcherKey(token) }
/** Tells this start of the server from others, so that nothing signed for one is good for another. */
const thisRun = newRun()
/** Who signed which request (`readAsk`). */
const signers = new WeakMap()
const tickets = createTickets()
const links = createLinkBox()
const givenFiles = createGivenFiles(paths.givenFiles)
const files = listFiles(join(build.dir, 'web'))
// Both in this copy's own folder; otherwise the server makes one that all copies on this PC share.
process.env.OPENPENCIL_MCP_DISCOVERY_PATH = paths.discovery
process.env.OPENPENCIL_MCP_SOCKET = join(dirname(paths.discovery), 'mcp.sock')

/** What keeps the server alive: open windows, requests still running, and Claude at work. */
const use = {
  running: 0,
  /** Claude's calls that wait for the editor, and of those running. */
  held: 0,
  calls: 0,
  claudeUntil: 0,
  emptySince: Date.now(),
  graceMs: config.startGraceMs,
  /** Until when a window that got its ticket may still be on its way. */
  windowUntil: 0
}

const APP_ROUTE = '/__openpencil/app/'
const farewell = createFarewell(`${APP_ROUTE}stay`)
const carryOver = createCarryOver({ route: APP_ROUTE, farewell, log, hasWindow: build.hasWindow })
/** Whether the editor without a window runs in Firefox, whose page has to close itself. */
let closesItself = false
const logFailure = () => log(`Emboss's own window could not open: ${lastFailure()?.reason}`)

async function startEditor(makeUrl, stillNeeded) {
  const browser = await carryOver.ready()
  closesItself = browser.engine === 'firefox'
  return startHidden(browser, makeUrl, { stillNeeded, sayGoodbye: () => farewell.sayGoodbye('editor'), key: keys.window })
}
const editor = createEditor({
  ticketUrl: () => `${ORIGIN}${APP_ROUTE}enter?ticket=${tickets.issue('hidden')}`,
  running: () => use.calls,
  leaveMs: config.leaveMs,
  needsWindow: build.needsWindow,
  getReady: carryOver.ready,
  async start(makeUrl, stillNeeded) {
    try {
      return await startEditor(makeUrl, stillNeeded)
    } catch (error) {
      if (!(error instanceof WindowFailed)) throw error
      logFailure()
      // In a browser this time, if there is one.
      return stillNeeded() ? startEditor(makeUrl, stillNeeded) : null
    }
  },
  log
})

let stopping = false
let mcp = null
let mcpFailed = false
let settings = readSettings()
let mcpQueue = Promise.resolve()

const HELLO = /^hello\?n=[0-9a-f]{32}$/
/** Proves that this port is ours. What it answers is for this port alone, so no other program can pass it on. */
function sealFor(action, port, run) {
  const nonce = action.slice('hello?n='.length)
  return { run, seal: helloSeal(keys.window, port, nonce, run) }
}

/** Signs what the project's server answers to a page that opens a line to it. */
function signUpgrade(socket, answer) {
  socket.write = (data, ...rest) => {
    delete socket.write
    const isHead = typeof data === 'string' && data.startsWith('HTTP/1.1 101 ')
    return socket.write(isHead ? data.replace('\r\n', `\r\n${PROOF_HEADER}: ${answer}\r\n`) : data, ...rest)
  }
}

/** The token a signed request stands for, which the project's server wants to see. */
function tokenOf({ by }, headers) {
  if (by === 'window') return headers.authorization === TOKEN_LEFT_OUT ? token : null
  try {
    return JSON.parse(readFileSync(paths.discovery, 'utf8')).clientToken
  } catch {
    return null
  }
}

function putToken(request, value) {
  const authorization = `Bearer ${value}`
  request.headers.authorization = authorization
  const { rawHeaders } = request
  const at = rawHeaders.findIndex((name, index) => index % 2 === 0 && name.toLowerCase() === 'authorization')
  if (at === -1) rawHeaders.push('Authorization', authorization)
  else rawHeaders[at + 1] = authorization
}

/** Checks every MCP request's address before the project's server sees it, and notes its use. */
function guardMCP(server) {
  const run = newRun()
  for (const event of ['request', 'upgrade']) {
    const listeners = server.listeners(event)
    server.removeAllListeners(event)
    server.on(event, (request, ...rest) => {
      const { headers } = request
      const signer = readAsk(keys, request, config.mcpPort, run)
      // As if nobody were here, so that it is asked again, for this run.
      if (signer?.isOld) return request.socket.destroy()
      if (signer) {
        if (event === 'request') rest[0].setHeader(PROOF_HEADER, signer.answer)
        else signUpgrade(rest[0], signer.answer)
      }
      if (
        !hostAllowed(headers.host, config.mcpPort) ||
        (headers.origin !== undefined && headers.origin !== ORIGIN)
      ) {
        if (event === 'request') rest[0].writeHead(403).end()
        else rest[0].destroy()
        return
      }
      const action = request.url.startsWith(APP_ROUTE) ? request.url.slice(APP_ROUTE.length) : ''
      if (event === 'request' && request.method === 'GET' && HELLO.test(action)) {
        return json(rest[0], 200, { app: 'emboss', ...sealFor(action, config.mcpPort, run) })
      }
      const its = signer && tokenOf(signer, headers)
      if (its) putToken(request, its)
      const pass = () => {
        if (event === 'request' && !request.url.startsWith('/health')) trackMCP(request, rest[0])
        for (const listener of listeners) listener.call(server, request, ...rest)
      }
      if (event === 'request' && isClaudeCall(request) && editor.moving()) holdCall(rest[0], pass)
      else pass()
    })
  }
}

/** A call that works on documents, unlike the ones that only ask what there is. */
const isClaudeCall = ({ url, method, headers }) =>
  /^\/(mcp|rpc)\b/.test(url) && method === 'POST' && headers['x-emboss-passive'] !== '1'

/** Has a call wait while one editor gives way to another, so that it finds the documents open. */
function holdCall(response, pass) {
  use.held++
  void editor.steady().then(() => {
    use.held--
    if (response.destroyed) return
    // Not run, so that whoever sent it can send it to the next server.
    if (stopping) response.writeHead(503).end()
    else pass()
  })
}

function trackMCP(request, response) {
  // An open event stream is a client listening, not one at work.
  if (request.method === 'GET' && request.url.startsWith('/mcp')) return
  // The page asks every two seconds whether its saved files changed; that is nobody at work.
  const passive =
    request.headers['x-emboss-passive'] === '1' || request.headers.origin === ORIGIN
  const isClaude = isClaudeCall(request)
  use.running++
  if (isClaude) use.calls++
  response.once('close', () => {
    use.running--
    if (isClaude) use.calls--
    if (!passive) use.emptySince = Date.now()
    if (isClaude) use.claudeUntil = Date.now() + config.claudeIdleMs
  })
}

async function startMCP() {
  mcpFailed = false
  if (!config.mcp) return
  const { startServer } = await import(pathToFileURL(join(build.dir, 'mcp', 'server.mjs')).href)
  // The first is made here; the page and Claude keep working when that is not allowed.
  try {
    for (const folder of config.designs.slice(0, 1)) mkdirSync(folder, { recursive: true })
  } catch (error) {
    log(`The folder for designs could not be made: ${error?.message ?? error}`)
  }
  const folders = config.designs.filter((folder) => existsSync(folder))
  const options = {
    httpPort: config.mcpPort,
    withTcp: true,
    authToken: token,
    corsOrigin: ORIGIN,
    // Without a folder, Claude reaches no files at all.
    mcpRoots: folders.length > 0 ? folders : undefined,
    // What the person started Emboss with opens in the page wherever it lies.
    givenFiles: givenFiles.has,
    rememberFile: givenFiles.keep,
    // A session's own project comes from its connector (`mcp.mjs`), never from a tool call.
    chosenFolders: {
      project: config.projectFolder,
      more: moreFolders,
      closed: [APP_DIR, DATA_DIR],
      howToAdd: HOW_TO_ADD_A_FOLDER
    },
    disabledTools: settings.disabledTools,
    scope: settings.scope,
    // Claude reads the list once, often before a design is open, so none waits for one.
    listEveryKind: true,
    // The connector has an editor started before each call, so none has the person do it.
    appStartsAgain: true
  }
  for (let tries = 1; !mcp; tries++) {
    try {
      mcp = await startServer(options)
    } catch (error) {
      // A server that is just stopping gives the port back within moments.
      if (error?.code !== 'EADDRINUSE' || tries === 20) throw error
      await sleep(400)
    }
  }
  guardMCP(mcp.server)
}

/** Restarts the MCP server when the page's tool settings changed, one change at a time. */
function applySettings(next) {
  const operation = async () => {
    if (mcp && JSON.stringify(next) === JSON.stringify(settings)) return
    writeFileSync(paths.mcpSettings, JSON.stringify(next))
    settings = next
    const old = mcp
    mcp = null
    try {
      await old?.close()
      await startMCP()
    } catch (error) {
      // Said in the status, so that Claude's side stops waiting. The page's next call tries again.
      mcpFailed = true
      throw new Error(`MCP server did not restart: ${error?.message ?? error}`, { cause: error })
    }
    log('MCP server restarted with new tool settings')
  }
  mcpQueue = mcpQueue.then(operation, operation)
  return mcpQueue
}

async function readBody(request, most = MAX_BODY) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > most) return null
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return null
  }
}

function json(response, status, value) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  })
  response.end(JSON.stringify(value))
}

const plain = (response, status, text) =>
  response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }).end(text)

const html = (response, text) =>
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(text)

/** Tells the page a link waits. It says no more: the page fetches the link, and one page gets it. */
const LINK_NEWS = 'event: join-link\ndata: {}\n\n'
/** The same for files Emboss was started with. */
const FILES_NEWS = 'event: given-files\ndata: {}\n\n'

/** A window is about to open: a server that was about to stop waits for it. */
function expectWindow() {
  use.emptySince = Date.now()
  use.graceMs = config.startGraceMs
}

function holdPage(response, isHidden, page, isOwn) {
  response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
  response.write('retry: 1500\n\n')
  const ping = setInterval(() => response.write(':\n\n'), PRESENCE_PING_MS)
  response.once('close', () => {
    clearInterval(ping)
    if (isHidden || !editor.hasLine(response)) return
    use.emptySince = Date.now()
    // The line of an ended window can close only once the next one is on its way.
    use.graceMs = Math.max(config.lingerMs, use.windowUntil - Date.now())
  })
  if (!isHidden) use.windowUntil = 0
  editor.hold(response, isHidden, page, isOwn)
  if (!isHidden && links.waiting()) response.write(LINK_NEWS)
  if (!isHidden && givenFiles.waiting()) response.write(FILES_NEWS)
}

const status = () => ({
  build: build.id,
  version: build.version,
  pid: process.pid,
  windows: editor.shown(),
  /** The documents the open window got from the editor without one. */
  brought: editor.brought(),
  hidden: editor.isHidden(),
  moving: editor.moving(),
  stopping,
  running: use.running + use.held,
  claudeActive: Date.now() < use.claudeUntil,
  mcpPort: config.mcpPort,
  mcpReady: mcp !== null,
  mcpFailed
})

/** Whether a window of ours asks: Emboss's own signs what it asks, a browser shows its pass. */
const isInOwnWindow = (request) => signers.get(request)?.by === 'window'
const isLetIn = (request) => isInOwnWindow(request) || holdsPass(request.headers, token)

/** Trades the ticket of a page that just opened for its pass, and goes on to the editor. */
function letWindowIn(request, response, ticket) {
  const { headers } = request
  if (headers['sec-fetch-site'] !== 'none') return plain(response, 403, 'Forbidden')
  const kind = tickets.redeem(ticket)
  const isNew = kind !== null
  // The browser may open its last address again by itself; the window still has its pass then.
  if (!isNew && !isLetIn(request)) {
    return plain(response, 403, 'Close this window and open Emboss again with its icon.')
  }
  // One that signs needs none.
  const cookies = isNew && !signers.has(request) ? [passCookie(token, APP_ROUTE)] : []
  cookies.push(editorCookie(kind === 'hidden'))
  // Read by the editor (`isAISetupSkipped`); it says nothing secret.
  if (isNew && existsSync(paths.aiSetupOff)) cookies.push('emboss_ai_setup=off; Path=/; SameSite=Strict')
  // By this the page is known from others that the browser opens; one from before has another.
  const key = isNew ? randomBytes(16).toString('hex') : null
  if (key) editor.admit(key, kind === 'window' && isInOwnWindow(request))
  const Location = key ? `/?emboss_page=${key}` : '/'
  response.writeHead(303, { Location, 'Cache-Control': 'no-store', 'Set-Cookie': cookies }).end()
}

/** The page that was refused last, which asks more than once. */
let refused = null
function logOnce(page, text) {
  if (page !== refused) log(text)
  refused = page
}

const NOT_THE_EDITOR = 'Emboss is open in another window'

/**
 * Whether this is the one page that is the editor, by the pass it got as it started. The pages of
 * a build from before there were any (`build.mjs --back`) show none.
 */
function isTheEditor(pass, isHidden) {
  if (pass === undefined) return !editor.claims()
  const page = passedPage(token, pass)
  return page !== null && editor.keeps(page, isHidden)
}

/** What a page asks with a POST beside its session: only the editor's own, which holds a pass. */
async function answerPage(request, response, action) {
  const { headers } = request
  if (!ownPageOnly(headers, ORIGIN) || !isLetIn(request)) return plain(response, 403, 'Forbidden')
  const isHidden = isHiddenEditor(headers)
  if (action === 'claim') {
    const { page, key } = (await readBody(request)) ?? {}
    if (!isPageId(page)) return plain(response, 400, 'Bad request')
    const isIn = !stopping && editor.claim(page, key, isHidden)
    if (!isIn) logOnce(page, 'A page that is not the editor was refused')
    return json(response, isIn ? 200 : 409, isIn ? { pass: pagePass(token, page) } : {})
  }
  if (!isTheEditor(headers['x-emboss-page'], isHidden)) return plain(response, 409, NOT_THE_EDITOR)
  // A link is the person's, so it waits for the window.
  if (action === 'link') return json(response, 200, { link: isHidden ? null : links.take() })
  if (action === 'files') return json(response, 200, { files: isHidden ? [] : givenFiles.take() })
  if (action === 'arrive') return json(response, 200, editor.arrive(isHidden))
  const body = await readBody(request, MAX_LIST)
  if (action === 'left') {
    // Without a list the page's recovery copies are what the next one opens.
    if (!Array.isArray(body?.documents)) return plain(response, 400, 'Bad request')
    return json(response, editor.left(body) ? 200 : 409, {})
  }
  const { session, keepsCopies, open } = body ?? {}
  if (action === 'open' || action === 'closed') {
    if (action === 'open') editor.has(session, open)
    else if (!isHidden) editor.closed(session)
    return json(response, 200, {})
  }
  if (action === 'copies') {
    if (isHidden) editor.keepsCopies(keepsCopies === true)
    return json(response, 200, {})
  }
  editor.settled(isHidden, typeof session === 'string' ? session : undefined, keepsCopies === true, open)
  return json(response, 200, {})
}

/** Claude needs an editor to work in; none opens a window for that. */
async function answerEditor(response) {
  if (stopping) return json(response, 503, { stopping })
  use.emptySince = Date.now()
  use.held++
  try {
    await editor.ensure()
    return json(response, stopping ? 503 : 200, { stopping })
  } catch (error) {
    log(`No editor for Claude: ${error?.message ?? error}`)
    return json(response, 500, {
      error: String(error?.message ?? error),
      needsWindow: error instanceof NeedsWindow
    })
  } finally {
    use.held--
  }
}

const PAGE_ACTIONS = ['claim', 'link', 'files', 'arrive', 'settled', 'open', 'closed', 'copies', 'left']

/** `/__openpencil/app/...`: the pages' calls, and the launcher's. */
async function answerApp(request, response, action) {
  const { headers, method } = request
  if (method === 'GET' && /^enter\?ticket=[0-9a-f]{64}$/.test(action)) {
    return letWindowIn(request, response, action.slice('enter?ticket='.length))
  }
  if (method === 'GET' && action.startsWith('carry?key=')) {
    const page = headers['sec-fetch-site'] === 'none' ? carryOver.page(action.slice('carry?key='.length)) : null
    return page ? html(response, page) : plain(response, 403, 'Forbidden')
  }
  if (method === 'POST' && /^carry-(give|take|done|failed)$/.test(action)) {
    const isPage = headers['sec-fetch-site'] === 'same-origin' && headers.origin === ORIGIN
    if (isPage && (await carryOver.answer(request, response, action.slice('carry-'.length)))) return
    return plain(response, 403, 'Forbidden')
  }
  if (method === 'GET' && action.startsWith('stay?')) {
    const who = headers['sec-fetch-site'] === 'same-origin' ? farewell.readLine(action.slice('stay?'.length)) : null
    return who ? farewell.hold(who, response) : plain(response, 403, 'Forbidden')
  }
  if (method === 'POST' && action === 'session') {
    if (!ownPageOnly(headers, ORIGIN) || !isLetIn(request)) {
      return plain(response, 403, 'Forbidden')
    }
    if (!isTheEditor(headers['x-emboss-page'], isHiddenEditor(headers))) return plain(response, 409, NOT_THE_EDITOR)
    const next = parseMCPSettings(await readBody(request))
    if (!next) return plain(response, 400, 'Bad request')
    // A copy may be set up without Claude's side.
    if (!config.mcp) return plain(response, 404, 'Not part of this copy')
    await applySettings(next)
    // A copy with a Node.js of its own names it: that PC may have no other.
    const node = process.execPath.startsWith(join(APP_DIR, 'runtime')) ? { node: process.execPath } : {}
    return json(response, 200, { token, port: config.mcpPort, entry: join(APP_DIR, 'mcp.mjs'), ...node })
  }
  if (method === 'POST' && PAGE_ACTIONS.includes(action)) {
    return answerPage(request, response, action)
  }
  if (method === 'GET' && /^presence(\?page=[\w.-]+)?$/.test(action)) {
    if (headers['sec-fetch-site'] !== 'same-origin' || !isLetIn(request)) {
      return plain(response, 403, 'Forbidden')
    }
    const [pass, isHidden] = [action.split('=')[1], isHiddenEditor(headers)]
    if (!isTheEditor(pass, isHidden)) return plain(response, 409, NOT_THE_EDITOR)
    return holdPage(response, isHidden, passedPage(token, pass) ?? undefined, isInOwnWindow(request))
  }
  if (method === 'GET' && HELLO.test(action)) {
    // `proof` is for launchers and connectors from before an update, which also send the token itself.
    const proof = helloProof(token, action.slice('hello?n='.length))
    return json(response, 200, { app: 'emboss', proof, ...sealFor(action, config.appPort, thisRun) })
  }
  const isOurs = signers.get(request)?.by === 'launcher' || secretsMatch(headers.authorization ?? '', `Bearer ${token}`)
  if (method === 'GET' && action === 'status') {
    return isOurs ? json(response, 200, status()) : plain(response, 401, 'Unauthorized')
  }
  if (method === 'POST' && action === 'ticket') {
    if (!isOurs) return plain(response, 401, 'Unauthorized')
    if (stopping) return json(response, 503, { stopping })
    // A connector from before 1.2.0 sends nothing, and that is Claude.
    const { byPerson, again, late } = (await readBody(request).catch(() => null)) ?? {}
    expectWindow()
    if (late === true) log("Emboss's own window was too slow to open; it is started once more")
    else if (again === true) logFailure()
    try {
      await editor.toWindow({ byPerson: byPerson === true, again: again === true })
    } catch (error) {
      if (error instanceof StartError) return json(response, 409, { error: error.message })
      throw error
    }
    expectWindow()
    use.windowUntil = Date.now() + config.startGraceMs
    return json(response, 200, { ticket: tickets.issue('window') })
  }
  if (method === 'POST' && action === 'editor') {
    return isOurs ? answerEditor(response) : plain(response, 401, 'Unauthorized')
  }
  if (method === 'POST' && action === 'link-offer') {
    if (!isOurs) return plain(response, 401, 'Unauthorized')
    if (!links.offer((await readBody(request))?.link)) return plain(response, 400, 'Bad request')
    expectWindow()
    editor.tellShown(LINK_NEWS)
    return json(response, 200, { windows: editor.shown() })
  }
  if (method === 'POST' && action === 'files-offer') {
    // A page also knows the token, but may not give itself files: a browser always says where a
    // request comes from.
    const byProgram = headers['sec-fetch-site'] === undefined && headers.origin === undefined
    if (!isOurs || !byProgram) return plain(response, 401, 'Unauthorized')
    if (!givenFiles.offer((await readBody(request, MAX_LIST))?.files)) return plain(response, 400, 'Bad request')
    expectWindow()
    editor.tellShown(FILES_NEWS)
    return json(response, 200, { windows: editor.shown() })
  }
  if (method === 'POST' && action === 'stop') {
    if (!isOurs) return plain(response, 401, 'Unauthorized')
    // While data moves, both browsers wait for this server and only it can end them.
    if (editor.shown() > 0 || use.running + use.held > 0 || carryOver.isMoving()) return json(response, 409, status())
    json(response, 200, { stopping: true })
    return void shutdown('asked to stop')
  }
  return plain(response, 404, 'Not found')
}

const server = createServer((request, response) => {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.setHeader(name, value)
  const { headers, method, url = '/' } = request
  const signer = readAsk(keys, request, config.appPort, thisRun)
  // As if nobody were here, so that it is asked again, for this run.
  if (signer?.isOld) return request.socket.destroy()
  if (signer) {
    signers.set(request, signer)
    response.setHeader(PROOF_HEADER, signer.answer)
  }
  const isGet = method === 'GET' || method === 'HEAD'
  const isOpen = isGet && openToOtherOrigins(url, headers)
  if (
    !hostAllowed(headers.host, config.appPort) ||
    !(isOpen || fetchSiteAllowed(headers, ORIGIN))
  ) {
    return plain(response, 403, 'Forbidden')
  }
  if (isOpen) response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
  if (url.startsWith(APP_ROUTE)) {
    answerApp(request, response, url.slice(APP_ROUTE.length)).catch((error) => {
      log(`Request failed: ${error?.message ?? error}`)
      if (response.headersSent) response.destroy()
      else plain(response, 500, 'The server could not do that')
    })
    return
  }
  if (!isGet) return plain(response, 405, 'Method not allowed')
  const file = findFile(files, url, headers)
  if (file && closesItself && file === files.get('/index.html') && isHiddenEditor(headers)) {
    html(response, pageWith(file.path, farewell.script('editor')))
  } else if (file) sendFile(request, response, file)
  else plain(response, 404, 'Not found')
})

async function shutdown(why) {
  if (stopping) return
  stopping = true
  log(`Stopping: ${why}`)
  const most = editor.isHidden() || editor.moving() ? LONG_SHUTDOWN_MS : SHUTDOWN_DEADLINE_MS
  const giveUp = setTimeout(() => process.exit(0), most).unref()
  const ended = await editor.end().catch((error) => log(`Editor close: ${error?.message ?? error}`))
  if (ended === false) {
    // Its page has unsaved work and did not hand it over; it is asked again later.
    clearTimeout(giveUp)
    use.claudeUntil = Date.now() + config.claudeIdleMs
    stopping = false
    return
  }
  server.close()
  await mcpQueue.catch(() => undefined)
  await mcp?.close().catch((error) => log(`MCP close: ${error?.message ?? error}`))
  server.closeAllConnections()
  process.exit(0)
}

function stopWhenUnused() {
  const now = Date.now()
  if (editor.shown() > 0 || editor.moving() || now < use.claudeUntil) return
  if (use.running + use.held > 0) return
  if (now - use.emptySince >= use.graceMs) void shutdown('no window open and Claude is idle')
}

process.on('unhandledRejection', (reason) => log(`Unhandled: ${reason?.message ?? reason}`))
server.on('error', (error) => {
  console.error(
    error.code === 'EADDRINUSE' ? `Port ${config.appPort} is in use` : String(error.message)
  )
  process.exit(error.code === 'EADDRINUSE' ? 3 : 1)
})
// The page's port first: it is what a second copy of this server fails on, before touching anything.
server.listen(config.appPort, '127.0.0.1', async () => {
  try {
    mcpQueue = startMCP()
    await mcpQueue
  } catch (error) {
    mcpFailed = true
    // The editor still works by hand; the page says why Claude cannot connect.
    log(`MCP server did not start: ${error?.message ?? error}`)
  }
  writeFileSync(paths.serving, JSON.stringify({ build: build.id, pid: process.pid }))
  log(`Serving build ${build.id} on ${ORIGIN}, ${config.mcp ? `MCP on ${config.mcpPort}` : 'without MCP'}`)
  setInterval(stopWhenUnused, Math.min(5_000, config.lingerMs / 4))
})
