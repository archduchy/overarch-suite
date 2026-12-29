import * as v from 'valibot'
import { watch } from 'vue'

import { SECOND_MS } from '@open-pencil/std/timing'

import { noteUnexpectedRestart } from '@/app/automation/bridge/restart'
import { takeSessionDocuments } from '@/app/automation/bridge/target'
import {
  IS_LOCAL_APP,
  onToldToLeave,
  RUNS_HIDDEN,
  tellLocalApp
} from '@/app/automation/mcp/local-app'
import { whenFilesServed } from '@/app/document/io/served'
import { recoveryEnabled } from '@/app/document/recovery/preferences'
import { recoverySessionId, recoverySessionStates } from '@/app/document/recovery/session'
import type { EditorStore } from '@/app/editor/session'
import { switchPageUndrawn } from '@/app/presence/pages'
import { openBrowserFileFromURL } from '@/app/shell/menu/files'
import {
  createDocumentTab,
  createHomeTab,
  documentStores,
  getTabForStore,
  keepTabId,
  keepTabIdsOfCopies,
  listRecoverySnapshots,
  openStorageDocumentInNewTab,
  restoreRecoverySnapshot,
  switchTab
} from '@/app/tabs'

import { leave } from './leave'
import { openNow, reportOpenDocuments } from './report'
import {
  arrivalSchema,
  type DocumentOrigin,
  type OpenDocument,
  type OpenDocuments,
  type OpenNow
} from './schema'

/**
 * How the editor moves between the window a person looks at and one without a window, where agents
 * work while nobody asked to see them. Both share one browser profile, so one page goes before the
 * other comes; the documents move with it, unsaved changes included. Only undo starts anew.
 */

/** The page reaches the server that reads files some seconds after it loads, on a busy PC. */
const FILES_WAIT_MS = 30 * SECOND_MS

async function openOrigin(origin: DocumentOrigin): Promise<EditorStore> {
  if (origin.from === 'copy') return restoreRecoverySnapshot(origin.copy)
  if (origin.from === 'nothing') return createDocumentTab(origin.kind).store
  if (origin.from === 'storage') {
    const { documentId, ...location } = origin.binding
    const document = { id: documentId, name: origin.name, updatedAt: new Date().toISOString() }
    return openStorageDocumentInNewTab(document, location)
  }
  const files = await whenFilesServed(FILES_WAIT_MS)
  if (!files) throw new Error('The MCP server is not connected')
  return openBrowserFileFromURL(files.url(origin.path), {
    path: origin.path,
    headers: files.headers
  })
}

async function reopen({ id, origin, pageId, view, selection }: OpenDocument): Promise<void> {
  // From Home, so that it takes no untouched document's tab.
  createHomeTab()
  const store = await openOrigin(origin)
  const tab = getTabForStore(store)
  if (!tab) return
  keepTabId(tab, id)
  if (store.graph.getNode(pageId)?.type !== 'CANVAS') return
  if (store.state.currentPageId !== pageId) await switchPageUndrawn(store, pageId)
  if (view) store.centerOn(view.x, view.y, view.zoom)
  const selected = selection.filter((layer) => store.graph.getNode(layer))
  if (selected.length > 0) store.select(selected)
}

/** Opens each document by itself, so that one that cannot be opened leaves the others to open. */
async function each<T>(items: readonly T[], open: (item: T) => Promise<unknown>): Promise<void> {
  for (const item of items) {
    try {
      await open(item)
    } catch (error) {
      console.warn('[Handover] Could not open a document again:', error)
    }
  }
}

export async function openAgain({ documents, active, sessions }: OpenDocuments): Promise<void> {
  // First, so that a session whose document cannot be opened hears that rather than change another.
  takeSessionDocuments(sessions)
  await each(documents, reopen)
  if (active === null || !switchTab(active)) createHomeTab()
}

interface PageBefore {
  session: string
  open?: OpenNow
  /** The person finds its unsaved work on Home, rather than have it opened here. */
  home?: boolean
  /** They closed that page themselves. */
  closed?: boolean
}

