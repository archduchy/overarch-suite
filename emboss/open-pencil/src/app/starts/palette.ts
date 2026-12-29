import { computed, type Component } from 'vue'
import IconBackpack from '~icons/lucide/backpack'
import IconFileImage from '~icons/lucide/file-image'
import IconGamepad from '~icons/lucide/gamepad-2'
import IconImagePlay from '~icons/lucide/image-play'
import IconPresentation from '~icons/lucide/presentation'
import IconSmartphone from '~icons/lucide/smartphone'
import IconStore from '~icons/lucide/store'

import { useMessages } from '@open-pencil/vue/i18n'
import type { CommandPaletteGroup } from '@open-pencil/vue/primitives/CommandPalette'

import { STARTS, type Start } from '@/app/starts/list'
import { openStart } from '@/app/starts/open'
import { createDocumentTab } from '@/app/tabs'

const ICONS: Record<Start['id'], Component> = {
  phone: IconSmartphone,
  'game-menu': IconGamepad,
  shop: IconStore,
  inventory: IconBackpack,
  poster: IconFileImage,
  thumbnail: IconImagePlay
}

/**
 * Palette entries for the ready starts and an empty deck. A blank design and a whiteboard are
 * commands of the File menu, which the palette lists already.
 */
export function useStartsPaletteGroup() {
  const messages = useMessages('starts')

  return computed<CommandPaletteGroup>(() => ({
    id: 'starts',
    label: messages.value.title,
    items: [
      ...STARTS.map((start) => ({
        id: `starts:${start.id}`,
        label: messages.value[start.command],
        description: start.size,
        icon: ICONS[start.id],
        onSelect: () => void openStart(start)
      })),
      {
        id: 'starts:slides',
        label: messages.value.newSlides,
        icon: IconPresentation,
        onSelect: () => void createDocumentTab('slides')
      }
    ]
  }))
}
