/**
 * Preloaded before `start.ts`: stands in for the browser page an editor starts in, before any of
 * the app's code reads it. `FIRST_RUN_STORED` is what the profile holds and `FIRST_RUN_COOKIE` the
 * page's cookies.
 */
import { Window } from 'happy-dom'

const page = new Window({ url: 'http://127.0.0.1/' })
const cookies = process.env.FIRST_RUN_COOKIE
if (cookies) page.document.cookie = cookies
const stored = process.env.FIRST_RUN_STORED
// oxlint-disable-next-line @open-pencil/runtime/no-direct-storage-access -- Fills the profile before the app reads it.
if (stored) page.localStorage.setItem('open-pencil:preferences:v1', stored)

Object.assign(globalThis, {
  window: page,
  document: page.document,
  // oxlint-disable-next-line @open-pencil/runtime/no-direct-storage-access -- Stands in for the browser's.
  localStorage: page.localStorage,
  Storage: page.Storage,
  StorageEvent: page.StorageEvent,
  CustomEvent: page.CustomEvent
})
