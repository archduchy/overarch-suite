import { stat } from 'node:fs/promises'

import * as v from 'valibot'

import { errorMessage } from '@open-pencil/std/errors'

/** The path the app saved a document to, when its answer says. */
export function savedPathOf(result: unknown): string | undefined {
  const parsed = v.safeParse(v.object({ path: v.string() }), result)
  return parsed.success ? parsed.output.path : undefined
}

export interface SavedFile {
  path?: string
  bytes?: number
  note?: string
}

/** Where a saved document is and how large it is, or why its size is not known. */
export async function savedFile(path: string | undefined): Promise<SavedFile> {
  if (path === undefined) return {}
  try {
    return { path, bytes: (await stat(path)).size }
  } catch (error) {
    return { path, note: `Its size could not be read: ${errorMessage(error)}` }
  }
}
