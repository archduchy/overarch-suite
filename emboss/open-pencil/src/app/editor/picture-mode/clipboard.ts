import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { copyPixels, pastePixels, type CopiedPixels } from '@open-pencil/core/pixels'
import { deletePixels } from '@open-pencil/pixels'
import { imageHeader, shownImageSize } from '@open-pencil/scene-graph/images'

import type { EditorStore } from '@/app/editor/active-store'
import { notificationMessages } from '@/app/i18n/notifications'
import { toast } from '@/app/shell/ui'

import { attempt, editPixels, pictureModeMessages } from './run'
import { pictureMode, type PictureMode } from './state'
import { commitTransform } from './transform'

/** The size and place of what was copied last, to paste it where it came from. */
let lastCopied: Omit<CopiedPixels, 'bytes'> | null = null

async function writePicture(bytes: Uint8Array<ArrayBuffer>): Promise<boolean> {
  if (typeof ClipboardItem === 'undefined') {
    toast.error(notificationMessages.get().pngClipboardUnavailable)
    return false
  }
  try {
    const blob = new Blob([bytes], { type: 'image/png' })
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
    return true
  } catch (error) {
    console.warn('Copying pixels failed', error)
    toast.error(pictureModeMessages().clipboardBlocked)
    return false
  }
}

async function copySelected(mode: PictureMode): Promise<boolean> {
  const { session } = mode
  if (!session) return false
  commitTransform(mode)
  const copied = copyPixels(session)
  if (!copied) {
    toast.info(pictureModeMessages().nothingHere)
    return false
  }
  const { bytes, ...place } = copied
  if (!(await writePicture(bytes))) return false
  lastCopied = place
  return true
}

/** Copies the selected pixels, or all of them, for this picture and for other programs. */
export async function copyFromPicture(store: EditorStore): Promise<void> {
  await copySelected(pictureMode(store))
}

export async function cutFromPicture(store: EditorStore): Promise<void> {
  const mode = pictureMode(store)
  const { session } = mode
  const selection = session?.selection
  // Pixels only go once they are safely on the clipboard, and only those that were copied.
  if (!(await copySelected(mode)) || mode.session !== session) return
  if (session?.selection !== selection) return
  await editPixels(mode, 'Cut pixels', deletePixels)
}

/** Puts a picture file's pixels into the open picture, where they were copied if they were. */
export async function pasteIntoPicture(store: EditorStore, file: Blob | null): Promise<void> {
  const mode = pictureMode(store)
  const { session } = mode
  if (!session) return
  const bytes = file && new Uint8Array(await file.arrayBuffer())
  if (!bytes || !imageHeader(bytes)) {
    toast.info(pictureModeMessages().nothingToPaste)
    return
  }
  commitTransform(mode)
  const size = shownImageSize(bytes)
  const ours =
    lastCopied && size?.width === lastCopied.width && size.height === lastCopied.height
      ? { x: lastCopied.x, y: lastCopied.y }
      : {}
  await attempt(mode, async () => pastePixels(session, { bytes, ...ours }, await getCanvasKit()))
}

/** Paste from a menu, which gets no paste event to read. */
export async function pasteClipboardIntoPicture(store: EditorStore): Promise<void> {
  let file: Blob | null = null
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((name) => name.startsWith('image/'))
      if (type) file ??= await item.getType(type)
    }
  } catch (error) {
    console.warn('Reading the clipboard failed', error)
    toast.error(pictureModeMessages().clipboardBlocked)
    return
  }
  await pasteIntoPicture(store, file)
}
