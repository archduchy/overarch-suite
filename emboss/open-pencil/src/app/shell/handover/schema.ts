import * as v from 'valibot'

import { DOCUMENT_KINDS } from '@open-pencil/scene-graph'

/**
 * What a page hands to the page that takes over from it, kept by the local app's server meanwhile
 * (`editor.mjs`). Both pages come from one build, or the later one from a newer build.
 */

const bindingSchema = v.object({
  providerId: v.string(),
  profileId: v.optional(v.string()),
  containerId: v.optional(v.string()),
  documentId: v.string()
})

const originSchema = v.variant('from', [
  /** The recovery copy with this id, which names the document's file, if it has one. */
  v.object({ from: v.literal('copy'), copy: v.string() }),
  v.object({ from: v.literal('file'), path: v.string() }),
  v.object({ from: v.literal('storage'), name: v.string(), binding: bindingSchema }),
  /** An empty document nobody touched. */
  v.object({ from: v.literal('nothing'), kind: v.picklist(DOCUMENT_KINDS) })
])
export type DocumentOrigin = v.InferOutput<typeof originSchema>

const openDocumentSchema = v.object({
  /** Its tab's id, by which agents name it. */
  id: v.string(),
  origin: originSchema,
  pageId: v.string(),
  view: v.nullable(v.object({ x: v.number(), y: v.number(), zoom: v.number() })),
  /** The selected layers' ids. */
  selection: v.optional(v.array(v.string()), [])
})
export type OpenDocument = v.InferOutput<typeof openDocumentSchema>

/** The document each agent session last worked on. */
const sessionsSchema = v.array(
  v.tuple([v.string(), v.object({ documentId: v.string(), documentName: v.string() })])
)

const openDocumentsSchema = v.object({
  documents: v.array(openDocumentSchema),
  /** The id of the document in front; null for Home. */
  active: v.nullable(v.string()),
  sessions: sessionsSchema
})
export type OpenDocuments = v.InferOutput<typeof openDocumentsSchema>

/**
 * What a page has open, which it tells the server as it changes, for the page after one that ends
 * without handing anything over. The documents themselves are in its recovery copies, or in files.
 */
const openNowSchema = v.object({
  documents: v.array(
    v.object({
      id: v.string(),
      name: v.string(),
      /** Its recovery copy's id, whether or not there is one yet. */
      copy: v.string(),
      path: v.nullable(v.string())
    })
  ),
  /** The id of the document in front; null for Home. */
  active: v.optional(v.nullable(v.string())),
  sessions: sessionsSchema
})
export type OpenNow = v.InferOutput<typeof openNowSchema>

/** What the page before left: a list, or only the session whose recovery copies it wrote. */
export const arrivalSchema = v.object({
  list: v.optional(openDocumentsSchema),
  session: v.optional(v.string()),
  /** That page was a window, which the person may just have closed. */
  window: v.optional(v.boolean()),
  /** The person closed or reloaded that window, so it did not crash. */
  closed: v.optional(v.boolean()),
  /** Its copies stay on Home, where the person who opened this window decides about them. */
  home: v.optional(v.boolean()),
  open: v.fallback(v.optional(openNowSchema), undefined)
})
