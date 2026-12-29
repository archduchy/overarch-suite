import { checkMediaFileSize, MediaFileError } from '@open-pencil/core'
import { imageHeader, isSVGFile } from '@open-pencil/scene-graph/images'
import { messageStores } from '@open-pencil/vue/i18n'

import { notifyRejectedMedia } from '@/app/editor/clipboard/notifications'
import { toast } from '@/app/shell/ui'

/** What Replace takes: the pictures an image fill can hold and every file format keeps. */
export const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

/** The bytes of a chosen picture file, or null once the person was told why it will not do. */
export async function readPictureFile(file: File): Promise<Uint8Array | null> {
  const messages = messageStores.picture.get()
  if (isSVGFile(file)) {
    toast.info(messages.notPictureSVG)
    return null
  }
  try {
    checkMediaFileSize(file)
  } catch (error) {
    if (!(error instanceof MediaFileError)) throw error
    notifyRejectedMedia([error])
    return null
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  const type = imageHeader(bytes)?.type
  if (type && PICTURE_TYPES.includes(type)) return bytes
  toast.info(messages.notPicture)
  return null
}
