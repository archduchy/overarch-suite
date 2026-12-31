// What Claude Code starts to reach Emboss:  node mcp.mjs
// It speaks MCP over stdin/stdout and passes each message to the app's own MCP server, starting
// that server when it is not running and a call needs it: what Claude asks at first, before it uses
// Emboss, is answered from a file (`lib/first-answers.mjs`). Tools work in the app's window when it
// is open, and without one otherwise: only the tool `show_window` opens it.
//   node mcp.mjs --check   say whether it answers, and with how many tools
//   node mcp.mjs --quit    end every running one and the server, before an update replaces this folder
import { spawn } from 'node:child_process'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'

import { config, ensureDataDir, paths } from './lib/config.mjs'
import { NeedsWindow } from './lib/errors.mjs'
import { keepAnswers, keptAnswers } from './lib/first-answers.mjs'
import { askMCP, ensureEditor, ensureServer, openWindow, serverStatus, stopServer, whoAnswers, windowOpen } from './lib/open.mjs'
import { findOtherCopy, quitCommand, quitOtherCopy } from './lib/other-copy.mjs'
import { launcherPath } from './lib/launcher.mjs'

if (!config.mcp) {
  console.error('This copy of Emboss is set up without the connection to Claude ("mcp" in config.json).')
  process.exit(1)
}

const MCP_ORIGIN = `http://127.0.0.1:${config.mcpPort}`
const MCP_DEADLINE_MS = 45_000
const EDITOR_DEADLINE_MS = 200_000
/** How long a window that is already open may take to report to a server started anew. */
const WINDOW_FOUND_MS = 10_000
const END_CHECK_MS = 1_500
const QUIT_MS = 60_000
/** Tools that only answer a text, so they need no editor. */
const TEXT_TOOLS = new Set(['get_authoring_reference', 'get_codegen_prompt'])

/** Beside the app's own tools, since showing the window ends the page that runs those. */
const SHOW_WINDOW = {
  name: 'show_window',
  title: 'Show the Emboss window',
  description:
    'Show the Emboss window, with the documents open now and their unsaved changes. Emboss works ' +
    'without a window, so call this only when the person asks to see or open Emboss, or for what ' +
    'they do there themselves: watching a presentation or prototype, sharing or joining a board, ' +
    'publishing a library. Changes made before can no longer be undone afterwards when Emboss ran ' +
    'without a window until then. Document IDs stay valid.',
  inputSchema: { type: 'object', properties: {} },
  annotations: { title: 'Show the Emboss window', destructiveHint: false, idempotentHint: true, openWorldHint: false }
}
const WINDOW_NOTE =
  ' Emboss works without a window unless the person opened one; show_window shows it, only when ' +
  'the person asks to see it.'

let session = null
/** The last one there was; the one after it goes on with the document that one worked on. */
let previous = null
/** The client's own `initialize`, sent again when the server restarted since. */
let opening = null
let protocolVersion = null
/** The server's answer to the last hello, to be kept with its list of tools. */
let hello = null
/**
 * What this client was told from the kept answers instead of by the server, `{ list }`, until the
 * first call that needs the server; `list` is null until it asked for that.
 */
let told = null
/** Whether a call has asked for the server, which then answers everything. */
let waking = false
/** `--check` asks the server itself. */
let useKept = true
let ownId = 0

/** One start at a time, however many calls ask for it. */
function shared(work) {
  let running = null
  return () => (running ??= work().finally(() => (running = null)))
}

/** Whether our own server says that its MCP server runs. That one proves itself with each call (`askMCP`). */
async function holdsMCPPort() {
  if ((await whoAnswers()) !== 'ours') return false
  const { mcpReady, stopping } = await serverStatus().catch(() => ({}))
  return mcpReady === true && !stopping
}

const serverUp = shared(async () => {
  if (await holdsMCPPort()) return
  let state = await ensureServer()
  // The page's server answers a few seconds before the MCP server beside it does.
  const deadline = Date.now() + MCP_DEADLINE_MS
  while (!state.mcpReady && !state.mcpFailed && Date.now() < deadline) {
    await sleep(100)
    state = await serverStatus()
  }
  if (!state.mcpReady) {
    throw new Error(`Emboss's MCP server did not start; see ${paths.serverLog}`)
  }
})

