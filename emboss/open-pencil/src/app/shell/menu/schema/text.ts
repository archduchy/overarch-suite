import { TEXT_ALIGN_SHORTCUTS, TEXT_STEP_SHORTCUTS } from '@open-pencil/vue/editor/commands'

import type { AppMenuGroupSchema } from './types'

/** The Text menu: character styles for the text being edited, and its spell check. */
export const TEXT_MENU: AppMenuGroupSchema = {
  label: 'Text',
  feature: 'document',
  paletteIcon: 'type',
  items: [
    { id: 'text.bold', label: 'Bold', shortcut: 'Mod+B' },
    { id: 'text.italic', label: 'Italic', shortcut: 'Mod+I' },
    { id: 'text.underline', label: 'Underline', shortcut: 'Mod+U' },
    { id: 'text.strikethrough', label: 'Strikethrough', shortcut: 'Mod+Shift+X' },
    { id: 'text.link', label: 'Add link' },
    { type: 'separator' },
    { id: 'text.align-left', label: 'Align text left', shortcut: TEXT_ALIGN_SHORTCUTS.LEFT },
    { id: 'text.align-center', label: 'Align text center', shortcut: TEXT_ALIGN_SHORTCUTS.CENTER },
    { id: 'text.align-right', label: 'Align text right', shortcut: TEXT_ALIGN_SHORTCUTS.RIGHT },
    { id: 'text.align-justified', label: 'Justify text', shortcut: TEXT_ALIGN_SHORTCUTS.JUSTIFIED },
    { type: 'separator' },
    {
      id: 'text.adjust',
      label: 'Adjust',
      sub: [
        {
          id: 'text.increase-size',
          label: 'Increase font size',
          shortcut: TEXT_STEP_SHORTCUTS.increaseFontSize
        },
        {
          id: 'text.decrease-size',
          label: 'Decrease font size',
          shortcut: TEXT_STEP_SHORTCUTS.decreaseFontSize
        },
        { type: 'separator' },
        {
          id: 'text.increase-weight',
          label: 'Increase font weight',
          shortcut: TEXT_STEP_SHORTCUTS.increaseFontWeight
        },
        {
          id: 'text.decrease-weight',
          label: 'Decrease font weight',
          shortcut: TEXT_STEP_SHORTCUTS.decreaseFontWeight
        },
        { type: 'separator' },
        {
          id: 'text.increase-line-height',
          label: 'Increase line height',
          shortcut: TEXT_STEP_SHORTCUTS.increaseLineHeight
        },
        {
          id: 'text.decrease-line-height',
          label: 'Decrease line height',
          shortcut: TEXT_STEP_SHORTCUTS.decreaseLineHeight
        },
        { type: 'separator' },
        {
          id: 'text.increase-letter-spacing',
          label: 'Increase letter spacing',
          shortcut: TEXT_STEP_SHORTCUTS.increaseLetterSpacing
        },
        {
          id: 'text.decrease-letter-spacing',
          label: 'Decrease letter spacing',
          shortcut: TEXT_STEP_SHORTCUTS.decreaseLetterSpacing
        }
      ]
    },
    { type: 'separator' },
    { id: 'text.spell-check', label: 'Spell check', checkbox: true }
  ]
}
