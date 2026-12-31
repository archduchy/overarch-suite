import IconCrop from '~icons/lucide/crop'
import IconEraser from '~icons/lucide/eraser'
import IconForget from '~icons/lucide/file-x-2'
import IconScissors from '~icons/lucide/scissors'
import IconUndo from '~icons/lucide/undo-2'

import { messageStores } from '@open-pencil/vue/i18n'
import type {
  CommandPaletteGroup,
  CommandPaletteItem
} from '@open-pencil/vue/primitives/CommandPalette'

import type { EditorStore } from '@/app/editor/active-store'
import { cutOutPicture } from '@/app/editor/picture-mode/entry'
import { editsPicture } from '@/app/editor/picture-mode/painting'
import { afterPaletteCloses } from '@/app/shell/commands/ask/after-close'
import { toast } from '@/app/shell/ui'

import { removeBackgrounds } from './background/remove'
import { openCrop } from './crop/open'
import { bringBackOriginals } from './edits'
import { forgetOriginal } from './recipe'
import { selectedPictures, type ShownPicture } from './shown'

/** Does what works on one picture at a time to the selected one, or says that one is needed. */
function withOnePicture(store: EditorStore, run: (picture: ShownPicture) => unknown): void {
  const pictures = selectedPictures(store)
  if (pictures.length === 1) run(pictures[0])
  else toast.info(messageStores.painting.get().notPicture)
}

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
      id: 'picture.cut-out',
      label: messages.cutOut,
      icon: IconScissors,
      keywords: ['mask', 'hair', 'transparent', 'see-through', 'picture', 'image', 'photo'],
      onSelect: () =>
        void afterPaletteCloses(() =>
          withOnePicture(store, ({ node }) => cutOutPicture(store, node.id))
        )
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
    },
    {
      id: 'picture.forget-original',
      label: messages.forgetOriginal,
      icon: IconForget,
      keywords: ['privacy', 'share', 'smaller', 'flatten', 'picture', 'image', 'photo'],
      onSelect: () =>
        void afterPaletteCloses(() =>
          withOnePicture(store, (picture) => forgetOriginal(store, picture))
        )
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