async function health() {
  try {
    const response = await fetch(`${MCP_ORIGIN}/health`, { signal: AbortSignal.timeout(5_000) })
    return response.ok ? (await response.json()).status : null
  } catch {
    return null
  }
}

/** Has an editor ready to answer, in its window if that is open and without one if not. */
const editorReady = shared(async () => {
  await ensureEditor().catch((error) => {
    if (!(error instanceof NeedsWindow)) throw error
    return showWindow()
  })
  const deadline = Date.now() + EDITOR_DEADLINE_MS
  while (Date.now() < deadline) {
    if ((await health()) === 'ok') return
    await sleep(100)
  }
  throw new Error(`Emboss's editor does not answer; see ${paths.serverLog}`)
})

/** Runs `Emboss.exe`, here or one folder up as in the copy for friends; false if it cannot be. */
async function runLauncher() {
  const launcher = launcherPath()
  if (!launcher) return false
  const child = spawn(launcher, ['--show'], { cwd: dirname(launcher), detached: true, stdio: 'ignore' })
  child.unref()
  // Windows may refuse a program without a registered publisher.
  return new Promise((done) => child.once('exit', () => done(true)).once('error', () => done(false)))
}

/** Why the launcher could not show the window, when it left word since `asked`. */
function startError(asked) {
  const file = join(paths.logs, 'start-error.txt')
  const written = statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0
  return written >= asked ? readFileSync(file, 'utf8') : null
}

/** Shows the window through the launcher, which brings an open one to the front. */
const showWindow = shared(async () => {
  const asked = Date.now()
  const wasOpen = (await serverStatus()).windows > 0
  const ran = await runLauncher()
  let state = await serverStatus()
  if (!ran && state.windows === 0) await openWindow()
  const deadline = Date.now() + EDITOR_DEADLINE_MS
  // A window that outlived its server takes a moment to find the new one.
  const found = Date.now() + (ran ? WINDOW_FOUND_MS : EDITOR_DEADLINE_MS)
  while (state.windows === 0 || state.moving) {
    const missing = state.windows === 0 && !state.moving
    if (Date.now() > deadline || (missing && (Date.now() > found || startError(asked)))) {
      throw new Error(startError(asked) ?? 'The window did not open. Ask the person to open "Emboss".')
    }
    await sleep(200)
    state = await serverStatus()
  }
  const documents = !wasOpen && state.brought > 0 ? ', with the documents that were open before' : ''
  return `The Emboss window is open${documents}. Tools work in it now.`
})

/** What `fetch` throws when the server ends while it answers. */
const isGone = (error) => error instanceof TypeError && error.message === 'fetch failed'

/** Once more with a new server, should this one end meanwhile. */
const showWindowAnyway = () =>
  showWindow().catch(async (error) => {
    if (!isGone(error)) throw error
    await serverUp()
    return showWindow()
  })

async function answerShowWindow({ id }) {
  const result = await showWindowAnyway().then(
    (text) => ({ content: [{ type: 'text', text }] }),
    (error) => ({ content: [{ type: 'text', text: plainly(error) }], isError: true })
  )
  return { jsonrpc: '2.0', id, result }
}

const GONE =
  'Emboss ended before it answered. It starts again with the next call. Look at the documents ' +
  'first, since part of this call may be done.'

/** An error in words that Claude and the person can use. */
const plainly = (error) => (isGone(error) ? GONE : String(error?.message ?? error))

/**
 * The project of the Claude session that started this, where its tools may read and write files.
 * Said once, as the session opens; the server checks it (`packages/mcp/src/folders.ts`).
 */
const project = isAbsolute(process.env.CLAUDE_PROJECT_DIR ?? '') ? process.env.CLAUDE_PROJECT_DIR : process.cwd()

async function post(message) {
  const passive = message.method !== 'tools/call'
  const response = await askMCP('/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(passive ? { 'x-emboss-passive': '1' } : {}),
      ...(session ? { 'mcp-session-id': session } : {}),
      ...(session ? {} : { 'x-openpencil-resumes': previous ?? 'none', 'x-emboss-project': encodeURIComponent(project) }),
      ...(session && protocolVersion ? { 'mcp-protocol-version': protocolVersion } : {})
    },
    body: JSON.stringify(message)
  })
  return { status: response.status, headers: response.headers, text: await response.text() }
}

