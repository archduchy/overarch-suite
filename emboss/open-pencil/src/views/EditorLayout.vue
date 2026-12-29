<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { onMounted, onScopeDispose, watch } from 'vue'

import { provideLibraryAssetSource } from '@open-pencil/vue/controls/library-assets'

import { IS_LOCAL_APP, RUNS_HIDDEN } from '@/app/automation/mcp/local-app'
import { followClickedLinks } from '@/app/collab/hosting/clicked-link'
import { leaveAllBoards } from '@/app/collab/hosting/guest'
import { endAllHosting } from '@/app/collab/hosting/host'
import { useAutosaveFeedback } from '@/app/document/autosave/feedback'
import { useDocumentCloseProtection } from '@/app/document/close/use'
import { robloxExportOpen } from '@/app/document/export/roblox/dialog'
import { endRecoverySession, startRecoverySession } from '@/app/document/recovery/session'
import { startVersionRecording } from '@/app/document/versions'
import { provideEditorStore, useFollowingEditorStore } from '@/app/editor/active-store'
import { useLibraryService } from '@/app/libraries'
import { watchLibraryMainComponents } from '@/app/libraries/main-component'
import { libraryManagerOpen, libraryManagerSection } from '@/app/libraries/manager'
import { watchLibraryUpdatesOnOpen } from '@/app/libraries/notice'
import { showLastRunCrash } from '@/app/shell/crash/last-run'
import { followGivenFiles } from '@/app/shell/given-files'
import { takeOver } from '@/app/shell/handover'
import { lazyComponent, onceNeeded } from '@/app/shell/lazy-component'
import { removeLeftovers } from '@/app/shell/leftovers'
import {
  forgetFrozenSession,
  rememberFrozenSession,
  restoreDiscardedSession
} from '@/app/shell/memory/discard'
import { followMemoryPressure, whenMemoryShort } from '@/app/shell/memory/pressure'
import { releaseRebuildableMemory } from '@/app/shell/memory/release'
import { commitFocusedField } from '@/app/shell/menu/save-actions'
import { keepAvailableOffline } from '@/app/shell/offline'
import { useOwnWindow } from '@/app/shell/own-window/use'
import { leaveTab } from '@/app/shell/tab-leave'
import { useAppTheme } from '@/app/shell/theme'
import { toast } from '@/app/shell/ui'
import { kickSyncEngine } from '@/app/storage/sync'
import { activeTab, documentStores, prepareForReload } from '@/app/tabs'
import BoardDoorCards from '@/components/board-hosting/BoardDoorCards.vue'
import EndHostingDialog from '@/components/board-hosting/EndHostingDialog.vue'
import JoinBoardDialog from '@/components/board-hosting/JoinBoardDialog.vue'
import OpenURLDialog from '@/components/document/open-url/OpenURLDialog.vue'
import SaveConflictDialog from '@/components/document/SaveConflictDialog.vue'
import UnsavedChangesDialog from '@/components/document/UnsavedChangesDialog.vue'
import LibraryBrowserDialog from '@/components/libraries/browser/LibraryBrowserDialog.vue'
import LibraryManagerDialog from '@/components/libraries/LibraryManagerDialog.vue'
import PublishLibraryDialog from '@/components/libraries/PublishLibraryDialog.vue'
import LibraryUpdateReviewDialog from '@/components/libraries/review/LibraryUpdateReviewDialog.vue'
import SaveToHost from '@/components/save-to/SaveToHost.vue'
import AISetupDialog from '@/components/settings/ai-setup/AISetupDialog.vue'
import SettingsDialog from '@/components/settings/SettingsDialog.vue'
import AppShell from '@/components/shell/AppShell.vue'
import AppToaster from '@/components/shell/AppToaster.vue'
import VoiceCallAudio from '@/components/voice-call/VoiceCallAudio.vue'

