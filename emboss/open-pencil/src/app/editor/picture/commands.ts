import IconCrop from '~icons/lucide/crop'
import IconEraser from '~icons/lucide/eraser'
import IconUndo from '~icons/lucide/undo-2'

import type { messageStores } from '@open-pencil/vue/i18n'
import type {
  CommandPaletteGroup,
  CommandPaletteItem
} from '@open-pencil/vue/primitives/CommandPalette'

import type { EditorStore } from '@/app/editor/active-store'
import { editsPicture } from '@/app/editor/picture-mode/painting'
import { afterPaletteCloses } from '@/app/shell/commands/ask/after-close'

import { removeBackgrounds } from './background/remove'
import { openCrop } from './crop/open'
import { bringBackOriginals } from './edits'
import { selectedPictures } from './shown'

type PictureMessages = ReturnType<typeof messageStores.picture.get>

/** A command of the Object menu, whose own name is translated. */
const OBJECT_COMMAND = 'selection.group'

function pictureCommands(store: EditorStore, messages: PictureMessages): CommandPaletteItem[] {
  return [
    {
      id: 'picture.crop',
      label: messages.cropPicture,
      icon: IconCrop,
      keywords: ['crop', 'trim', 'picture', 'image', 'photo'],
      onSelect: () => void afterPaletteCloses(() => openCrop(store, selectedPictures(store)))
    },
    {
      id: 'picture.remove-background',
      label: messages.removeBackground,
      icon: IconEraser,
      keywords: ['cut out', 'transparent', 'see-through', 'picture', 'image', 'photo'],
      onSelect: () =>
        void afterPaletteCloses(() => removeBackgrounds(store, selectedPictures(store)))
    },
    {
      id: 'picture.bring-back',
      label: messages.bringBack,
      icon: IconUndo,
      keywords: ['restore', 'undo background', 'picture', 'image', 'photo'],
      onSelect: () =>
        void afterPaletteCloses(() => bringBackOriginals(store, selectedPictures(store)))
    }
  ]
}

/** The search's commands with the picture controls' own, which no menu lists. */
export function withPictureCommands(
  groups: CommandPaletteGroup[],
  store: EditorStore,
  messages: PictureMessages
): CommandPaletteGroup[] {
  return groups.map((group) =>
    group.items.some(({ id }) => id === OBJECT_COMMAND)
      ? {
          ...group,
          items: [
            ...group.items,
            // They swap the picture for another one, which the one open for painting cannot follow.
            ...pictureCommands(store, messages).map((command) =>
              editsPicture(store) ? { ...command, disabled: true } : command
            )
          ]
        }
      : group
  )
}
