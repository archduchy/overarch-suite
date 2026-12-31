import { computed, inject, onActivated, onDeactivated, provide, proxyRefs, ref, watch } from 'vue'
import type { InjectionKey, ShallowUnwrapRef } from 'vue'

import type { BoardPerson } from '@open-pencil/collab/hosting'
import { layersWithEarlierPictures } from '@open-pencil/scene-graph/pictures'
import { errorMessage } from '@open-pencil/std/errors'
import { useMessages } from '@open-pencil/vue/i18n'

import { joinedBoard, leaveBoard } from '@/app/collab/hosting/guest'
import {
  hostBoard,
  hostedBoard,
  isStartingToHost,
  makeRoom,
  stopHosting
} from '@/app/collab/hosting/host'
import { removePerson } from '@/app/collab/hosting/host/actions'
import { openJoinDialog } from '@/app/collab/hosting/join'
import { activeRoom } from '@/app/collab/rooms'
import { sharePanelOpen } from '@/app/collab/share-panel'
import { DEFAULT_COLLAB_STATE, useCollabInjected } from '@/app/collab/use'
import { askCleanCopy } from '@/app/document/clean-copy'
import { useActiveEditorStoreRef } from '@/app/editor/active-store'
import { presenceOf, renameAgent } from '@/app/presence/registry'
import type { FollowTarget } from '@/app/presence/types'
import { toast } from '@/app/shell/ui'
import { activeTab } from '@/app/tabs'
import { presenceRows as buildPresenceRows } from '@/components/presence/rows'

function createCollabPanelContext() {
  const collab = useCollabInjected()
  const common = useMessages('common')
  const collaboration = useMessages('collaboration')
  const hosting = useMessages('collaboration/hosting')

  const state = computed(() => collab?.state.value ?? DEFAULT_COLLAB_STATE)
  const nameDraft = ref('')
  // An editor kept warm in the back has these controls too; only the one in front opens the panel.
  const inFront = ref(true)
  onActivated(() => (inFront.value = true))
  onDeactivated(() => (inFront.value = false))
  const popoverOpen = computed({
    get: () => inFront.value && sharePanelOpen.value,
    set: (open) => {
      if (inFront.value) sharePanelOpen.value = open
    }
  })

  /** Keeps the name typed in the panel, which the join question and every board start with. */
  function saveName() {
    const name = nameDraft.value.trim()
    if (name && name !== state.value.localName) collab?.setLocalName(name)
  }

  // Each time the panel opens it shows the current name, or stays empty while the person has
  // none of their own, so the field shows the generated one as its placeholder.
  watch(
    popoverOpen,
    (open) => {
      if (open) nameDraft.value = state.value.hasChosenName ? state.value.localName : ''
      // The join question, which closes the panel, starts with the name typed here.
      else saveName()
    },
    { immediate: true }
  )
  const peers = computed(() => collab?.remotePeers.value ?? [])
  const following = computed(() => collab?.following.value ?? null)
  const storeRef = useActiveEditorStoreRef()
  const presenceRows = computed(() => {
    const store = storeRef.value
    const voice = activeRoom.value?.voice
    const speaking = voice?.speaking.value ?? new Set<number>()
    return buildPresenceRows(
      {
        name: state.value.localName,
        color: state.value.localColor,
        agents: store ? presenceOf(store).agents.value : [],
        voice: voice?.joined.value
          ? {
              muted: voice.muted.value,
              speaking: !voice.muted.value && speaking.has(voice.localClientId)
            }
          : undefined
      },
      peers.value,
      (pageId) => store?.graph.getNode(pageId)?.name,
      speaking
    )
  })
  /** Everyone in the room's voice call, ourselves first. */
  const callRows = computed(() => presenceRows.value.filter((row) => row.voice))
  // The tab's own document, also while an earlier version of it is shown in its place.
  const documentStore = computed(() =>
    activeTab.value?.kind === 'document' ? activeTab.value.store : null
  )
  const hosted = computed(() => documentStore.value && hostedBoard(documentStore.value))
  const joined = computed(() => documentStore.value && joinedBoard(documentStore.value))
  const startingToHost = computed(
    () => documentStore.value !== null && isStartingToHost(documentStore.value)
  )

  /** How many layers carry pictures from before an edit, which a board gives to everyone on it. */
  const earlierPictures = computed(() => {
    const store = documentStore.value
    if (!store) return 0
    void store.state.sceneVersion
    return layersWithEarlierPictures(store.graph).length
  })

  function cleanCopy() {
    popoverOpen.value = false
    if (documentStore.value) askCleanCopy(documentStore.value)
  }

  async function host() {
    if (!documentStore.value) return
    saveName()
    try {
      await hostBoard(documentStore.value)
    } catch (error) {
      console.error('Hosting a board failed:', errorMessage(error))
      toast.error(hosting.value.hostFailed)
    }
  }

  async function stop() {
    if (documentStore.value && (await stopHosting(documentStore.value))) popoverOpen.value = false
  }

  async function reopen() {
    if (documentStore.value) await makeRoom(documentStore.value)
  }

  function remove(person: BoardPerson) {
    if (hosted.value) removePerson(hosted.value, person)
  }

  function join() {
    popoverOpen.value = false
    openJoinDialog()
  }

  function leave() {
    popoverOpen.value = false
    if (documentStore.value) leaveBoard(documentStore.value)
  }

  function follow(target: FollowTarget | null) {
    collab?.follow(target)
  }

  function renameLocalAgent(agentId: string, name: string) {
    if (storeRef.value) renameAgent(storeRef.value, agentId, name)
  }

  return {
    common,
    messages: collaboration,
    nameDraft,
    popoverOpen,
    state,
    following,
    presenceRows,
    callRows,
    hosted,
    joined,
    startingToHost,
    earlierPictures,
    saveCleanCopy: cleanCopy,
    hostBoard: host,
    stopHosting: stop,
    makeRoom: reopen,
    removePerson: remove,
    openJoinDialog: join,
    leaveBoard: leave,
    follow,
    renameLocalAgent
  }
}

export type CollabPanelContext = ShallowUnwrapRef<ReturnType<typeof createCollabPanelContext>>

const COLLAB_PANEL_KEY: InjectionKey<CollabPanelContext> = Symbol('CollabPanelContext')

export function provideCollabPanel() {
  const ctx = proxyRefs(createCollabPanelContext())
  provide(COLLAB_PANEL_KEY, ctx)
  return ctx
}

export function useCollabPanelContext(): CollabPanelContext {
  const ctx = inject(COLLAB_PANEL_KEY)
  if (!ctx) throw new Error('Collab panel controls must be used within CollabPanel')
  return ctx
}
