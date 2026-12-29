import * as v from 'valibot'

import type { MCPToolScope } from '@open-pencil/mcp/tools'
import { randomHex } from '@open-pencil/std/random'
import { SECOND_MS, sleep } from '@open-pencil/std/timing'

import { mcpFailure, MCPStartupError } from './failure'
import { keepPageKey, keptPageKey } from './storage'

/**
 * Whether this build is the local app (`vite build --mode local-app`): the web editor in a window
 * of its own, served from 127.0.0.1 by a small server that also runs the MCP server. That server
 * hands the token over when the page asks from its own address; nothing secret is in the build.
 */
export const IS_LOCAL_APP: boolean =
  typeof __OPENPENCIL_LOCAL_APP__ === 'boolean' && __OPENPENCIL_LOCAL_APP__

/** Whether the cookie the local app's server sets as a page enters says it shows in no window. */
export function saysHidden(cookies: string): boolean {
  return cookies.split(';').some((cookie) => cookie.trim() === 'emboss_editor=hidden')
}

/**
 * Whether this page runs without a window, for an agent alone. Nobody can see it or answer it, so
 * whatever is meant for a person waits until `show_window` moves the documents to a window.
 */
export const RUNS_HIDDEN: boolean =
  IS_LOCAL_APP && typeof document !== 'undefined' && saysHidden(document.cookie)

/** Where the local app's server answers its own page (`app/lib/server.mjs`, beside this repository). */
const APP_PATH = '/__openpencil/app/'
const SESSION_PATH = `${APP_PATH}session`
const PRESENCE_PATH = `${APP_PATH}presence`

const sessionSchema = v.object({
  token: v.pipe(v.string(), v.nonEmpty()),
  port: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(65535)),
  /** The script an agent starts to reach the app over stdio; a server may not name it. */
  entry: v.optional(v.pipe(v.string(), v.nonEmpty())),
  /** The Node.js that comes with the app, for a copy that brings its own. */
  node: v.optional(v.pipe(v.string(), v.nonEmpty()))
})
export type LocalAppSession = v.InferOutput<typeof sessionSchema>

export interface LocalAppConfiguration {
  disabledTools: string[]
  scope: MCPToolScope
}

/** What the server gave this page as the one editor; it goes with everything the page asks. */
let editorPass: string | null = null

/** The headers of what this page asks its server. */
export const localAppHeaders = (): Record<string, string> => ({
  'Content-Type': 'application/json',
  ...(editorPass ? { 'X-Emboss-Page': editorPass } : {})
})

/** The server names a page it opened by this in its address; one Edge opened by itself has none. */
const PAGE_KEY = 'emboss_page'

/** The key from the address, which is cleared of it, or the one this page had before a reload. */
function takePageKey(): string | undefined {
  const url = new URL(window.location.href)
  const key = url.searchParams.get(PAGE_KEY)
  if (!key) return keptPageKey()
  url.searchParams.delete(PAGE_KEY)
  history.replaceState(history.state, '', url)
  keepPageKey(key)
  return key
}

const passSchema = v.object({ pass: v.pipe(v.string(), v.nonEmpty()) })
/** A page that reloads can be faster than the word that it went. */
const CLAIM_MS = 5 * SECOND_MS

/**
 * Asks to be the one page that is the editor, before anything starts. A page that may not be has to
 * stay empty: two would answer agents in turn, and take the recovery copies from each other.
 */
export async function claimEditor(
  fetcher: typeof fetch = fetch,
  patience = CLAIM_MS
): Promise<boolean> {
  const body = JSON.stringify({ page: randomHex(32), key: takePageKey() })
  for (const deadline = Date.now() + patience; ; await sleep(SECOND_MS / 4)) {
    const request = { method: 'POST', headers: localAppHeaders(), body }
    const response = await fetcher(`${APP_PATH}claim`, request).catch(() => null)
    if (response?.ok) {
      editorPass = v.parse(passSchema, await response.json()).pass
      return true
    }
    // Another browser at this address, which shares nothing with the app's window.
    if (response?.status === 403) return true
    if (Date.now() > deadline) return false
  }
}

/** Applies the page's tool settings to the MCP server and answers where it runs and its token. */
export async function openLocalAppSession(
  configuration: LocalAppConfiguration,
  fetcher: typeof fetch = fetch
): Promise<LocalAppSession> {
  const response = await fetcher(SESSION_PATH, {
    method: 'POST',
    headers: localAppHeaders(),
    body: JSON.stringify(configuration)
  })
  // A copy for friends is served without Claude's side, which is no failure to repair.
  if (response.status === 404) {
    throw new MCPStartupError('This copy has no MCP server', mcpFailure('not-included'))
  }
  if (!response.ok) throw new Error(`The local app's server answered ${response.status}`)
  return v.parse(sessionSchema, await response.json())
}

/** Kept here, so it is not collected as garbage while the page is open. */
let presence: EventSource | null = null

/**
 * Tells the local app's server a window is open for as long as this page lives, since the server
 * stops after the last one closes. An `EventSource` connects again by itself when the server restarts.
 */
export function holdLocalAppOpen(): void {
  if (IS_LOCAL_APP) presence ??= new EventSource(`${PRESENCE_PATH}?page=${editorPass ?? 'none'}`)
}

/**
 * Hears that something from outside the app waits to be taken, a clicked link (`join-link`) or files
 * it was started with (`given-files`), which the server tells every open window; returns the
 * unsubscribe. Only the local app has such a server.
 */
export function onWaiting(what: 'join-link' | 'given-files', handler: () => void): () => void {
  const source = presence
  source?.addEventListener(what, handler)
  return () => source?.removeEventListener(what, handler)
}

const leaveSchema = v.object({ idle: v.boolean() })

/**
 * Hears that this page, which runs without a window, has to go: to the window the person opened,
 * or, when `idle`, because no agent used it for a while. Returns the unsubscribe.
 */
export function onToldToLeave(handler: (idle: boolean) => void): () => void {
  const source = presence
  const told = (event: MessageEvent<string>) =>
    handler(v.parse(leaveSchema, JSON.parse(event.data)).idle)
  source?.addEventListener('leave', told)
  return () => source?.removeEventListener('leave', told)
}

/**
 * Tells the server how a page takes over from another: it `arrive`d and asks what was open, it
 * `settled` with that open, or it `left`, with what it had open. It says what is `open` whenever
 * that changes, with `closed` that the person closes or reloads the window, and with `copies` that
 * its recovery was switched on or off.
 */
export async function tellLocalApp(
  action: 'arrive' | 'settled' | 'open' | 'closed' | 'copies' | 'left',
  body: unknown = {},
  fetcher: typeof fetch = fetch
): Promise<unknown> {
  const response = await fetcher(APP_PATH + action, {
    method: 'POST',
    headers: localAppHeaders(),
    body: JSON.stringify(body),
    // It is said as the page goes.
    keepalive: action === 'closed'
  })
  if (!response.ok) throw new Error(`The local app's server answered ${response.status}`)
  return response.json()
}
