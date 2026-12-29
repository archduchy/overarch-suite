import * as v from 'valibot'

/** One page a search found, with the part of its text that answers the query. */
export const searchResultSchema = v.object({
  // Only web pages: the chat opens it when clicked, so a `javascript:` URL must never pass.
  url: v.pipe(v.string(), v.url(), v.regex(/^https?:\/\//i)),
  title: v.string(),
  publishedAt: v.nullable(v.pipe(v.string(), v.isoTimestamp())),
  author: v.nullable(v.string()),
  text: v.string()
})
export type SearchResult = v.InferOutput<typeof searchResultSchema>

export const searchResponseSchema = v.object({ results: v.array(searchResultSchema) })
