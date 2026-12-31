// Which editor runs: the person's window, one without a window for Claude alone, or none. Never
// both, since they share one browser profile. Whoever wants the window gets it with the documents
// the other one had open, unsaved changes included; Claude's calls wait while that happens.
//
// Just one page is the editor at a time, whatever else the browser opens: a page asks for the place before
// it starts (`claim`), and one that does not get it stays empty.
//
// The page says what it has open when it is told to leave, and the next page opens it again:
//   arrive   a page that just loaded asks what was open before it
//   settled  it has opened that, and calls may go on
//   leave    (event) the page without a window has to go
//   left     its answer: what it has open; the file below keeps it for the next page
//   open     what it has open now and which session works where, for the page after a crash
//   closed   the person closed or reloaded the window, unlike one that crashed
//   copies   whether it keeps recovery copies, when that changes (`settled` says it first)
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

import { paths } from './config.mjs'
import { NeedsWindow, StartError } from './errors.mjs'

/** How long a new editor may take until its documents are open, from when it may start. */
const SETTLE_MS = 60_000
/** One without a window that says nothing for this long as it starts is started once more. */
const QUIET_MS = 25_000
/** How long Claude's running calls may go on once the window was asked for. */
const CALLS_MS = 15_000
/** A page that reloads is back within this. */
const RELOAD_MS = 5_000
const HURRY_MS = 400
/** How long Windows may take to end one that is done. */
const ENDED_MS = 30_000
const STAYS =
  'Emboss works without a window right now, with unsaved work that it could not hand over, and it ' +
  'keeps no recovery copies. It goes on, so that nothing is lost. Have Claude save the documents, ' +
  'then open Emboss again.'
/** A page that got the place holds its line to the server within this. */
const CLAIM_MS = 15_000
/** Documents that keep the editor from starting are given up after this many starts. */
const MAX_TRIES = 3

const pause = (ms, value) => sleep(ms, value, { ref: false })

