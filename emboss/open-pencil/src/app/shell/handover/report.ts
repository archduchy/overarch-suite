import { watch } from 'vue'

import { SECOND_MS, sleep } from '@open-pencil/std/timing'

import { openSessionDocuments } from '@/app/automation/bridge/target'
import { tellLocalApp } from '@/app/automation/mcp/local-app'
import { isDiskPath } from '@/app/document/io/served'
import { recoverySessionId } from '@/app/document/recovery/session'
import { activeTab, getTabsSnapshot } from '@/app/tabs'

import type { OpenNow } from './schema'

/** A server that ended comes back within seconds, or not at all. */
const RETRY_MS = 5 * SECOND_MS

export function openNow(): OpenNow {
  const documents = getTabsSnapshot().flatMap(({ id, kind, store }) => {
    if (kind !== 'document') return []
    const path = store.getDocumentFilePath()
    return {
      id,
      name: store.state.documentName,
      copy: store.getRecoveryId(),
      path: isDiskPath(path) ? path : null
    }
  })
  const front = activeTab.value
  return {
    documents,
    active: front?.kind === 'document' ? front.id : null,
    sessions: openSessionDocuments()
  }
}

/** Keeps the server's word of what is open current; returns the stop. */
export function reportOpenDocuments(tell: typeof tellLocalApp = tellLocalApp): () => void {
  let latest = ''
  let sent = ''
  let sending = false
  let isOut = false

  /** One at a time, so that an older word never lands last. */
  async function send(): Promise<void> {
    if (sending || sent === latest) return
    sending = true
    const next = latest
    try {
      await tell('open', { session: recoverySessionId, open: JSON.parse(next) })
      sent = next
      isOut = false
    } catch (error) {
      if (!isOut)
        console.warn('[Handover] The server does not hear what is open; trying again:', error)
      isOut = true
      await sleep(RETRY_MS)
    } finally {
      sending = false
    }
    void send()
  }

  return watch(
    () => JSON.stringify(openNow()),
    (now) => {
      latest = now
      void send()
    },
    { immediate: true }
  )
}
