import { computed } from 'vue'

import type { EditorCommandMapOptions } from './context'
import { createEditCommands } from './edit'
import { createSelectionCommands } from './selection'
import type { EditorCommand, EditorCommandId } from './types'
import { createViewCommands } from './view'

/** The selection's commands that only select or show layers, which a read-only document keeps. */
const READING_COMMANDS: ReadonlySet<EditorCommandId> = new Set<EditorCommandId>([
  'selection.selectAll',
  'selection.selectInverse',
  'selection.selectSameFill',
  'selection.selectSameStroke',
  'selection.selectSameEffect',
  'selection.selectSameTextProperties',
  'selection.selectSameFont',
  'selection.selectSameInstance',
  'selection.selectMatchingLayers',
  'selection.selectChildren',
  'selection.selectParent',
  'selection.selectNextSibling',
  'selection.selectPreviousSibling',
  'selection.goToMainComponent'
])

/** Whether the command changes layers, so a read-only document has it off. */
export function changesLayers(id: EditorCommandId): boolean {
  return id.startsWith('selection.') && !READING_COMMANDS.has(id)
}

/** The commands, with those that would change layers off while layers may not change. */
function whileLayersChange<Id extends EditorCommandId>(
  commands: Record<Id, EditorCommand>,
  { capabilities: { canEditLayers } }: EditorCommandMapOptions
): Record<Id, EditorCommand> {
  for (const command of Object.values<EditorCommand>(commands)) {
    if (!changesLayers(command.id)) continue
    const { enabled } = command
    command.enabled = computed(() => canEditLayers.value && enabled.value)
  }
  return commands
}

export function createEditorCommandMap(
  options: EditorCommandMapOptions
): Record<EditorCommandId, EditorCommand> {
  return {
    ...createEditCommands(options),
    ...whileLayersChange(createSelectionCommands(options), options),
    ...createViewCommands(options)
  }
}
