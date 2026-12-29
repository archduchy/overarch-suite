import type { AppMenuGroupSchema } from './types'

/** The Edit menu: history, clipboard, and selection. */
export const EDIT_MENU: AppMenuGroupSchema = {
  label: 'Edit',
  paletteIcon: 'pencil',
  items: [
    {
      id: 'edit.undo',
      feature: 'document',
      label: 'Undo',
      command: 'edit.undo'
    },
    {
      id: 'edit.redo',
      feature: 'document',
      label: 'Redo',
      command: 'edit.redo'
    },
    { type: 'separator' },
    { id: 'copy', label: 'Copy', shortcut: 'Mod+C' },
    { id: 'cut', label: 'Cut', shortcut: 'Mod+X' },
    { id: 'paste', label: 'Paste', shortcut: 'Mod+V' },
    {
      id: 'paste-to-replace',
      feature: 'document',
      label: 'Paste to replace',
      shortcut: 'Mod+Shift+R'
    },
    {
      id: 'paste-over-selection',
      feature: 'document',
      label: 'Paste over selection',
      shortcut: 'Mod+Shift+V'
    },
    {
      id: 'paste-as-layers',
      feature: 'document',
      label: 'Paste as layers'
    },
    {
      id: 'copy-properties',
      feature: 'document',
      label: 'Copy Properties',
      shortcut: 'Mod+Alt+C'
    },
    {
      id: 'paste-properties',
      feature: 'document',
      label: 'Paste Properties',
      shortcut: 'Mod+Alt+V'
    },
    {
      id: 'selection.duplicate',
      feature: 'document',
      label: 'Duplicate',
      command: 'selection.duplicate'
    },
    {
      id: 'selection.delete',
      feature: 'document',
      label: 'Delete',
      command: 'selection.delete'
    },
    {
      id: 'selection.rename',
      feature: 'document',
      label: 'Rename Selection…',
      shortcut: 'Mod+R'
    },
    { type: 'separator' },
    {
      id: 'find',
      feature: 'document',
      label: 'Find…',
      shortcut: 'Mod+F'
    },
    {
      id: 'find-next',
      feature: 'document',
      label: 'Find Next',
      shortcut: 'Mod+Shift+F'
    },
    {
      id: 'find-previous',
      feature: 'document',
      label: 'Find Previous',
      shortcut: 'Mod+Shift+D'
    },
    {
      id: 'find-and-replace',
      feature: 'document',
      label: 'Find and Replace…'
    },
    { type: 'separator' },
    {
      id: 'selection.selectAll',
      feature: 'document',
      label: 'Select All',
      command: 'selection.selectAll'
    },
    {
      id: 'selection.selectInverse',
      feature: 'document',
      label: 'Select Inverse',
      command: 'selection.selectInverse'
    },
    {
      id: 'selection.selectSame',
      feature: 'document',
      label: 'Select All with Same',
      sub: [
        {
          id: 'selection.selectSameFill',
          label: 'Select All with Same Fill',
          command: 'selection.selectSameFill'
        },
        {
          id: 'selection.selectSameStroke',
          label: 'Select All with Same Stroke',
          command: 'selection.selectSameStroke'
        },
        {
          id: 'selection.selectSameEffect',
          label: 'Select All with Same Effect',
          command: 'selection.selectSameEffect'
        },
        {
          id: 'selection.selectSameTextProperties',
          label: 'Select All with Same Text Properties',
          command: 'selection.selectSameTextProperties'
        },
        {
          id: 'selection.selectSameFont',
          label: 'Select All with Same Font',
          command: 'selection.selectSameFont'
        },
        {
          id: 'selection.selectSameInstance',
          label: 'Select All with Same Instance',
          command: 'selection.selectSameInstance'
        }
      ]
    },
    {
      id: 'selection.selectMatchingLayers',
      feature: 'document',
      label: 'Select Matching Layers',
      command: 'selection.selectMatchingLayers'
    }
  ]
}