/**
 * Opens the unsaved work of a page that went without handing it over, unless it is to stay on Home,
 * and has agents hear what became of the documents it had open.
 */
export async function openCopiesOf({
  session,
  open: before,
  home = false,
  closed = false
}: PageBefore): Promise<void> {
  const order = before?.documents.map(({ copy }) => copy) ?? []
  const had = new Set(order)
  // Also those that a page in between, which ended while it opened them, had made its own.
  const copies = (await listRecoverySnapshots()).filter(
    ({ id, sessionId }) => sessionId === session || had.has(id)
  )
  // In the order they were open; ones nobody told of come first, since the last opened is in front.
  copies.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
  // Everything was saved, so nothing waits for anybody.
  if (closed && copies.length === 0) return
  const restored = new Map<string, { id: string; name: string; was?: string }>()
  await each(home ? [] : copies, async ({ id: copy }) => {
    const store = await restoreRecoverySnapshot(copy)
    const id = getTabForStore(store)?.id
    if (id === undefined) return
    const was = before?.documents.find((document) => document.copy === copy)?.id
    restored.set(copy, {
      id,
      name: store.state.documentName,
      ...(was !== id && was ? { was } : {})
    })
  })
  const front = before?.documents.find(({ id }) => id === before.active)
  const shown = front && restored.get(front.copy)
  if (shown) switchTab(shown.id)
  noteUnexpectedRestart({
    byPerson: closed,
    restored: [...restored.values()],
    waiting: copies.filter(({ id }) => !restored.has(id)).map((copy) => copy.documentName),
    closed: before?.documents.filter(({ copy }) => !copies.some(({ id }) => id === copy)) ?? [],
    sessions: before?.sessions.map(([agent]) => agent)
  })
}

/**
 * With recovery off, copies are made for a move alone. They go once the server knows that this
 * page has the documents: until then they are what the next page would open.
 */
async function dropMovedCopies(): Promise<void> {
  if (recoveryEnabled.value) return
  await each(documentStores(), (store) => store.discardRecovery())
}

export async function arrive(tell: typeof tellLocalApp = tellLocalApp): Promise<void> {
  try {
    const { list, session, window, closed, home, open } = v.parse(
      arrivalSchema,
      await tell('arrive')
    )
    if (open) {
      // Sessions whose document stays closed hear that, rather than change another.
      takeSessionDocuments(open.sessions)
      keepTabIdsOfCopies(open.documents.map(({ copy, id }) => [copy, id] as const))
    }
    if (list) await openAgain(list)
    // What a person closed stays closed, with its copies on Home; a crash is another matter. A page
    // that said nothing of its documents is from before it said whether it was closed.
    else if (session && (open || !window || (await recoverySessionStates()).crashed.has(session))) {
      await openCopiesOf({ session, open, home, closed })
    }
  } catch (error) {
    console.warn('[Handover] Could not take over what was open:', error)
  }
  await tell('settled', {
    session: recoverySessionId,
    keepsCopies: recoveryEnabled.value,
    open: openNow()
  })
  await dropMovedCopies()
}

/**
 * Opens what the page before this one had open, then says agents' calls may go on, and hands the
 * documents over when this one has to go. Only the local app has such a server.
 */
export async function takeOver(): Promise<void> {
  if (!IS_LOCAL_APP) return
  if (RUNS_HIDDEN) {
    onToldToLeave((idle) => {
      void leave(idle)
        .catch((error: unknown) => {
          console.error('[Handover]', error)
          return dropMovedCopies()
        })
        .catch((error: unknown) => console.error('[Handover]', error))
    })
    // The server ends a page that does not answer only while its unsaved work is in copies.
    watch(recoveryEnabled, (keepsCopies) => {
      void tellLocalApp('copies', { keepsCopies }).catch((error: unknown) =>
        console.error('[Handover]', error)
      )
    })
  } else {
    window.addEventListener('pagehide', () => {
      // A server that is gone hears nothing; the next page then takes it for a crash.
      void tellLocalApp('closed', { session: recoverySessionId }).catch(() => undefined)
    })
  }
  await arrive()
  reportOpenDocuments()
}