function readOpenDocuments() {
  try {
    return JSON.parse(readFileSync(paths.openDocuments, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') console.error(`The list of open documents could not be read: ${error.message}`)
    return null
  }
}
const saveOpenDocuments = (value) => writeFileSync(paths.openDocuments, JSON.stringify(value), { mode: 0o600 })
const forgetOpenDocuments = () => rmSync(paths.openDocuments, { force: true })

/**
 * `ticketUrl()` makes an address that lets one page without a window in; `running()` counts
 * Claude's calls under way. `leaveMs` is how long the page may take to write down what it has open.
 * `quietMs` is how long one may say nothing as it starts.
 * `start(makeUrl, stillNeeded)` runs the browser without a window (`hidden.mjs`), and `getReady()`
 * resolves once the one for the window has the person's data (`carry-over.mjs`).
 * With `needsWindow` the pages are of a build that knows only windows, and says none of the above.
 */
export function createEditor({ ticketUrl, running, log, leaveMs = 30_000, quietMs = QUIET_MS, needsWindow = false, start, getReady = async () => {} }) {
  /** The open pages' event streams, and whether each is the one without a window. */
  const pages = new Map()
  /** Those of them in Emboss's own window, of which one can run on the profile. */
  const own = new WeakSet()
  let hidden = null
  let launching = null
  /** Set while an editor starts or gives way to another. */
  let change = null
  let onLeft = null
  /** Whether the page without a window has its unsaved work in recovery copies too. */
  let hasCopies = false
  /** How many documents the window got from the page before it. */
  let brought = 0
  /** The one page that is the editor, and until when it may be without its line to the server. */
  let holder = null
  /** Whether pages of this build ask to be the editor, as those before 1.0.0 did not. */
  let claims = false
  /** What the page opened last by us shows, unlike a page that the browser opened by itself. */
  let admitted = null
  /** How far the page that starts has come, and when it said so. */
  let heard = { step: 'nothing', at: 0 }

  const hear = (step) => (heard = { step, at: Date.now() })
  const count = (isHidden) => [...pages.values()].filter((value) => value === isHidden).length
  const shown = () => count(false)
  const isPlaceTaken = () => holder !== null && (holder.stream !== null || Date.now() < holder.until)

  function begin(to) {
    let resolve
    const done = new Promise((ready) => (resolve = ready))
    let timer
    const mine = {
      to,
      done,
      /** Whether a page of ours is on its way, and no other may be the editor. */
      awaits: false,
      finish(error = null) {
        clearTimeout(timer)
        if (change === mine) change = null
        resolve(error)
      },
      expect() {
        timer = setTimeout(() => {
          log(`The editor (${to}) was not ready in time (last heard: ${heard.step})`)
          mine.finish(new StartError('Emboss took too long to open.'))
        }, SETTLE_MS)
        timer.unref()
      }
    }
    change = mine
    return mine
  }

  /** Its browser has ended; its line to the server can stay open longer. */
  function forgetHiddenPages() {
    for (const [stream, isHidden] of pages) {
      if (!isHidden) continue
      pages.delete(stream)
      if (holder?.stream === stream) holder = null
    }
  }

  /** Resolves once no editor is starting or giving way. */
  async function steady() {
    while (change) await change.done
  }

  /** Starts one for the calls that wait for `mine`; resolves to its browser, or to null without one. */
  async function openHidden(mine) {
    // A window whose server ended keeps the profile, and finds this one within moments.
    const makeUrl = () => {
      mine.awaits = true
      return ticketUrl()
    }
    hear('nothing')
    launching = start(makeUrl, () => shown() === 0)
    try {
      const browser = await launching
      if (!browser) {
        mine.finish()
        return null
      }
      hidden = { browser }
      hear(heard.step)
      log(`Editor without a window started (${browser.pid})`)
      void browser.ended.then(() => {
        if (hidden?.browser !== browser) return
        // What it had not saved is in its recovery copies, which the next page opens.
        log('Editor without a window ended by itself')
        hidden = null
        forgetHiddenPages()
        mine.finish(new StartError('Emboss closed while it was opening.'))
      })
      return browser
    } catch (error) {
      mine.finish(error)
      return null
    } finally {
      launching = null
    }
  }

  /** Resolves to true once the page that starts said nothing for `quietMs`, or to false when done. */
  async function goesQuiet(mine) {
    let isDone = false
    void mine.done.then(() => (isDone = true))
    for (;;) {
      const left = heard.at + quietMs - Date.now()
      if (left <= 0) return true
      await Promise.race([mine.done, pause(left)])
      if (isDone) return false
    }
  }

  async function startHidden() {
    const mine = begin('hidden')
    const browser = await openHidden(mine)
    if (browser && (await goesQuiet(mine)) && hidden?.browser === browser) {
      log(`The editor without a window went quiet (last heard: ${heard.step}); it starts anew`)
      // A window that is asked for meanwhile waits until this one is gone, as for any that starts.
      launching = endHidden({ save: false })
      await launching
      launching = null
      if (change === mine && (await openHidden(mine))) mine.expect()
    }
    const error = await mine.done
    // A window that was asked for meanwhile took over, and has the calls wait for it.
    if (error) {
      if (hidden && !change) await endHidden({ save: false })
      throw error
    }
  }

  /** Makes sure an editor can answer Claude, without opening a window. */
  async function ensure() {
    for (;;) {
      if (change) {
        const error = await change.done
        if (error) throw error
      } else if (shown() > 0) return
      else if (needsWindow) throw new NeedsWindow('This version of Emboss works for Claude in its window only.')
      else if (!hidden) await startHidden()
      else {
        const { browser } = hidden
        const since = Date.now()
        let hurried = false
        while (hidden && !change && count(true) === 0 && Date.now() - since < RELOAD_MS) {
          await pause(100)
          // Its browser was probably ended, which can take a while to be over.
          if (hurried || Date.now() - since < HURRY_MS) continue
          hurried = true
          browser.hurry()
        }
        if (change || !hidden) continue
        if (count(true) > 0) return
        log('The page without a window is gone; it starts anew')
        await endHidden({ save: false })
      }
    }
  }

  async function askToLeave(browser, idle) {
    const deadline = Date.now() + CALLS_MS
    while (running() > 0 && Date.now() < deadline) await pause(50)
    const left = new Promise((done) => (onLeft = done))
    for (const [page, isHidden] of pages) {
      if (isHidden) page.write(`event: leave\ndata: ${JSON.stringify({ idle })}\n\n`)
    }
    const answered = await Promise.race([left, pause(leaveMs, false), browser.ended.then(() => false)])
    onLeft = null
    return answered
  }

  /** Resolves to false when it goes on, since its unsaved work would be lost. */
  async function endHidden({ save, idle = false }) {
    const { browser } = hidden
    const asked = Date.now()
    if (save && !(await askToLeave(browser, idle))) {
      if (hidden && !hasCopies) {
        log('The page did not say what it has open and keeps no recovery copies, so it stays')
        return false
      }
      log('The page did not say what it has open; its recovery copies are opened instead')
    }
    hidden = null
    const left = Date.now()
    await browser.close()
    // An update renames the program folder next, which a program that is still ending would prevent.
    if (idle) await Promise.race([browser.ended, pause(ENDED_MS)])
    forgetHiddenPages()
    log(`Editor without a window closed (documents kept in ${left - asked} ms, ended in ${Date.now() - left} ms)`)
    return true
  }

  /** Clears the way for the window, which is about to open; calls wait until it is ready. */
  async function toWindow({ byPerson = false, again = false } = {}) {
    if (shown() > 0) return
    // Asked for twice: the second waits as long as the first.
    if (change?.to === 'window' && !again) return change.isReady
    if (change?.to === 'window') {
      // The window made ready did not open. Calls go on waiting, for the one that opens instead.
      const failed = change
      await failed.isReady.catch(() => {})
      if (change !== failed) return toWindow({ byPerson })
      failed.finish()
    }
    const before = change
    const mine = begin('window')
    let ready, refuse
    mine.isReady = new Promise((done, fail) => ([ready, refuse] = [done, fail]))
    mine.isReady.catch(() => {})
    try {
      await launching?.catch(() => undefined)
      // One that had not opened its documents yet has nothing of its own to keep.
      if (hidden && !(await endHidden({ save: !before }))) {
        mine.finish()
        throw new StartError(STAYS)
      }
      mine.awaits = true
      await getReady({ byPerson })
      mine.expect()
    } catch (error) {
      mine.finish(error)
      refuse(error)
      throw error
    } finally {
      ready()
      before?.finish()
    }
  }

  return {
    shown,
    brought: () => brought,
    isHidden: () => hidden !== null,
    moving: () => change?.to ?? null,
    steady,
    ensure,
    toWindow,
    /**
     * Ends the one without a window, if it runs; its documents wait for the next start. Resolves
     * to false when it stays, with work that would be lost.
     */
    async end() {
      await steady()
      if (!hidden) return true
      const mine = begin('end')
      return endHidden({ save: true, idle: true }).finally(() => mine.finish())
    },
    /**
     * Has the page that shows `key` be the next editor. When it is in Emboss's own window, the one
     * before has ended, though its line can outlast its program. A page in a browser stays.
     */
    admit(key, isOwn = false) {
      admitted = key
      const ended = isOwn ? [...pages].filter(([stream, isHidden]) => !isHidden && own.has(stream)) : []
      if (ended.length > 0) {
        for (const [stream] of ended) pages.delete(stream)
        if (holder?.stream && !pages.has(holder.stream)) holder = null
        // It was not made way for, as a window seemed to be there; calls wait for it like for any other.
        if (!change && shown() === 0) {
          const mine = begin('window')
          mine.isReady = Promise.resolve()
          mine.awaits = true
          mine.expect()
        }
      }
      hear('its address')
      // One that asked and then went, before it had its line to the server, is not waited for.
      if (holder && !holder.stream) holder = null
    },
    /** Whether pages have to show that they are the editor. */
    claims: () => claims,
    /**
     * Whether a page that just loaded, and has done nothing yet, may be the editor. Without our key
     * it is a window that loads again after the server did, or one the browser opened by itself.
     */
    claim(page, key, isHidden) {
      claims = true
      if (isPlaceTaken()) return false
      const isOurs = key !== undefined && key === admitted
      if (!isOurs && (isHidden || hidden || change?.awaits)) return false
      holder = { page, stream: null, until: Date.now() + CLAIM_MS }
      hear('claim')
      return true
    },
    /**
     * Whether a page that is an editor already is the one here. A window goes on when the server
     * ended and another started; an editor without a window ends with its server.
     */
    keeps(page, isHidden) {
      if (holder?.page === page) return true
      if (isHidden || hidden || isPlaceTaken()) return false
      log('The window goes on with this server')
      holder = { page, stream: null, until: Date.now() + CLAIM_MS }
      if (change?.to === 'window') change.finish()
      return true
    },
    hold(stream, isHidden, page, isOwn = false) {
      pages.set(stream, isHidden)
      if (isOwn) own.add(stream)
      if (holder && holder.page === page) holder.stream = stream
      if (needsWindow) change?.finish()
      stream.once('close', () => {
        pages.delete(stream)
        if (holder?.stream === stream) holder = { page, stream: null, until: 0 }
      })
    },
    /** Whether the line of a page still counts. */
    hasLine: (stream) => pages.has(stream),
    tellShown(news) {
      for (const [page, isHidden] of pages) if (!isHidden) page.write(news)
    },
    /** What the page before had open: its list, or its session if it gave none. */
    arrive(isHidden) {
      hear('arrive')
      if (!isHidden) brought = 0
      const open = readOpenDocuments()
      if (!open) return {}
      const { list, session, window, closed, open: left } = open
      // A person who opens a window after a crash is asked about its documents there, and what they
      // closed stays closed.
      const onHome = session ? { session, window, closed, home: true, open: left } : {}
      if (window && (closed || !isHidden)) {
        forgetOpenDocuments()
        return onHome
      }
      const tries = (open.tries ?? 0) + 1
      if (tries > MAX_TRIES) {
        log('The documents open before could not be opened again; they are among the recovered ones on Home')
        forgetOpenDocuments()
        return onHome
      }
      saveOpenDocuments({ ...open, tries })
      if (!isHidden) brought = list?.documents?.length ?? 0
      return { list, session, window, open: left }
    },
    settled(isHidden, session, keepsCopies = false, open = undefined) {
      if (isHidden) hasCopies = keepsCopies
      // For the page after one that crashes: `window` has it ask first whether that one did.
      saveOpenDocuments({ session, ...(isHidden ? {} : { window: true }), open })
      if (change?.to === (isHidden ? 'hidden' : 'window')) change.finish()
    },
    /** What the page with that session has open now; any other's word is out of date. */
    has(session, open) {
      const kept = readOpenDocuments()
      if (session && kept?.session === session) saveOpenDocuments({ ...kept, open })
    },
    /** The window with that session was closed or reloaded, not ended by a crash. */
    closed(session) {
      const kept = readOpenDocuments()
      if (session && kept?.session === session) saveOpenDocuments({ ...kept, closed: true })
    },
    keepsCopies(value) {
      hasCopies = value
    },
    left(list) {
      if (!onLeft) return false
      saveOpenDocuments({ list })
      onLeft(true)
      return true
    }
  }
}
