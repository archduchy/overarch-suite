import type { EditorCommandMapOptions } from './context'
import type { EditorCommand, EditorCommandId } from './types'

type SelectSameCommandId = Extract<EditorCommandId, `selection.selectSame${string}`>

/** Figma's Select all with same: the layers of the page that share a property with the selection. */
export function createSelectSameCommands({
  editor,
  capabilities,
  messages: t
}: EditorCommandMapOptions): Record<SelectSameCommandId, EditorCommand> {
  return {
    'selection.selectSameFill': {
      id: 'selection.selectSameFill',
      get label() {
        return t.value.selectSameFill
      },
      enabled: capabilities.canSelectSame.fill,
      run: () => editor.selectSame('fill')
    },
    'selection.selectSameStroke': {
      id: 'selection.selectSameStroke',
      get label() {
        return t.value.selectSameStroke
      },
      enabled: capabilities.canSelectSame.stroke,
      run: () => editor.selectSame('stroke')
    },
    'selection.selectSameEffect': {
      id: 'selection.selectSameEffect',
      get label() {
        return t.value.selectSameEffect
      },
      enabled: capabilities.canSelectSame.effect,
      run: () => editor.selectSame('effect')
    },
    'selection.selectSameTextProperties': {
      id: 'selection.selectSameTextProperties',
      get label() {
        return t.value.selectSameTextProperties
      },
      enabled: capabilities.canSelectSame.textProperties,
      run: () => editor.selectSame('textProperties')
    },
    'selection.selectSameFont': {
      id: 'selection.selectSameFont',
      get label() {
        return t.value.selectSameFont
      },
      enabled: capabilities.canSelectSame.font,
      run: () => editor.selectSame('font')
    },
    'selection.selectSameInstance': {
      id: 'selection.selectSameInstance',
      get label() {
        return t.value.selectSameInstance
      },
      enabled: capabilities.canSelectSame.instance,
      run: () => editor.selectSame('instance')
    }
  }
}
