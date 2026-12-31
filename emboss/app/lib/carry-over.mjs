// Gets ready what Emboss is about to open in, its own window or a browser. When that is not the one with
// Emboss's data, the data goes along into a new folder; the old one stays as it is. Everything built
// on Chromium keeps it in the same files, which are copied, so that what cannot be read out of a
// browser (the key to saved credentials, leave to open files) comes too. An older Chromium reads what
// a newer one wrote and the other way round (tried with 159 and 156 on 2026-12-27). To and from Firefox a page in each moves it piece by piece, through this server's memory only.
//
// Only the server does this, with no editor open. When it cannot be done Emboss goes on in the
// browser that has the data, so that nobody finds their work gone.
import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { cp, mkdir, open as openFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

import { chooseBrowser } from './browsers.mjs'
import { carryPage } from './carry-page.mjs'
import { chromium, readPreferences } from './chromium.mjs'
import { config, DATA_DIR, ORIGIN, paths } from './config.mjs'
import { StartError } from './errors.mjs'
import { secretsMatch } from './guard.mjs'
import { startHidden } from './hidden.mjs'
import { isOwn, ownWindow } from './own-window.mjs'
import { folderOf, freeProfile, profileFree, savedBrowser, saveBrowser } from './profiles.mjs'
import { moveIntoPlace } from './take-over.mjs'

const PROFILE_MS = 15_000
/** How long a browser may take to write the data down once all of it is there. */
const WRITTEN_MS = 60_000
/** Neither page has said anything for this long. */
const STALLED_MS = 120_000
const MAX_PIECE = 1_000_000_000
/** After this many failures the old browser is kept, until the default one changes again. */
const MAX_TRIES = 3
const COPYING = 'moving-'

/** What the person decided for Emboss's address, and where its window was. */
function ownPreferences(folder) {
  const { profile, browser } = readPreferences(folder)
  const exceptions = {}
  for (const [name, sites] of Object.entries(profile?.content_settings?.exceptions ?? {})) {
    const own = Object.entries(sites ?? {}).filter(([site]) => site.startsWith(`${ORIGIN},`))
    if (own.length > 0) exceptions[name] = Object.fromEntries(own)
  }
  const placement = browser?.app_window_placement
  return {
    ...(placement ? { browser: { app_window_placement: placement } } : {}),
    profile: { content_settings: { exceptions } }
  }
}

/** Where the browser had the window, for the first one of Emboss's own: `{ rect, maximized }` or null. */
function placeIn(folder) {
  const { browser } = readPreferences(folder)
  // Named after the address, and Chromium makes a level of each dot in it.
  const at = browser?.app_window_placement?.['127']?.['0']?.['0']?.['1_/__openpencil/app/enter']
  const rect = [at?.left, at?.top, at?.right, at?.bottom]
  if (!rect.every(Number.isInteger) || rect[2] <= rect[0] || rect[3] <= rect[1]) return null
  return { rect, maximized: at.maximized === true }
}

/** Has Windows write a copy down before anything relies on it, and checks that all of it is there. */
async function settle(old, made) {
  for (const entry of await readdir(old, { withFileTypes: true })) {
    const [one, other] = [join(old, entry.name), join(made, entry.name)]
    if (entry.isDirectory()) await settle(one, other)
    else {
      const file = await openFile(other, 'r+')
      try {
        await file.sync()
        const [{ size }, copied] = await Promise.all([stat(one), file.stat()])
        if (size !== copied.size) throw new Error(`${entry.name} was not copied whole`)
      } finally {
        await file.close()
      }
    }
  }
}

/** Copies the files with Emboss's own data from one Chromium profile into a new one. */
async function copyFiles(from, to) {
  const more = ownPreferences(from)
  await mkdir(to, { recursive: true })
  chromium.prepare(to, { more })
  const [, port] = ORIGIN.split(/:(?=\d+$)/)
  const own = (name) => name.startsWith(`http_127.0.0.1_${port}.`)
  const databases = join(from, 'Default', 'IndexedDB')
  const parts = existsSync(databases) ? readdirSync(databases).filter(own).map((name) => join('IndexedDB', name)) : []
  if (existsSync(join(from, 'Default', 'Local Storage'))) parts.push('Local Storage')
  for (const part of parts) {
    const [old, made] = [join(from, 'Default', part), join(to, 'Default', part)]
    await cp(old, made, { recursive: true })
    await settle(old, made)
  }
  return more.browser !== undefined
}

/** Where a browser is, whatever its version, which some name a folder after. */
const placeOf = (exe) => exe.toLowerCase().replace(/\\\d+(\.\d+)+(?=\\)/g, '').replace(/_\d+(\.\d+)+_/g, '_')

/**
 * Two editions of a browser, such as Chrome and its beta, have the same file name, and the older
 * may not read what the newer wrote. So one in another place gets a folder of its own, also when
 * the first is gone: it may have moved, but it may be the other edition. There is one of our own.
 */
const isSame = (from, wanted) =>
  from.id === wanted.id && (isOwn(wanted) || !from.exe || placeOf(from.exe) === placeOf(wanted.exe))

const newName = () => join(DATA_DIR, `${COPYING}${process.pid}-${randomBytes(4).toString('hex')}`)

/** Removes a folder; one that is still in use is removed the next time. */
function remove(folder) {
  try {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  } catch (error) {
    console.error(`${folder} could not be removed yet: ${error.message}`)
  }
}

/** What one browser last did in a move, for the log when nothing comes any more. */
function createSide(name) {
  const began = Date.now()
  let [last, at] = [null, began]
  return {
    did: (what) => ([last, at] = [what, Date.now()]),
    /** Its page may have asked for something by the time this is known. */
    started() {
      if (last === null) this.did('started, but its page never asked for anything')
    },
    story: () => `${name} ${last ?? 'did not start'} (after ${((at - began) / 1_000).toFixed(1)} s)`
  }
}

/**
 * `route` is where this server answers the pages' calls, and `hasWindow` whether its build works in
 * Emboss's own window.
 */
export function createCarryOver({ route, farewell, log, hasWindow = false, stalledMs = STALLED_MS }) {
  /** The move under way between two kinds of browser. */
  let move = null

  /** Moves the data page to page, from one browser to another whose profile is new. */
  async function betweenKinds(from, to) {
    const pair = () => ({ from: randomBytes(32).toString('hex'), to: randomBytes(32).toString('hex') })
    // Other programs can read a key off Firefox's command line, so it opens its page once, and what
    // the page shows from then on is another one.
    const [keys, secrets] = [pair(), pair()]
    let finish, fail
    const result = new Promise((done, stop) => ([finish, fail] = [done, stop]))
    result.catch(() => {})
    const sides = { from: createSide(from.name), to: createSide(to.name) }
    move = { keys, secrets, sides, heard: Date.now(), waiting: null, taker: null, count: null, finish, fail }
    const mine = move
    const watch = setInterval(() => {
      if (Date.now() - mine.heard <= stalledMs) return
      fail(new Error(`Nothing moved for ${stalledMs / 1_000} s. ${sides.from.story()}. ${sides.to.story()}`))
    }, 1_000)
    const runs = []
    let closed, patience
    try {
      for (const [side, browser] of [['to', to], ['from', from]]) {
        const address = () => `${ORIGIN}${route}carry?key=${keys[side]}`
        const run = await startHidden(browser, address, { sayGoodbye: () => farewell.sayGoodbye(side) })
        runs.push(run)
        sides[side].started()
        void run.ended.then(() => fail(new Error(`${browser.name} ended while the data was moving`)))
      }
      const { rows, settings } = await result
      const { count } = mine
      if (rows !== count.rows || settings !== count.settings) {
        throw new Error(`${count.rows} records and ${count.settings} settings became ${rows} and ${settings}`)
      }
      patience = WRITTEN_MS
      log(`Moved ${rows} records and ${settings} settings; ${count.skipped} remembered files have to be picked again`)
      if (count.locked > 0) log(`${count.locked} saved keys could not be read by ${from.name} either; enter them again`)
    } finally {
      clearInterval(watch)
      move = null
      mine.waiting?.taken()
      mine.taker?.(null)
      closed = await Promise.all(runs.map((run) => run.close(patience)))
    }
    // One that had to be ended may not have written everything down.
    if (!closed[0]) throw new Error(`${to.name} did not close by itself`)
  }

  /** The browser that can open the old data: its own, or for Chromium's files another one on a copy. */
  async function readerFor(from, all, copy) {
    if (from.exe && existsSync(from.exe)) return from
    const other = all.find(({ engine: kind }) => kind === from.engine)
    if (!other) return null
    if (from.engine === 'chromium') await copyFiles(folderOf(from), join(DATA_DIR, copy))
    else await cp(folderOf(from), join(DATA_DIR, copy), { recursive: true })
    return { ...other, profile: copy }
  }

  async function bring(from, wanted, all) {
    const next = { ...wanted, profile: freeProfile(wanted.id) }
    const temp = newName()
    const copy = `${COPYING}read-${process.pid}`
    let hasSize = false
    for (const name of readdirSync(DATA_DIR)) if (name.startsWith(COPYING)) remove(join(DATA_DIR, name))
    try {
      if (from.engine === 'chromium' && wanted.engine === 'chromium') hasSize = await copyFiles(folderOf(from), temp)
      else {
        const reader = await readerFor(from, all, copy)
        if (!reader) return null
        const target = { ...next, profile: temp.slice(DATA_DIR.length + 1) }
        await betweenKinds(reader, target)
        await profileFree(target, PROFILE_MS)
      }
      await moveIntoPlace(temp, folderOf(next))
    } finally {
      remove(temp)
      remove(join(DATA_DIR, copy))
    }
    // Before the browser is named: a start in between only opens it a size too small.
    if (hasSize) rmSync(paths.noWindowYet, { force: true })
    else writeFileSync(paths.noWindowYet, '')
    if (!isOwn(wanted)) return next
    const { firstPlace: _, before: __, refused, ...before } = from
    return { ...next, firstPlace: from.engine === 'chromium' ? placeIn(folderOf(from)) : null, before }
  }

  /** What became of the old data while its browser is gone: `{ profile, failed, told }`. */
  function readTrouble(from) {
    try {
      const trouble = JSON.parse(readFileSync(paths.withoutOld, 'utf8'))
      if (trouble.profile === from.profile) return trouble
    } catch (error) {
      if (error.code !== 'ENOENT') log(`The note about the old data could not be read: ${error.message}`)
    }
    return { profile: from.profile, failed: 0, told: false }
  }
  const forgetTrouble = () => rmSync(paths.withoutOld, { force: true })

  /**
   * The old browser is gone and its data cannot be brought along. The person hears that; opening
   * Emboss once more after it starts without the data. Claude hears it too, but decides nothing.
   */
  function startWithout(from, wanted, byPerson) {
    const trouble = readTrouble(from)
    if (!byPerson || !trouble.told) {
      if (byPerson) writeFileSync(paths.withoutOld, JSON.stringify({ ...trouble, told: true }))
      const without = `open Emboss ${byPerson ? 'once more' : 'yourself'} to start without them. They stay in ${folderOf(from)}.`
      if (isOwn(from) || from.id === 'edge') {
        throw new StartError(
          `Emboss could not bring your settings, unsaved work and version history to ${wanted.name}. ` +
            `Close Emboss everywhere, install Chrome or Brave if you have neither, and try again, or ${without}`
        )
      }
      throw new StartError(
        `Emboss kept your settings, unsaved work and version history in ${from.name}, which is not on this PC ` +
          `any more, so they cannot be brought to ${wanted.name}. Install ${from.name} again to get them back, or ${without}`
      )
    }
    forgetTrouble()
    log(`Starting without the data in ${from.profile}, as the person chose: it could not be brought along`)
    return { ...wanted, profile: freeProfile(wanted.id) }
  }

  async function getReady(byPerson) {
    const saved = savedBrowser()
    const { wanted, all } = await chooseBrowser(saved, { hasWindow })
    // When Emboss's own window never opened, everything is still in what was used before it.
    const from = isOwn(saved) && !isOwn(wanted) && saved.before ? saved.before : saved
    if (!from || isSame(from, wanted)) {
      const next = { ...(from ?? { profile: freeProfile(wanted.id) }), ...wanted }
      delete next.refused
      forgetTrouble()
      if (JSON.stringify(next) !== JSON.stringify(saved)) saveBrowser(next)
      return next
    }
    const its = isOwn(from)
      ? ownWindow(from.exe)
      : (all.find(({ exe }) => exe === from.exe) ?? all.find(({ id }) => id === from.id && id !== wanted.id))
    const old = { ...from, exe: its?.exe ?? null }
    if (old.exe) forgetTrouble()
    const { refused } = from
    const tries = refused?.id === wanted.id && refused.exe === wanted.exe ? refused.tries : 0
    if (old.exe && tries >= MAX_TRIES) return old
    // A window of the old one that is still open goes on.
    if (!(await profileFree(old, PROFILE_MS))) {
      if (old.exe) return old
      throw new StartError(`Emboss is still open${isOwn(old) ? '' : ` in ${old.name}`}. Close that window, then open Emboss again.`)
    }
    log(`Emboss now opens in ${wanted.name} (${wanted.id}); bringing the data along from ${old.name} (${old.id})`)
    try {
      const next = await bring(old, wanted, all)
      if (next) {
        saveBrowser(next)
        forgetTrouble()
        log(`Emboss now runs in ${next.name} (${next.profile}); ${old.profile} stays as it was`)
        return next
      }
    } catch (error) {
      log(`The data could not be brought to ${wanted.name}: ${error?.message ?? error}`)
      if (!old.exe) {
        const trouble = readTrouble(old)
        const failed = trouble.failed + 1
        writeFileSync(paths.withoutOld, JSON.stringify({ ...trouble, failed }))
        if (failed < MAX_TRIES) {
          throw new StartError(`Your settings could not be brought to ${wanted.name} (${error?.code ?? error?.message}). Open Emboss again to try once more.`)
        }
      } else {
        saveBrowser({ ...old, refused: { id: wanted.id, exe: wanted.exe, tries: tries + 1 } })
        return old
      }
    }
    const next = startWithout(old, wanted, byPerson)
    saveBrowser(next)
    return next
  }

  let ready = null
  return {
    /**
     * The browser to open now, with the person's data in it. Two that ask at once share one answer,
     * but one the person asks for (`byPerson`) does not take a refusal meant for Claude.
     */
    async ready({ byPerson = false } = {}) {
      if (byPerson && ready && !ready.byPerson) await ready.answer.catch(() => {})
      ready ??= { byPerson, answer: getReady(byPerson).finally(() => (ready = null)) }
      return ready.answer
    },
    isMoving: () => ready !== null,
    /** `GET carry?key=...`: the page for one side, or null. */
    page(key) {
      const side = move && ['from', 'to'].find((name) => secretsMatch(key, move.keys[name]))
      if (!side) return null
      move.keys[side] = randomBytes(32).toString('hex')
      move.sides[side].did('opened its page')
      return carryPage(side, move.secrets[side], farewell.script(side))
    },
    /** What the pages post. Resolves to whether the call was one of theirs. */
    async answer(request, response, action) {
      const mine = move
      const side = action === 'give' ? 'from' : 'to'
      const key = String(request.headers['x-emboss-carry'] ?? '')
      const isEither = action === 'failed' && mine && secretsMatch(key, mine.secrets.from)
      if (!mine || !(isEither || secretsMatch(key, mine.secrets[side]))) return false
      mine.heard = Date.now()
      const it = mine.sides[secretsMatch(key, mine.secrets.from) ? 'from' : 'to']
      const piece = String(request.headers['x-emboss-piece'] ?? '').slice(0, 40)
      const ok = (status = 200) => response.writeHead(status, { 'Cache-Control': 'no-store' }).end()
      if (action === 'take') {
        it.did(`asked for piece ${piece}`)
        const next = mine.waiting ?? (await new Promise((done) => (mine.taker = done)))
        mine.taker = null
        if (!next) return ok(410), true
        mine.waiting = null
        response.writeHead(200, { 'Content-Type': next.type, 'Cache-Control': 'no-store' }).end(next.body)
        it.did(`was given piece ${piece}`)
        next.taken()
        return true
      }
      it.did(`is sending ${action === 'give' ? `piece ${piece}` : action}`)
      const body = await readAllOf(request, () => (mine.heard = Date.now()))
      if (action === 'give') {
        // The last piece says how much there was.
        const text = body.length < 2_000 ? body.toString('latin1') : ''
        const end = /\{"kind":"end"[^}]*\}/.exec(text)
        if (end) mine.count = JSON.parse(end[0])
        await new Promise((taken) => {
          const next = { type: request.headers['content-type'], body, taken }
          if (mine.taker) mine.taker(next)
          else mine.waiting = next
          it.did(`sent piece ${piece}, not yet taken`)
        })
        it.did(`sent piece ${piece}, which was taken`)
        return ok(), true
      }
      const said = JSON.parse(body.toString('utf8'))
      if (action === 'done') mine.finish(said)
      else mine.fail(new Error(String(said.error)))
      return ok(), true
    }
  }
}

async function readAllOf(request, heard) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    heard()
    size += chunk.length
    if (size > MAX_PIECE) throw new Error('A piece is too big to move')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
