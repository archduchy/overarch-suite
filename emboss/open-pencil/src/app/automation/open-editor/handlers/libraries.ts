import { acquireDocumentEdit } from '@/app/automation/execution/lock'
import { whenPersonIsDone } from '@/app/automation/open-editor/busy'
import { changeForReply, stepLabel } from '@/app/automation/open-editor/reply'
import { isGuestBoard } from '@/app/collab/hosting/boards'
import type { EditorStore } from '@/app/editor/active-store'
import { openPublishLibraryDialog, useLibraryService } from '@/app/libraries'

import { needed, type AppToolArgs, type AppToolHandler } from './types'

type Args = AppToolArgs<'manage_libraries'>

/** The libraries the document uses and the updates waiting for them, read anew. */
async function status(store: EditorStore) {
  const service = useLibraryService()
  await service.refresh(store)
  const names = new Map(service.summaries.value.map((entry) => [entry.libraryId, entry.name]))
  const groups = await service.getUpdateGroups(store)
  return {
    libraries: [...store.graph.enabledLibraries.values()].map((binding) => ({
      library: binding.libraryId,
      name: names.get(binding.libraryId),
      enabled: binding.enabled,
      update_ready: service.updates.value.some((entry) => entry.libraryId === binding.libraryId)
    })),
    outdated_components: groups.map(({ libraryId, name, allPagesCount }) => ({
      library: libraryId,
      name,
      instances: allPagesCount
    }))
  }
}

async function change(store: EditorStore, { action, library }: Args, label: string): Promise<void> {
  const service = useLibraryService()
  await service.refresh(store)
  if (action === 'enable') {
    const id = needed(library, 'library', action)
    if (!service.summaries.value.some((entry) => entry.libraryId === id)) {
      throw new Error(`No library ${id}; list_libraries gives the IDs`)
    }
    await service.enable(store, id)
  } else if (action === 'disable') {
    const id = needed(library, 'library', action)
    if (!store.graph.enabledLibraries.get(id)?.enabled) {
      throw new Error(`This document does not use the library ${id}`)
    }
    await service.disable(store, id)
  } else if (library === undefined) {
    await service.applyAllUpdates(store, label)
  } else {
    if (!service.updates.value.some((entry) => entry.libraryId === library)) {
      throw new Error(`No update is waiting for the library ${library}`)
    }
    await service.applyUpdate(store, library, label)
  }
}

export const manageLibraries: AppToolHandler<'manage_libraries'> = async (
  { store },
  args,
  signal,
  reply
) => {
  if (args.action === 'show_publish') {
    openPublishLibraryDialog()
    return { shown: 'The Publish dialog is open; the person publishes from there.' }
  }
  if (args.action === 'status' || args.action === 'check_updates') return status(store)
  if (store.state.hostRestrictions.readOnly) throw new Error('This document cannot be changed here')
  if (isGuestBoard(store)) throw new Error('This board’s libraries are its host’s to choose')
  const release = await acquireDocumentEdit(store, signal)
  try {
    await whenPersonIsDone(store, signal)
    const label = stepLabel('manage_libraries', reply)
    await changeForReply(store, 'manage_libraries', reply, () => change(store, args, label))
  } finally {
    release()
  }
  return status(store)
}
