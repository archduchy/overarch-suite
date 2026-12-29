import { extractFigThumbnailFromReader } from '@open-pencil/fig'

import { isFigArchiveName } from '@/app/document/io/names'
import { isServedFileGone, readServedFile } from '@/app/document/io/served'
import { getVersionStore } from '@/app/document/versions/store'

import type { RecentLocalDocument, RecentPickedDocument } from './store'

/** A recent file as a browser app reaches it: by the handle it was given, or through its server. */
type RecentBrowserFile = RecentLocalDocument | RecentPickedDocument

function saysGone(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'NotFoundError'
}

/** Whether the file is no longer there. One that cannot be looked up now may be, so it is not. */
export async function isBrowserFileGone(document: RecentBrowserFile): Promise<boolean> {
  try {
    if (document.kind === 'local') return await isServedFileGone(document.path)
    const handle = await getVersionStore().file(document.id)
    if (!handle) return true
    await handle.getFile()
    return false
  } catch (error) {
    return saysGone(error)
  }
}

/** The handle and content of a picked file; the browser may ask the person to allow it again. */
export async function readPickedFile(
  document: RecentPickedDocument
): Promise<{ file: File; handle: FileSystemFileHandle }> {
  const handle = await getVersionStore().file(document.id)
  if (!handle) throw new Error(`"${document.name}" is not known any more. Open it from its folder.`)
  if ((await handle.queryPermission?.({ mode: 'read' })) === 'prompt') {
    await handle.requestPermission?.({ mode: 'read' })
  }
  try {
    return { file: await handle.getFile(), handle }
  } catch (error) {
    if (!saysGone(error)) throw error
    throw new Error(`There is no file "${document.name}" where it was.`, { cause: error })
  }
}

async function contentOf(document: RecentBrowserFile): Promise<Blob | null> {
  if (document.kind === 'local') return new Blob([await readServedFile(document.path)])
  const handle = await getVersionStore().file(document.id)
  return handle ? handle.getFile() : null
}

/** The cover a `.fig` carries, as its last save drew it; null for a file without one. */
export async function loadBrowserFileThumbnail(
  document: RecentBrowserFile
): Promise<Uint8Array | null> {
  if (!isFigArchiveName(document.name)) return null
  const content = await contentOf(document)
  if (!content) return null
  return extractFigThumbnailFromReader({
    size: content.size,
    read: async (start, endExclusive) =>
      new Uint8Array(await content.slice(start, endExclusive).arrayBuffer())
  })
}
