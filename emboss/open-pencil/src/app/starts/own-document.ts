import { parseFigBuffer, patchFigArchive, readStreamBytes } from '@open-pencil/fig'
import { loadFigDataDecompressor } from '@open-pencil/kiwi/fig/container'
import { generateId } from '@open-pencil/scene-graph'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  OPEN_PENCIL_PLUGIN_ID,
  savedPluginId
} from '@open-pencil/scene-graph/plugin-data'

const { documentId } = OPEN_PENCIL_PLUGIN_DATA

/**
 * A start's file as a document of its own: the same design under a new document id. Every copy of
 * one file has its id, and the version history and the clipboard take two documents with one id
 * for the same document. The id goes into the file rather than on the opened document, so an
 * unedited save, which writes the opened file back, keeps it too.
 */
export async function asOwnDocument(start: ArrayBuffer): Promise<Uint8Array<ArrayBuffer>> {
  // A start can be the first file this window reads.
  await loadFigDataDecompressor()
  const { nodeChanges, thumbnailPNG, metaJSON } = parseFigBuffer(start)
  const record = nodeChanges.find(({ type }) => type === 'DOCUMENT')
  if (!record?.guid || !thumbnailPNG || !metaJSON) throw new Error('The start is not a whole file')
  const others = (record.pluginData ?? []).filter(
    (entry) => savedPluginId(entry) !== OPEN_PENCIL_PLUGIN_ID || entry.key !== documentId.key
  )
  const own = {
    pluginID: OPEN_PENCIL_PLUGIN_ID,
    key: documentId.key,
    value: documentId.encode(generateId())
  }
  return readStreamBytes(
    patchFigArchive(
      start,
      {
        records: [],
        fields: [{ guid: record.guid, set: { pluginData: [...others, own] }, unset: [] }],
        blobs: [],
        removed: [],
        replaceVariables: false
      },
      { thumbnailPNG, metaJSON, images: [] }
    )
  )
}
