// Painted pictures on their way into a room, which knows pictures only by their bytes.
import { logCollabSyncError } from '#collab/sync-errors'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  computeImageHash,
  isLazyImage,
  LAZY_IMAGE_PREFIX,
  mapTexts,
  prepareImages,
  storedImages
} from '@open-pencil/scene-graph/images'

import type { FieldFilter } from './codec'
import { OVERRIDES_FIELD } from './overrides'
import { PAINTED_FIELDS } from './pictures'

type Images = SceneGraph['images']

const NAMING_FIELDS: readonly (keyof SceneNode)[] = [...PAINTED_FIELDS, OVERRIDES_FIELD]
const PAINTED_NAME = new RegExp(`${LAZY_IMAGE_PREFIX}[\\da-f]{32}`, 'g')
const NONE: ReadonlySet<string> = new Set()

/** What each painted picture is called in rooms, as its file may be packed again later. */
const roomNames = new WeakMap<Images, Map<string, string>>()

/**
 * What a room calls a painted picture: the name of its bytes, which this document then has as well,
 * for what others make of the picture and for redo; files leave out those nothing shows any more.
 * Null while its pixels are not at hand.
 */
function roomName(images: Images, name: string): string | null {
  let names = roomNames.get(images)
  if (!names) roomNames.set(images, (names = new Map()))
  const known = names.get(name)
  if (known !== undefined && images.has(known)) return known
  const bytes = images.get(name)
  if (!bytes) return null
  const hash = computeImageHash(bytes)
  // One the document has already may be an ordinary picture, which stays as it is.
  if (!images.has(hash)) images.set(hash, bytes)
  names.set(name, hash)
  return hash
}

/**
 * A layer with its painted pictures named as a room names them, and those of its fields that show
 * one whose pixels are not at hand.
 */
export function withRoomNames(
  { images }: SceneGraph,
  node: SceneNode,
  isMeant: FieldFilter = () => true
): { node: SceneNode; unread: ReadonlySet<string> } {
  // Nothing was ever painted here.
  if (storedImages(images) === images) return { node, unread: NONE }
  const changes: Record<string, unknown> = {}
  const unread = new Set<string>()
  for (const field of NAMING_FIELDS) {
    if (!isMeant(field)) continue
    const value = node[field]
    const named = mapTexts(value, (text) =>
      text.replaceAll(PAINTED_NAME, (name) => {
        if (!isLazyImage(images, name)) return name
        const hash = roomName(images, name)
        if (hash === null) unread.add(field)
        return hash ?? name
      })
    )
    if (named !== value) changes[field] = named
  }
  return { node: { ...node, ...changes }, unread }
}

/**
 * Sends the fields of layers whose painted pictures were not at hand, as after an undo to pixels
 * that memory let go of, once they are. Fields whose pixels are nowhere stay as the room has them.
 */
export function createUnreadPictures(send: (graph: SceneGraph, fields: LayerFieldNames) => void) {
  let waiting = new Map<string, ReadonlySet<string>>()
  let isWaiting = false
  let isSending = false

  async function sendAll(graph: SceneGraph) {
    isWaiting = true
    while (waiting.size > 0) {
      const fields = waiting
      waiting = new Map()
      try {
        await prepareImages(graph.images)
      } catch (error) {
        logCollabSyncError('A painted picture could not be read', error)
      }
      isSending = true
      try {
        send(graph, fields)
      } finally {
        isSending = false
      }
    }
    isWaiting = false
  }

  return (graph: SceneGraph, nodeId: string, fields: ReadonlySet<string>) => {
    if (fields.size === 0 || isSending) return
    waiting.set(nodeId, new Set([...(waiting.get(nodeId) ?? NONE), ...fields]))
    if (!isWaiting) void sendAll(graph)
  }
}

type LayerFieldNames = ReadonlyMap<string, ReadonlySet<string>>
