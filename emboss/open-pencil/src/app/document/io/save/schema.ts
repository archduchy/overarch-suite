import * as v from 'valibot'

/** The file changed since the document read or wrote it, went away, or cannot be written. */
export const saveConflictReasonSchema = v.picklist(['changed', 'missing', 'read-only'])

export type SaveConflictReason = v.InferOutput<typeof saveConflictReasonSchema>
