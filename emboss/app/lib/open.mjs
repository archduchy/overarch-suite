// Makes sure the server runs, and opens the window. Used by the launcher and by `mcp.mjs`.
//   node lib/open.mjs            start the server if it is not running
//   node lib/open.mjs --window   the same, then open the app's window
//   node lib/open.mjs --hidden   the same, then have the editor run without a window, for Claude
//   node lib/open.mjs --stop     stop the server, unless a window is open
//   node lib/open.mjs --status   what the server says about itself
//   node lib/open.mjs <link>     offer an emboss: link to the open window, or to a new one
//   ... --link-stdin             (alone or after --window) the same, with the link on stdin, so
//                                that it is in no list of running programs; Emboss.exe does this
//   ... --file <path> ...        (alone or after --window) open these files in the open window, or
//                                in the new one
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, openSync, readFileSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { APP_DIR, config, currentBuild, DATA_DIR, ensureDataDir, ORIGIN, paths } from './config.mjs'
import { NeedsWindow, StartError, WindowFailed } from './errors.mjs'
import { helloProof, helloSeal, launcherKey, PROOF_HEADER, secretsMatch, signAnswer, signAsk, windowKey } from './guard.mjs'
import { BAD_LINK, isJoinLink } from './link.mjs'
import { findGiven } from './given.mjs'
import { findOtherCopy, quitCommand } from './other-copy.mjs'
import { takeOverOldData } from './take-over.mjs'
import { spawnWindow } from './window.mjs'

const START_DEADLINE_MS = 30_000
const MAX_LOG_BYTES = 1_000_000
/** How long the editor without a window gets to finish running calls, write its documents down and end. */
const GIVE_WAY_MS = 120_000
/** It may wait for that, and then start. */
const EDITOR_MS = 200_000
const APP_API = `${ORIGIN}/__openpencil/app/`

function savedToken() {
  try {
    return readFileSync(paths.token, 'utf8').trim() || null
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return null
  }
}

/**
 * Says hello on a port of ours: `{ who, run, error }`, with `who` as below and the `run` that a request
 * is signed for. A server from before an update has none, and answers on the page's port alone.
 */
async function greet(port, signal = AbortSignal.timeout(3_000)) {
  const nonce = randomBytes(16).toString('hex')
  let response
  try {
    response = await fetch(`http://127.0.0.1:${port}/__openpencil/app/hello?n=${nonce}`, {
      redirect: 'error',
      signal
    })
  } catch (error) {
    return { who: error?.cause?.code === 'ECONNREFUSED' ? 'none' : 'unclear', error }
  }
  const token = savedToken()
  const { run, seal, proof } = (await response.json().catch(() => null)) ?? {}
  if (!token) return { who: 'other' }
  if (typeof run === 'string' && typeof seal === 'string') {
    return secretsMatch(seal, helloSeal(windowKey(token), port, nonce, run)) ? { who: 'ours', run } : { who: 'other' }
  }
  const isOlder = port === config.appPort && typeof proof === 'string' && secretsMatch(proof, helloProof(token, nonce))
  return { who: isOlder ? 'ours' : 'other' }
}

/**
 * 'ours', 'other' when another program answers on the port, 'none', or 'unclear' when nothing came
 * in time or the answer broke off. No secret is sent to find out.
 */
export const whoAnswers = async () => (await greet(config.appPort)).who

/** What `fetch` throws when nobody is there. */
const gone = (cause) => new TypeError('fetch failed', { cause })

/** Sends a request, signed for the run that just proved to be ours, and takes no other's answer to it. */
async function askSigned(port, run, path, { method = 'GET', headers, ...rest }) {
  const key = launcherKey(savedToken())
  const asked = { port, run, nonce: randomBytes(16).toString('hex'), method, path }
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    ...rest,
    method,
    redirect: 'error',
    headers: { ...headers, [PROOF_HEADER]: signAsk(key, asked) }
  })
  if (secretsMatch(response.headers.get(PROOF_HEADER), signAnswer(key, asked))) return response
  await response.body?.cancel().catch(() => {})
  throw gone()
}