/**
 * The editor app around its workspace: the services that run while it is open, such as
 * autosave, recovery, and sync, and the dialogs any of its views can open.
 */

const RobloxExportDialog = lazyComponent(
  () => import('@/components/export/roblox/RobloxExportDialog.vue')
)
const robloxExportNeeded = onceNeeded(() => robloxExportOpen.value)

provideEditorStore(useFollowingEditorStore())
provideLibraryAssetSource(useLibraryService().assetSource)
onScopeDispose(watchLibraryUpdatesOnOpen())
onScopeDispose(watchLibraryMainComponents())
useAppTheme()
useDocumentCloseProtection()
useOwnWindow()
useAutosaveFeedback()
keepAvailableOffline()
removeLeftovers()
startRecoverySession()
onScopeDispose(startVersionRecording())
// The tab left commits what is typed and closes what floats over the page, before another tab's
// workspace replaces it.
watch(() => activeTab.value?.id, leaveTab, { flush: 'sync' })
// Memory the system runs short of goes back from what the open documents can rebuild.
followMemoryPressure()
onScopeDispose(whenMemoryShort(() => releaseRebuildableMemory(documentStores())))
// A page in the back may be frozen and then discarded without being told. Unsaved edits are
// copied for recovery as it is hidden, while the copy can still finish; a frozen page's storage
// callbacks may never run. At the freeze itself only what runs at once is left: what can be
// rebuilt goes, so the page weighs less, and the tab remembers this session to reopen.
useEventListener(document, 'visibilitychange', () => {
  if (document.visibilityState === 'hidden') void prepareForReload()
})
useEventListener(document, 'freeze', () => {
  releaseRebuildableMemory(documentStores())
  rememberFrozenSession()
})
useEventListener(document, 'resume', forgetFrozenSession)
// A page the browser discarded comes back with the unsaved work it froze with.
void restoreDiscardedSession().catch((error: unknown) => {
  console.warn('[Memory] Could not reopen the work of a discarded page', error)
})
useEventListener(window, 'pagehide', () => {
  // A field still being typed in, such as a slide's notes, writes what it shows first.
  commitFocusedField()
  void prepareForReload()
  endRecoverySession()
  // The people on these boards are told at once, rather than waiting for a connection to time out.
  endAllHosting()
  leaveAllBoards()
})
// A page restored from the back/forward cache runs on in the session it had.
useEventListener(window, 'pageshow', (event) => {
  if (event.persisted) startRecoverySession()
})

// The dialog that asks about a clicked link is mounted with this layout.
let stopClickedLinks: (() => void) | undefined
onScopeDispose(() => stopClickedLinks?.())

let stopGivenFiles: (() => void) | undefined
onScopeDispose(() => stopGivenFiles?.())

onMounted(() => {
  const hasWindow = IS_LOCAL_APP && !RUNS_HIDDEN
  if (hasWindow) stopClickedLinks = followClickedLinks()
  toast.setupGlobalErrorHandler()
  if (!RUNS_HIDDEN) void showLastRunCrash()
  void kickSyncEngine()
  void takeOver().finally(() => {
    // After what was open before, so that the file just opened is the one in front.
    if (hasWindow) stopGivenFiles = followGivenFiles()
  })
})
</script>

<template>
  <AppShell>
    <RouterView />
  </AppShell>
  <SettingsDialog />
  <AISetupDialog />
  <SaveToHost />
  <UnsavedChangesDialog />
  <SaveConflictDialog />
  <OpenURLDialog />
  <RobloxExportDialog v-if="robloxExportNeeded" />
  <JoinBoardDialog />
  <EndHostingDialog />
  <BoardDoorCards />
  <LibraryManagerDialog v-model="libraryManagerOpen" :initial-section="libraryManagerSection" />
  <LibraryBrowserDialog />
  <PublishLibraryDialog />
  <LibraryUpdateReviewDialog />
  <AppToaster />
  <VoiceCallAudio />
</template>
