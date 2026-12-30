import type { HotkeyChord } from '@tanstack/hotkeys'
import { computed } from 'vue'

import { formatShortcutKeys } from '@open-pencil/vue/editor/commands'
import { useMessages } from '@open-pencil/vue/i18n'

import { PICTURE_KEYS } from './keys'
import { TOOL_GROUPS } from './tools'

interface KeyRow {
  id: string
  label: string
  keys: string[][]
}

/** The opacity keys to show: the lowest and the highest of the ten. */
const OPACITY_KEYS = ['1', '0'] as const satisfies readonly HotkeyChord[]
const NUDGE_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] as const

const shown = (keys: readonly HotkeyChord[]) => keys.map((key) => formatShortcutKeys(key))

/** The keys of picture mode as the shortcut list shows them. */
export function usePictureShortcutRows() {
  const messages = useMessages('painting')

  return computed<KeyRow[]>(() => {
    const t = messages.value
    const labels: Partial<Record<string, string>> = {
      smaller: t.keySizeSmaller,
      larger: t.keySizeLarger,
      softer: t.keySofter,
      harder: t.keyHarder,
      opacity: t.keyOpacity,
      'swap-colors': t.swapColors,
      'reset-colors': t.resetColors,
      'select-all': t.selectAll,
      deselect: t.deselect,
      invert: t.invert,
      transform: t.transform,
      'copy-to-layer': t.copyToLayer,
      'fill-front': t.fillFront,
      'fill-back': t.fillBack,
      delete: t.delete,
      apply: t.keyApply,
      leave: t.keyLeave,
      'actual-size': t.actualSize,
      'whole-picture': t.fitPicture
    }
    // The second tool of a group stands with the key that goes on to it.
    for (const { tools } of TOOL_GROUPS) {
      labels[`tool-${tools[0]}`] = t[tools[0]]
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- some groups have one tool
      if (tools[1]) labels[`next-${tools[0]}`] = t[tools[1]]
    }
    const rows = PICTURE_KEYS.flatMap(({ id, keys }): KeyRow[] => {
      const label = labels[id]
      if (!label) return []
      return [{ id: `picture-${id}`, label, keys: shown(id === 'opacity' ? OPACITY_KEYS : keys) }]
    })
    return [
      ...rows,
      { id: 'picture-nudge', label: t.keyNudge, keys: shown(NUDGE_KEYS) },
      {
        id: 'picture-nudge-big',
        label: t.keyNudgeBig,
        keys: shown(NUDGE_KEYS.map((key): HotkeyChord => `Shift+${key}`))
      }
    ]
  })
}