/** Asks our own server something. It proves to be ours first, each time, and is not sent the token. */
async function ask(action, method = 'GET', body, patience = 5_000) {
  const { who, run, error } = await greet(config.appPort, AbortSignal.timeout(patience))
  if (error) throw error
  if (who !== 'ours') throw portTaken()
  const init = {
    method,
    headers: { 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(patience)
  }
  const path = `/__openpencil/app/${action}`
  // A server from before an update knows the token alone.
  if (!run) init.headers.authorization = `Bearer ${savedToken()}`
  const response = run ? await askSigned(config.appPort, run, path, init) : await fetch(`${ORIGIN}${path}`, init)
  return { ok: response.ok, code: response.status, ...(await response.json().catch(() => ({}))) }
}

export const serverStatus = () => ask('status')

/** Asks our MCP server something the same way (`mcp.mjs`), or throws what `fetch` throws. */
export async function askMCP(path, init) {
  // It may be busy with a large document.
  const { who, run, error } = await greet(config.mcpPort, init.signal ?? AbortSignal.timeout(60_000))
  if (who === 'ours') return askSigned(config.mcpPort, run, path, init)
  if (error) throw gone(error)
  // One from before an update proves itself on the page's port alone.
  const older = await greet(config.appPort)
  if (older.who !== 'ours' || older.run) throw gone()
  const { clientToken } = JSON.parse(readFileSync(paths.discovery, 'utf8'))
  return fetch(`http://127.0.0.1:${config.mcpPort}${path}`, {
    ...init,
    headers: { ...init.headers, authorization: `Bearer ${clientToken}` }
  })
}

/** Whether the window is open, or just opening. */
export async function windowOpen() {
  if ((await whoAnswers()) !== 'ours') return false
  const { windows, moving } = await serverStatus()
  return windows > 0 || moving === 'window'
}

export async function stopServer() {
  let who = await whoAnswers()
  // No answer in time says nothing yet, so it is asked again.
  for (let tries = 0; who === 'unclear' && tries < 5; tries++) who = await whoAnswers()
  if (who !== 'ours') return who !== 'unclear'
  if (!(await ask('stop', 'POST')).ok) return false
  for (const deadline = Date.now() + GIVE_WAY_MS; Date.now() < deadline; ) {
    const answers = await whoAnswers().catch(() => 'none')
    if (answers === 'none') return true
    // It went on after all, with unsaved work that its editor could not hand over.
    if (answers === 'ours' && (await serverStatus().catch(() => null))?.stopping === false) return false
    await sleep(100)
  }
  return false
}

async function spawnServer() {
  ensureDataDir()
  await takeOverOldData()
  if (existsSync(paths.serverLog) && statSync(paths.serverLog).size > MAX_LOG_BYTES) {
    truncateSync(paths.serverLog)
  }
  const out = openSync(paths.serverLog, 'a')
  const child = spawn(process.execPath, [join(APP_DIR, 'lib', 'server.mjs')], {
    // Not the program folder: an update could not rename it before the last of these has ended.
    cwd: DATA_DIR,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', out, out]
  })
  child.unref()
  return child
}

function portTaken() {
  const other = findOtherCopy()
  return new StartError(
    other
      ? `Another copy of Emboss is running, from "${other.folder}". Close its window. ` +
        `If it has none, end it with: ${quitCommand(other)}`
      : `Another program is using port ${config.appPort}, which Emboss needs.`
  )
}

export async function ensureServer() {
  const build = currentBuild()
  if (!build) {
    throw new StartError(
      config.build
        ? "Some of Emboss's files are missing. Unzip the whole folder again."
        : 'Emboss has not been built yet (node build.mjs).'
    )
  }
  let who = await whoAnswers()
  if (who === 'ours') {
    const now = await serverStatus().catch(() => null)
    // It is just stopping; its port is free in a moment.
    if (!now || now.stopping) {
      await sleep(300)
      return ensureServer()
    }
    // A newer build is taken up as soon as nobody uses the old one.
    if (now.build === build.id || now.windows > 0 || now.running > 0 || now.claudeActive) return now
    if (!(await stopServer())) return now
    who = 'none'
  }
  // When it is unclear, our server's own try at the port settles it (exit code 3: taken).
  if (who === 'other') throw portTaken()
  const child = await spawnServer()
  let exit = null
  child.once('exit', (code) => (exit = code))
  const deadline = Date.now() + START_DEADLINE_MS
  while (Date.now() < deadline) {
    who = await whoAnswers()
    if (who === 'ours') {
      const now = await serverStatus().catch(() => null)
      if (now && !now.stopping) return now
    }
    if (exit !== null) {
      // Another copy may have won the race for the port; give it a moment to answer.
      if (exit !== 3) break
      const patience = who === 'other' ? 5_000 : 15_000
      if (who !== 'ours' && Date.now() > deadline - START_DEADLINE_MS + patience) throw portTaken()
    }
    await sleep(60)
  }
  throw new StartError(`Emboss's server did not start. Details: ${paths.serverLog}`)
}

/** Has the server make way for a window and give the ticket for it. */
async function ticketFor(request) {
  const { ok, ticket, error } = await ask('ticket', 'POST', request, GIVE_WAY_MS).catch((error) => {
    if (error?.name !== 'TimeoutError') throw error
    throw new StartError('Emboss needs longer than usual to get ready. Open it again in a minute.')
  })
  if (!ok) throw new StartError(error ?? "Emboss's server did not let the window in.")
  return `${APP_API}enter?ticket=${ticket}`
}

/**
 * Opens the app's window; call only after `ensureServer()`. The window proves with a ticket that
 * this account opened it: the server lets each in once, and only for a moment. `byPerson` is for
 * what only the person may decide by opening Emboss again (`carry-over.mjs`).
 */
export async function openWindow({ byPerson = false } = {}) {
  // An editor without a window hands its documents over first, and when Emboss opens in something
  // new, everything is brought along to it.
  let url = await ticketFor({ byPerson })
  const { run } = await greet(config.appPort)
  const key = run ? windowKey(savedToken()) : null
  const renew = () => ticketFor({ byPerson, again: true, late: true })
  let opened
  try {
    opened = await spawnWindow(url, renew, key)
  } catch (error) {
    if (!(error instanceof WindowFailed)) throw error
    // The server chooses a browser now, if there is one.
    url = await ticketFor({ byPerson, again: true })
    opened = await spawnWindow(url, renew, key)
  }
  if (opened || (await serverStatus()).windows > 0) return
  throw new StartError('A window of Emboss is still open but does not answer. Close it, then open Emboss again.')
}

/**
 * Makes sure an editor can answer Claude: the open window, or one without a window. Call only
 * after `whoAnswers()` said 'ours'. Throws `NeedsWindow` for a build whose editor needs the window.
 */
export async function ensureEditor() {
  for (let tries = 0; tries < 3; tries++) {
    const answer = await ask('editor', 'POST', undefined, EDITOR_MS).catch((error) => {
      console.error(`The server did not start an editor: ${error.message}`)
      return null
    })
    if (answer?.ok) return
    if (answer?.needsWindow) {
      // Of a build from before an update, with no window open: the new one can do without.
      const { build } = await serverStatus()
      if (build === currentBuild()?.id || !(await stopServer())) throw new NeedsWindow(answer.error)
    } else if (answer?.error) throw new StartError(answer.error)
    // A server from before an update, which knows windows only.
    if (answer?.code === 404 && !(await stopServer())) return
    // It was just stopping.
    await ensureServer()
  }
  throw new StartError(`Emboss's editor did not start. Details: ${paths.serverLog}`)
}

/** Gives a link to the server, which tells the open windows; call only after `ensureServer()`. */
async function offerLink(link) {
  const { ok, windows } = await ask('link-offer', 'POST', { link })
  if (!ok) throw new StartError("Emboss's server did not take the invitation.")
  return windows
}

/** Gives files to the server the same way; call only after `ensureServer()`. */
async function offerFiles(files) {
  const { ok, code } = await ask('files-offer', 'POST', { files })
  // A server from before an update, whose window is still open.
  if (code === 404) throw new StartError('Emboss was updated. Close its window, then open the file again.')
  if (!ok) throw new StartError("Emboss's server did not take the file.")
}

const MAX_STDIN = 1_000

async function linkFromStdin() {
  let text = ''
  for await (const chunk of process.stdin) {
    text += chunk
    if (text.length > MAX_STDIN) break
  }
  // .NET puts a byte order mark first on a Windows set to UTF-8.
  return text.replace(/^\uFEFF/, '')
}

/** The paths of `--file <path> --file <path> ...`; null for anything else. */
function readFiles(args) {
  const isPair = (_, index) => index % 2 === 1 || args[index] === '--file'
  return args.length > 0 && args.length % 2 === 0 && args.every(isPair)
    ? args.filter((_, index) => index % 2 === 1)
    : null
}

/** What to do, from the exact arguments listed at the top; null for any others. */
export function readArguments(args) {
  const option = args[0] === '--window' ? '--window' : ''
  const files = readFiles(option ? args.slice(1) : args)
  if (files) return { option, files }
  const line = args.join('\0')
  if (['', '--window', '--hidden', '--stop', '--status'].includes(line)) return { option: line }
  if (line === '--link-stdin') return { option: '', stdin: true }
  if (line === '--window\0--link-stdin') return { option: '--window', stdin: true }
  return args.length === 1 && isJoinLink(args[0]) ? { option: '--link', link: args[0] } : null
}

async function main() {
  const wanted = readArguments(process.argv.slice(2))
  if (!wanted) throw new StartError(BAD_LINK)
  const { option } = wanted
  const link = wanted.stdin ? await linkFromStdin() : wanted.link
  if (link !== undefined && !isJoinLink(link)) throw new StartError(BAD_LINK)
  const lost = wanted.files?.find((path) => findGiven(path) === null)
  if (lost !== undefined) throw new StartError(`There is no file "${lost}", so nothing was opened.`)
  if (option === '--stop') {
    const stopped = await stopServer()
    console.log(stopped ? 'Stopped.' : 'Not stopped: a window is open or something is running.')
    process.exitCode = stopped ? 0 : 5
  } else if (option === '--status') {
    const now = (await whoAnswers()) === 'ours' && (await serverStatus().catch(() => null))
    console.log(now ? JSON.stringify(now) : 'Not running')
  } else {
    await ensureServer()
    // Before the window opens, so that its page finds the link waiting.
    const windows = link === undefined ? 0 : await offerLink(link)
    if (wanted.files) await offerFiles(wanted.files)
    if (option === '--window' || (option === '--link' && windows === 0)) await openWindow({ byPerson: process.env.EMBOSS_ASKED_BY === 'person' })
    if (option === '--hidden') await ensureEditor()
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await main()
  } catch (error) {
    const message = error instanceof StartError ? error.message : `Unexpected: ${error?.message}`
    // The launcher opens the window then.
    if (error instanceof NeedsWindow) process.exit(6)
    console.error(message)
    // The launcher shows this file to the person.
    ensureDataDir()
    writeFileSync(join(paths.logs, 'start-error.txt'), message)
    process.exitCode = 1
  }
}