function readAnswer({ text }, id) {
  if (!text.trim()) return null
  if (text.trimStart().startsWith('{')) return JSON.parse(text)
  const events = text.split('\n').filter((line) => line.startsWith('data:'))
  return events.map((line) => JSON.parse(line.slice(5))).find((event) => event.id === id) ?? null
}

async function initialize(message) {
  session = null
  const response = await post(message)
  const answer = readAnswer(response, message.id)
  if (response.status !== 200 || !answer) throw new Error(`MCP server answered ${response.status}`)
  session = response.headers.get('mcp-session-id')
  previous = session ?? previous
  protocolVersion = answer.result?.protocolVersion ?? null
  hello = structuredClone(answer.result)
  return answer
}

const reopen = shared(async () => {
  if (!opening) throw new Error('The client has not said hello yet')
  await initialize({ ...opening, id: `emboss-${++ownId}` })
  let same = false
  try {
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' })
    // A server that started again may be a newer build, or have other tools switched off.
    same = told !== null && (!told.list || (await stillLists(told.list)))
  } finally {
    // Announced too when it could not be compared, since this is done once for a session.
    told = null
    if (!same) send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
  }
})

/** Whether the server has the very tools that this client was told of before it ran. */
async function stillLists(list) {
  const message = { jsonrpc: '2.0', id: `emboss-${++ownId}`, method: 'tools/list', params: {} }
  const response = await post(message)
  const now = response.status === 200 ? readAnswer(response, message.id)?.result : undefined
  if (JSON.stringify(now) === JSON.stringify(list)) return true
  if (now) keepList(message, now)
  return false
}

const isWholeList = ({ method, params }) => method === 'tools/list' && params?.cursor === undefined

/** Keeps what the server just answered for the sessions after this one. */
function keepList(message, list) {
  if (!hello || !isWholeList(message) || !list?.tools?.length || list.nextCursor !== undefined) return
  keepAnswers(opening.params?.protocolVersion, { hello, list })
}

/**
 * Answers without the server what needs none, as long as this client has used no tool: its hello, its
 * list of tools, a ping, and news about calls, of which there are none. Undefined for anything else.
 */
function answerKept(message) {
  if (!useKept || previous || waking) return undefined
  const { id, method } = message
  if (method === 'initialize' || (told && isWholeList(message))) {
    const kept = keptAnswers(opening.params?.protocolVersion)
    // It asks the server for a list that is no longer the kept one.
    if (!kept) return undefined
    if (method === 'initialize') {
      told = { list: null }
      return withShowWindow(message, { jsonrpc: '2.0', id, result: kept.hello })
    }
    told = { list: structuredClone(kept.list) }
    return withShowWindow(message, { jsonrpc: '2.0', id, result: kept.list })
  }
  if (!told) return undefined
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} }
  return id === undefined ? null : undefined
}

/** What the client hears about Emboss: the app's own answer, and the tool that shows its window. */
function withShowWindow({ method }, answer) {
  const { result } = answer ?? {}
  if (method === 'initialize' && result) result.instructions = `${result.instructions ?? ''}${WINDOW_NOTE}`.trim()
  // The first page of the list alone, should it ever come in several.
  if (method === 'tools/list' && result?.tools) result.tools.push(SHOW_WINDOW)
  return answer
}

async function forward(message, isAgain = false) {
  if (message.method === 'initialize') opening = message
  const kept = answerKept(message)
  if (kept !== undefined) return kept
  waking = true
  await serverUp()
  if (message.method === 'initialize') return withShowWindow(message, await initialize(message))
  if (message.method === 'tools/call') {
    if (message.params?.name === SHOW_WINDOW.name) return answerShowWindow(message)
    if (!TEXT_TOOLS.has(message.params?.name)) await editorReady()
  }
  if (!session) await reopen()
  const used = session
  let response = await post(message)
  // The server restarted or let the session go, so it did not run this message.
  if (response.status === 404) {
    if (session === used) await reopen()
    response = await post(message)
  }
  // It was just closing after its idle time, and did not run this either.
  if (response.status === 503 && !isAgain) return forward(message, true)
  if (response.status >= 400) throw new Error(`MCP server answered ${response.status}: ${response.text.slice(0, 300)}`)
  if (message.id === undefined) return null
  const answer = readAnswer(response, message.id)
  keepList(message, answer?.result)
  return withShowWindow(message, answer)
}

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)

