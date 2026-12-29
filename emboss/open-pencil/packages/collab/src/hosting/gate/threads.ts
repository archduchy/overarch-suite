import { isPlainObject } from 'es-toolkit/predicate'
import * as v from 'valibot'
import * as Y from 'yjs'

import { colorSchema } from '@open-pencil/scene-graph/color'
import { finiteNumberSchema } from '@open-pencil/scene-graph/primitives'

import { isMap, unless, WRONG_PLACE, WRONG_VALUE, type Rule } from './rule'
import type { Write } from './update'
import { isPlainData, isSafeName } from './values'

const NOT_THEIRS = 'It changes a comment of someone else'

/** A comment's fields that are its author's to change; the others are anyone's. */
export const AUTHORED: ReadonlySet<string> = new Set([
  'id',
  'author',
  'authorColor',
  'agent',
  'text',
  'createdAt',
  'deleted'
])
const COMMENT_FIELDS: Readonly<Record<string, v.GenericSchema>> = {
  id: v.string(),
  author: v.string(),
  authorColor: colorSchema,
  agent: v.string(),
  text: v.string(),
  createdAt: v.string(),
  deleted: v.boolean(),
  pageId: v.string(),
  pageName: v.string(),
  nodeId: v.nullable(v.string()),
  nodeName: v.nullable(v.string()),
  offsetX: finiteNumberSchema,
  offsetY: finiteNumberSchema,
  x: finiteNumberSchema,
  y: finiteNumberSchema,
  updatedAt: v.string(),
  resolved: v.boolean(),
  resolvedAt: v.nullable(v.string())
}
const replySchema = v.looseObject({
  id: v.string(),
  author: v.string(),
  authorColor: v.optional(colorSchema),
  agent: v.optional(v.string()),
  text: v.string(),
  createdAt: v.string(),
  deleted: v.optional(v.boolean())
})
/** Guests write threads and answers of their own, and settle or move those of anyone. */
export function createThreadRule(ydoc: Y.Doc, author: string): Rule {
  const threadsHeld = ydoc.getMap('commentThreads')
  const isOwnThread = (container: unknown) =>
    !(container instanceof Y.Map) || container.get('author') === author
  const isOwnReply = (reply: unknown) =>
    reply === undefined || (isPlainObject(reply) && reply.author === author)

  function writeReply({ key, value, now }: Write): string | null {
    if (!isPlainData(value) || !v.is(replySchema, value) || value.id !== key) return WRONG_VALUE
    return unless(value.author === author && isOwnReply(now), NOT_THEIRS)
  }

  return {
    write(change, path) {
      const { place, key, value, now } = change
      const [id, field] = path
      if (!isSafeName(key)) return WRONG_VALUE
      if (id === undefined) return unless(isMap(value) && isOwnThread(now), NOT_THEIRS)
      if (field !== undefined) {
        return field === 'replies' && path.length === 2 ? writeReply(change) : WRONG_VALUE
      }
      if (key === 'replies') return unless(isMap(value) && now === undefined, WRONG_PLACE)
      if (!Object.hasOwn(COMMENT_FIELDS, key) || !isPlainData(value)) return WRONG_VALUE
      if (value !== undefined && !v.is(COMMENT_FIELDS[key], value)) return WRONG_VALUE
      if (key === 'id' && value !== id) return WRONG_VALUE
      if (key === 'author' && value !== author) return NOT_THEIRS
      // A thread this edit starts is the guest's own.
      const own = place.type === null || isOwnThread(place.type)
      return unless(own || !AUTHORED.has(key), NOT_THEIRS)
    },
    remove({ key, now }, path) {
      const [id, field] = path
      if (id === undefined) return unless(isOwnThread(now), NOT_THEIRS)
      if (field === 'replies') return unless(isOwnReply(now), NOT_THEIRS)
      const own = isOwnThread(threadsHeld.get(id))
      return unless(key !== 'id' && key !== 'author' && (own || !AUTHORED.has(key)), NOT_THEIRS)
    }
  }
}
