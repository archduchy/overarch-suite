import { screenCenterInWorld } from '@open-pencil/core/geometry'
import { SECOND_MS, sleep } from '@open-pencil/std/timing'

import { stopAutomationCalls } from '@/app/automation/bridge/server'
import { openSessionDocuments } from '@/app/automation/bridge/target'
import { tellLocalApp } from '@/app/automation/mcp/local-app'
import { isDiskPath } from '@/app/document/io/served'
import { recoveryEnabled } from '@/app/document/recovery/preferences'
import { endRecoverySession, startRecoverySession } from '@/app/document/recovery/session'
import type { EditorStore } from '@/app/editor/session'
import { commitFocusedField } from '@/app/shell/commit-field'
import { activeTab, getTabsSnapshot, type Tab } from '@/app/tabs'
import { isUntouchedDocument } from '@/app/tabs/open/show'

import type { DocumentOrigin, OpenDocument, OpenDocuments } from './schema'

/** Storage that does not answer must not hold up the window; the edits then go in a copy. */
const STORAGE_SAVE_MS = 5 * SECOND_MS
/** How many documents an editor nobody used for a while opens again when it is next needed. */
const KEPT_WHEN_IDLE = 8

/** How the next page gets the document, once its unsaved changes are where that page finds them. */
async function originOf(store: EditorStore): Promise<DocumentOrigin> {
  if (isUntouchedDocument(store)) return { from: 'nothing', kind: store.state.documentKind }
  const binding = store.getStorageBinding()
  if (binding && store.hasUnsavedChanges()) {
    const saved = store.saveFigFile({ unattended: true }).catch((error: unknown) => {
      console.warn(`[Handover] Could not save "${store.state.documentName}" to its storage:`, error)
      return false
    })
    await Promise.race([saved, sleep(STORAGE_SAVE_MS)])
  }
  if (!store.hasUnsavedChanges()) {
    if (binding) return { from: 'storage', name: store.state.documentName, binding }
    const path = store.getDocumentFilePath()
    if (isDiskPath(path)) return { from: 'file', path }
  }
  await store.keepRecoveryCopy()
  return { from: 'copy', copy: store.getRecoveryId() }
}

function viewOf(store: EditorStore): OpenDocument['view'] {
  const { width, height } = store.getViewportSize()
  const { zoom } = store.state
  if (width <= 0 || height <= 0 || zoom <= 0) return null
  const { x, y } = screenCenterInWorld(store.state, width, height)
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y, zoom } : null
}

async function describe({ id, store }: Tab): Promise<OpenDocument> {
  const { currentPageId: pageId, selectedIds } = store.state
  const selection = [...selectedIds]
  return { id, origin: await originOf(store), pageId, view: viewOf(store), selection }
}

/**
 * The open documents, each kept so that another page can open it as it is now. One that cannot be
 * kept is left out, with its last recovery copy still on Home. With recovery off it has none, so
 * this throws and nothing is handed over.
 */
export async function listOpenDocuments(idle: boolean): Promise<OpenDocuments> {
  const documents: OpenDocument[] = []
  for (const tab of getTabsSnapshot()) {
    // The tour's document goes with its page.
    if (tab.kind !== 'document' || tab.store.state.practice) continue
    try {
      documents.push(await describe(tab))
    } catch (error) {
      if (!recoveryEnabled.value) throw error
      console.warn(`[Handover] Could not keep "${tab.store.state.documentName}":`, error)
    }
  }
  const front = activeTab.value
  return {
    documents: idle ? worthReopening(documents) : documents,
    active: front?.kind === 'document' && !front.store.state.practice ? front.id : null,
    sessions: openSessionDocuments()
  }
}

/**
 * After a pause only the documents opened last come back, so they do not pile up over the days.
 * The others are in their files, or among the recovered ones on Home when that is on.
 */
function worthReopening(documents: readonly OpenDocument[]): OpenDocument[] {
  const touched = documents.filter(({ origin }) => origin.from !== 'nothing')
  const recent = new Set(touched.slice(-KEPT_WHEN_IDLE))
  return touched.filter(
    (document) =>
      recent.has(document) || (document.origin.from === 'copy' && !recoveryEnabled.value)
  )
}

/**
 * Hands the open documents over, after which this page only waits to be closed. When it rejects,
 * they were not taken, and this page keeps them and stays in use.
 */
export async function leave(
  idle: boolean,
  tell: typeof tellLocalApp = tellLocalApp
): Promise<void> {
  stopAutomationCalls(
    new Error(
      'Emboss was being moved to its window, so this call was stopped. Look at the document to ' +
        'see what it did, then call it again.'
    )
  )
  commitFocusedField()
  const list = await listOpenDocuments(idle)
  // The copies are the next page's to open, not a running session's or a crashed one's.
  endRecoverySession()
  try {
    await tell('left', list)
  } catch (error) {
    startRecoverySession()
    throw error
  }
}
