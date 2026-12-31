import { compact, uniq } from 'es-toolkit'

import { messageStores } from '@open-pencil/vue/i18n'

import { notificationMessages } from '@/app/i18n/notifications'

/** How many names are listed, and how long each may be: a text layer is named after its text. */
const SHOWN_NAMES = 5
const SHOWN_NAME_LENGTH = 32
const graphemes = new Intl.Segmenter('und', { granularity: 'grapheme' })

function shownName(name: string): string {
  const line = name.trim().replaceAll(/\s+/g, ' ')
  const letters = Array.from(graphemes.segment(line), ({ segment }) => segment)
  if (letters.length <= SHOWN_NAME_LENGTH) return line
  return `${letters
    .slice(0, SHOWN_NAME_LENGTH - 1)
    .join('')
    .trimEnd()}…`
}

/** How many layers keep a picture whole that a mask or the layer below hides in part, and which. */
export function wholePicturesMessage(layers: readonly string[]): string {
  const messages = notificationMessages.get()
  const said = messageStores.files.get().cleanCopyWhole(layers.length)
  const names = uniq(compact(layers.map(shownName)))
  if (names.length === 0) return said
  const listed = names.slice(0, SHOWN_NAMES).join(', ')
  const more = names.length - SHOWN_NAMES
  return `${said} ${
    more > 0
      ? messages.savedWithoutValuesInMore({ layers: listed, count: more })
      : messages.savedWithoutValuesIn({ layers: listed })
  }`
}