let first = null
async function handle(line) {
  let message
  try {
    message = JSON.parse(line)
  } catch {
    return
  }
  // Nothing overtakes the hello.
  if (message.method !== 'initialize') await first
  const work = forward(message)
  if (message.method === 'initialize') first = work.catch(() => undefined)
  try {
    const answer = await work
    if (answer) send(answer)
  } catch (error) {
    if (message.id === undefined) return
    send({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: plainly(error) } })
  }
}

async function closeSession() {
  if (!session) return
  try {
    if (!(await holdsMCPPort())) return
    await askMCP('/mcp', {
      method: 'DELETE',
      headers: { 'mcp-session-id': session, 'x-emboss-passive': '1' },
      signal: AbortSignal.timeout(2_000)
    })
  } catch {
    // The server is gone, and the session with it.
  }
}

const running = new Set()

function serve() {
  const lines = createInterface({ input: process.stdin })
  lines.on('line', (line) => {
    if (!line.trim()) return
    const work = handle(line).finally(() => running.delete(work))
    running.add(work)
  })
  lines.on('close', async () => {
    await Promise.allSettled(running)
    await closeSession()
    process.exit(0)
  })
  const started = Date.now()
  setInterval(() => {
    const asked = statSync(paths.endConnectors, { throwIfNoEntry: false })?.mtimeMs ?? 0
    if (asked > started) void closeSession().finally(() => process.exit(0))
  }, END_CHECK_MS).unref()
}

async function check() {
  useKept = false
  const about = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'emboss-check', version: '1' } }
  const hello = await forward({ jsonrpc: '2.0', id: 1, method: 'initialize', params: about })
  await forward({ jsonrpc: '2.0', method: 'notifications/initialized' })
  const { result } = await forward({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
  await closeSession()
  const count = result?.tools?.length ?? 0
  if (hello.result?.serverInfo?.name !== 'emboss' || count === 0) throw new Error('Emboss did not name its tools')
  console.log(`Emboss answers, with ${count} tools.`)
}

const STILL_OPEN = 'Emboss is still open. Close its window, wait half a minute and try again.'

/** Ends a copy in another folder too, since both cannot run at once. */
async function quitOther() {
  const other = findOtherCopy()
  if (!other) return
  const answer = quitOtherCopy(other)
  if ((await whoAnswers()) !== 'other') return
  // A copy from before `--quit` ends once nobody uses it.
  throw new Error(
    `Another copy of Emboss still runs, from "${other.folder}". ${answer ?? ''}\n` +
      `End it with: ${quitCommand(other)}\nOr close its window, end Claude, and wait 10 minutes.`
  )
}

async function quit() {
  ensureDataDir()
  // Asked first, so that nothing has ended when it cannot be done.
  if (await windowOpen()) throw new Error(STILL_OPEN)
  // Before the server, since a running one would start it again.
  writeFileSync(paths.endConnectors, '')
  await sleep(2 * END_CHECK_MS)
  // A call may still be running, which an editor without a window finishes first.
  for (const deadline = Date.now() + QUIT_MS; !(await stopServer()); await sleep(500)) {
    if (await windowOpen()) throw new Error(STILL_OPEN)
    if (Date.now() > deadline) {
      throw new Error(
        'Emboss is still working for Claude. Try again in a minute. If it says this again, have ' +
          'Claude save the open documents first.'
      )
    }
  }
  if ((await whoAnswers()) === 'other') await quitOther()
  console.log('Emboss is closed, and its connection to Claude too.')
}

const [option, ...more] = process.argv.slice(2)
if (option === undefined) serve()
else {
  try {
    if (more.length > 0 || !['--check', '--quit'].includes(option)) {
      throw new Error('Use: node mcp.mjs [--check | --quit]')
    }
    await (option === '--check' ? check() : quit())
    process.exit(0)
  } catch (error) {
    console.error(error?.message ?? error)
    process.exit(1)
  }
}
